import { BRAND, isDeviceLabel, plainCity } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { Mailer } from './mailer.js';
import { reasonOf } from './otp-dispatcher.js';
import type { WhatsAppSender } from './whatsapp.js';

const IST_OFFSET_MS = 330 * 60_000; // India has no daylight saving
const pad = (n: number) => String(n).padStart(2, '0');

/** `dd-mm-yyyy HH:mm` in India Standard Time. */
export function formatIst(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return `${pad(t.getUTCDate())}-${pad(t.getUTCMonth() + 1)}-${t.getUTCFullYear()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

export const MAX_ATTEMPTS = 5;
const BATCH = 20;
/** Minutes before try n+1 (after 1, 2, 3, 4 failures), as the notification messages do. */
const BACKOFF_MIN = [1, 5, 30, 60];

/** Provisioning notice kinds (written by the provisioning receiver) and their wording. */
export const NOTICE_LABELS = {
  user_added: 'New user added',
  firm_added: 'Store added to a user',
  contact_change: 'Mobile or email change',
  unblock: 'Unblock',
  owner_change: 'Owner added or changed',
  owner_removed: 'Owner role removed',
  store_blocked: 'Store blocked',
  store_unblock_held: 'Store unblock',
  store_unblocked: 'Store unblocked',
} as const;
export type NoticeChange = keyof typeof NOTICE_LABELS;

/** `params` of a `provisioning_notice` row. */
export interface ProvisioningNoticeParams {
  change: NoticeChange;
  /** The Owners of these firms are told. */
  firmIds: string[];
  /** The person's own contacts (the old ones, for a held contact change) are told too. */
  toPerson: boolean;
  /** When a held change applies; null when it applied at once. */
  effectiveAt: string | null;
  /**
   * Further persons told whatever their status, e.g. Owners of the firm blocked in the last
   * 30 days when a new Owner is held (so blocking the Owners first cannot hide the change).
   */
  notifyPersonIds?: string[];
  /** Store notices (store_*): the store's name; the notice is about the store, not a person. */
  store?: string;
}

interface Recipient {
  id: string;
  mobile: string;
  email: string | null;
  /** The person the row is about (gets the "you" wording). */
  self: boolean;
}

interface OutboxRow {
  id: string;
  kind: 'login_alert' | 'provisioning_notice';
  person_id: string | null;
  params: Record<string, unknown>;
  attempts: number;
  /** `{"<channel>:<person id>": iso}` for each copy already delivered (migration 008). */
  delivered: Record<string, string>;
}

export interface MessageDispatcherDeps {
  /** portal_sync */
  pool: pg.Pool;
  whatsapp: WhatsAppSender;
  mailer: Mailer;
  log: Logger;
  backofficePhone: string;
  /** Clock for the retry spacing (tests). */
  now?: () => Date;
}

/**
 * Sends `auth.message_outbox`. A login alert goes to the person and to every Owner of the
 * person's active firms (security design decision 3: the real dealer can spot a takeover),
 * each once, on WhatsApp, with an email copy where an email is on record. Each recipient and
 * channel is tried on its own and remembered once delivered, so a retry sends only what failed
 * and an email still goes while WhatsApp is down. A row with a failure is retried; after 5
 * runs with a failure it is left unsent and raises one alert.
 */
/**
 * The label is one deviceLabel() can make, the city plain text (≤ 40) or empty, `at` a time,
 * and `abroad`, when present, a country code other than IN.
 */
export function loginAlertParamsOk(params: unknown): boolean {
  if (typeof params !== 'object' || params === null) return false;
  const p = params as Record<string, unknown>;
  if (typeof p['deviceLabel'] !== 'string' || !isDeviceLabel(p['deviceLabel'])) return false;
  const city = p['city'];
  if (!(
    city === null ||
    city === undefined ||
    (typeof city === 'string' && plainCity(city) === city)
  ))
    return false;
  // Ruling 514: an abroad notice names a two-letter country other than India, nothing else.
  const abroad = p['abroad'];
  if (abroad !== undefined && !(typeof abroad === 'string' && isAbroadCountry(abroad)))
    return false;
  return typeof p['at'] === 'string' && !Number.isNaN(Date.parse(p['at']));
}

/** A two-letter country code (as the edge sends it) other than India. */
const isAbroadCountry = (c: string): boolean => /^[A-Z]{2}$/.test(c) && c !== 'IN';

export class MessageDispatcher {
  constructor(private readonly deps: MessageDispatcherDeps) {}

  /** Sends up to 20 due rows; returns how many were tried. */
  async runOnce(): Promise<number> {
    const { rows } = await this.deps.pool.query<OutboxRow>(
      `SELECT id, kind, person_id, params, attempts, delivered FROM auth.message_outbox
        WHERE sent_at IS NULL AND attempts < $1 AND (next_at IS NULL OR next_at <= $3)
        ORDER BY created_at, id LIMIT $2`,
      [MAX_ATTEMPTS, BATCH, (this.deps.now ?? (() => new Date()))()],
    );
    for (const row of rows) await this.dispatch(row);
    return rows.length;
  }

  private async dispatch(row: OutboxRow): Promise<void> {
    try {
      const person = await this.person(row.person_id);
      if (person === null) {
        await this.deps.pool.query(
          `UPDATE auth.message_outbox SET sent_at = now(), last_error = 'no_recipients' WHERE id = $1`,
          [row.id],
        );
        return;
      }
      if (row.kind === 'login_alert' && !loginAlertParamsOk(row.params)) {
        await this.refuse(row);
        return;
      }
      const msg =
        row.kind === 'login_alert'
          ? await this.loginAlert(row, person)
          : await this.provisioningNotice(row, person);
      const delivered: Record<string, string> = { ...(row.delivered ?? {}) };
      const sends: { key: string; send: () => Promise<void> }[] = [];
      for (const r of msg.recipients) {
        // Owner 09-12-2026: the WhatsApp sign-in alert reads "Your myGroNext account was just
        // signed in" and names nobody, so it goes only to the person who signed in. The store's
        // other owners keep the e-mail, which names the person.
        if (row.kind === 'login_alert' && !r.self) continue;
        sends.push({
          key: `whatsapp:${r.id}`,
          send: () => this.deps.whatsapp.sendTemplate(r.mobile, row.kind, msg.params),
        });
      }
      for (const r of msg.recipients)
        if (r.email !== null) {
          const email = r.email;
          sends.push({
            key: `email:${r.id}`,
            send: async () => {
              const m = msg.mail(r);
              await this.deps.mailer.send([email], m.subject, m.text);
            },
          });
        }
      let failure: string | null = null;
      for (const { key, send } of sends) {
        if (delivered[key] !== undefined) continue;
        try {
          await send();
        } catch (err) {
          failure ??= reasonOf(err);
          continue;
        }
        delivered[key] = new Date().toISOString();
        // Saved at once, so a failure later in this run cannot cause this copy to be resent.
        try {
          await this.deps.pool.query(
            'UPDATE auth.message_outbox SET delivered = delivered || $2 WHERE id = $1',
            [row.id, { [key]: delivered[key] }],
          );
        } catch (err) {
          failure ??= reasonOf(err);
        }
      }
      if (failure !== null) {
        await this.failed(row, failure, delivered);
        return;
      }
      await this.deps.pool.query(
        'UPDATE auth.message_outbox SET sent_at = now(), delivered = $2 WHERE id = $1',
        [row.id, delivered],
      );
      this.deps.log.info(
        { outboxId: row.id, kind: row.kind, recipients: msg.recipients.length },
        'message sent',
      );
    } catch (err) {
      await this.failed(row, reasonOf(err));
    }
  }

  private async failed(
    row: OutboxRow,
    reason: string,
    delivered: Record<string, string> = row.delivered ?? {},
  ): Promise<void> {
    const attempts = row.attempts + 1;
    const now = (this.deps.now ?? (() => new Date()))();
    this.deps.log.warn(
      { outboxId: row.id, kind: row.kind, attempts, reason },
      'message send failed',
    );
    await this.deps.pool.query(
      `UPDATE auth.message_outbox SET attempts = $2, last_error = $3, delivered = delivered || $4,
              next_at = $5
        WHERE id = $1`,
      [
        row.id,
        attempts,
        reason,
        delivered,
        new Date(now.getTime() + (BACKOFF_MIN[attempts - 1] ?? 60) * 60_000),
      ],
    );
    if (attempts >= MAX_ATTEMPTS) await this.givenUpAlert(now, row, reason);
  }

  /**
   * Ruling 549 (worker review finding 7): one `message_send_failed` alert per notice kind and
   * cause in 24 hours, not one per row (76 e-mails live for one template 404). A later row with
   * the same kind and cause adds to the open alert's `count` and `outboxIds` (at most 20 ids)
   * instead of raising another.
   */
  private async givenUpAlert(now: Date, row: OutboxRow, reason: string): Promise<void> {
    const cause = causeWord(reason);
    const bumped = await this.deps.pool.query(
      `UPDATE audit.alert
          SET detail = jsonb_set(
                jsonb_set(detail, '{count}', to_jsonb(COALESCE((detail->>'count')::int, 1) + 1)),
                '{outboxIds}',
                CASE WHEN jsonb_array_length(COALESCE(detail->'outboxIds', '[]')) < 20
                     THEN COALESCE(detail->'outboxIds', '[]') || to_jsonb($4::bigint)
                     ELSE detail->'outboxIds' END)
        WHERE id = (SELECT id FROM audit.alert
                     WHERE code = 'message_send_failed' AND detail->>'kind' = $2
                       AND detail->>'reason' = $3 AND at > $1::timestamptz - interval '24 hours'
                     ORDER BY at DESC LIMIT 1)`,
      [now, row.kind, cause, Number(row.id)],
    );
    if ((bumped.rowCount ?? 0) > 0) return;
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail) VALUES ($1, 2, 'message_send_failed', $2)`,
      [now, { kind: row.kind, reason: cause, count: 1, outboxIds: [Number(row.id)] }],
    );
  }

  private async person(id: string | null): Promise<(Recipient & { name: string }) | null> {
    if (id === null) return null;
    const { rows } = await this.deps.pool.query<{
      id: string;
      mobile: string;
      email: string | null;
      display_name: string;
    }>('SELECT id, mobile, email, display_name FROM auth.person WHERE id = $1', [id]);
    const p = rows[0];
    return p === undefined
      ? null
      : { id: p.id, mobile: p.mobile, email: p.email, name: p.display_name, self: true };
  }

  /** Active Owners (active person, active Owner membership) of the given active firms. */
  private async owners(firmIds: string[]): Promise<Recipient[]> {
    const { rows } = await this.deps.pool.query<{
      id: string;
      mobile: string;
      email: string | null;
    }>(
      `SELECT DISTINCT o.id, o.mobile, o.email
         FROM auth.membership om
         JOIN core.firm f ON f.id = om.firm_id AND f.active
         JOIN auth.person o ON o.id = om.person_id AND o.status = 'active'
        WHERE om.firm_id = ANY($1) AND om.role = 'owner' AND om.status = 'active'`,
      [firmIds],
    );
    return rows.map((r) => ({ ...r, self: false }));
  }

  /** The person's active memberships on active firms. */
  private async activeFirms(personId: string): Promise<string[]> {
    const { rows } = await this.deps.pool.query<{ firm_id: string }>(
      `SELECT m.firm_id FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id AND f.active
        WHERE m.person_id = $1 AND m.status = 'active'`,
      [personId],
    );
    return rows.map((r) => r.firm_id);
  }

  private merge(person: Recipient | null, others: Recipient[]): Recipient[] {
    const out = new Map<string, Recipient>();
    if (person) out.set(person.id, person);
    for (const o of others) if (!out.has(o.id)) out.set(o.id, o);
    return [...out.values()];
  }

  /**
   * Security I2: a login alert whose words are not ours is never sent. It is closed with
   * bad_params and raises a severity-1 alert carrying the row id only, never the text.
   */
  private async refuse(row: OutboxRow): Promise<void> {
    await this.deps.pool.query(
      `UPDATE auth.message_outbox SET sent_at = now(), last_error = 'bad_params' WHERE id = $1`,
      [row.id],
    );
    await this.deps.pool.query(
      `INSERT INTO audit.alert (severity, code, detail) VALUES (1, 'login_alert_refused', $1)`,
      [{ outboxId: row.id }],
    );
    this.deps.log.error({ outboxId: row.id }, 'login alert refused: params outside the vocabulary');
  }

  private async loginAlert(row: OutboxRow, person: Recipient & { name: string }) {
    const p = row.params as {
      deviceLabel?: string;
      city?: string | null;
      at?: string;
      abroad?: string;
    };
    const device = String(p.deviceLabel ?? '');
    const city = p.city ?? '';
    const at = formatIst(new Date(String(p.at)));
    const phone = this.deps.backofficePhone;
    const recipients = this.merge(person, await this.owners(await this.activeFirms(person.id)));
    if (p.abroad !== undefined) {
      // Ruling 514: a trusted device used outside India. The approved login_alert template is
      // reused; its place slot says where, by country code only.
      const where = `outside India (${p.abroad})`;
      return {
        recipients,
        // Owner 07-12-2026: the WhatsApp sign-in alert (gn_signin_alert) shows no device, place
        // or time; its one parameter is the back-office phone. The e-mail keeps the detail.
        params: [phone],
        mail: (r: Recipient) => ({
          subject: `${BRAND.name}: used from outside India`,
          text: r.self
            ? `Your ${BRAND.name} account was used from ${where} on ${device}, ${at} IST.\n` +
              `Not you? Log out that device under You > Devices, or call ${phone}.`
            : `${person.name}'s ${BRAND.name} login was used from ${where} on ${device}, ${at} IST.\n` +
              `Not expected? Call ${phone}.`,
        }),
      };
    }
    const where = city === '' ? '' : `, ${city}`;
    return {
      recipients,
      // Owner 07-12-2026: WhatsApp gets only the back-office phone (see above).
      params: [phone],
      mail: (r: Recipient) => ({
        subject: `${BRAND.name}: new login`,
        text: r.self
          ? `New login to your ${BRAND.name} account: ${device}${where}, ${at} IST.\n` +
            `Not you? Call ${phone}.`
          : `New login by ${person.name} to your store's ${BRAND.name}: ${device}${where}, ${at} IST.\n` +
            `Not expected? Call ${phone}.`,
      }),
    };
  }

  private async provisioningNotice(row: OutboxRow, person: Recipient & { name: string }) {
    const p = row.params as Partial<ProvisioningNoticeParams>;
    const label = NOTICE_LABELS[p.change as NoticeChange] ?? 'Account change';
    const when = p.effectiveAt ? formatIst(new Date(p.effectiveAt)) : 'now';
    const phone = this.deps.backofficePhone;
    const named: Recipient[] = [];
    for (const id of p.notifyPersonIds ?? []) {
      const n = await this.person(id);
      if (n !== null) named.push({ ...n, self: false });
    }
    const recipients = this.merge(p.toPerson === true ? person : null, [
      ...(await this.owners(p.firmIds ?? [])),
      ...named,
    ]);
    if (typeof p.store === 'string' && String(p.change).startsWith('store_'))
      return {
        recipients,
        params: [label, p.store, when, phone],
        mail: () => ({
          subject: `${BRAND.name}: store change`,
          text:
            `${label}: ${p.store} on ${BRAND.name}. ` +
            `Takes effect: ${when}${p.effectiveAt ? ' IST' : ''}.\nNot expected? Call ${phone}.`,
        }),
      };
    return {
      recipients,
      params: [label, person.name, when, phone],
      mail: () => ({
        subject: `${BRAND.name}: account change`,
        text:
          `${label} for ${person.name} on ${BRAND.name}. ` +
          `Takes effect: ${when}${p.effectiveAt ? ' IST' : ''}.\nNot expected? Call ${phone}.`,
      }),
    };
  }
}

/** A failure reason as a fixed word for the alert: `http_404`, `network`, else `error`. */
export function causeWord(reason: string): string {
  const m = /HTTP (\d{3})/.exec(reason);
  if (m) return `http_${m[1]}`;
  return /network/.test(reason) ? 'network' : 'error';
}
