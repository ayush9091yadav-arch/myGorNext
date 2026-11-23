import {
  CATEGORY_OF,
  DEFAULT_ON,
  DEFAULT_QUIET,
  MARKETING_CATEGORIES,
  MARKETING_WEEKLY_CAP,
  MESSAGE_EXPIRY_HOURS,
  MESSAGE_MAX_TRIES,
  type NotificationFields,
  type NotificationKind,
  type NotifyCategory,
  type QuietHours,
  type Role,
  emailCopy,
  inQuietHours,
  kindsFor,
  messageParams,
  messageParamsProblem,
  quietEndsAt,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { Mailer } from './mailer.js';
import type { NotifySender } from './notify-sender.js';
import { reasonOf } from './otp-dispatcher.js';

/**
 * Message alerts for notifications (plan 10, Rulings 190-194). Off in the read-only pilot: main
 * schedules this only when NOTIFY_WHATSAPP or NOTIFY_EMAIL is on.
 *
 * Fan-out: each new notice becomes one core.notify_message row per channel for each active person
 * of the firm whose role may see the kind and who has its group on (Documents, Payments and
 * Deliveries on by default; Offers and New launches only once turned on). A notice older than 24
 * hours gets none. Send: every check is made again at send time (the person, the role, the
 * settings, STOP); quiet hours move a message to their end; marketing messages stop at 2 a person
 * a week; a message not sent within 24 hours of its notice expires; 5 failed tries end it.
 *
 * One run at a time (Ruling 198): the run holds a session advisory lock, as the other outboxes
 * do, so a second worker (a deploy overlap, a dev script beside the worker) returns `busy` and
 * never sends the same message again; every end state is written only while the row is pending.
 */
export interface MessagesDeps {
  /** portal_sync */
  pool: pg.Pool;
  log: Logger;
  /** Absent: no WhatsApp messages (NOTIFY_WHATSAPP=off). */
  sender?: NotifySender;
  /** Absent: no e-mail copy (NOTIFY_EMAIL=off). */
  mailer?: Mailer;
  /** Delivery kinds are messaged only while deliveries are on (Ruling 92). */
  deliveries: boolean;
  now?: () => Date;
}

const LOCK_KEY = 'notify_messages';
const FAN_BATCH = 200;
const SEND_BATCH = 20;
const ALERT_REPEAT_HOURS = 24;
/** Minutes before try n+1 (after 1, 2, 3, 4 failures). */
const BACKOFF_MIN = [1, 5, 30, 60];

interface Prefs {
  on: readonly NotifyCategory[];
  quiet: QuietHours | null;
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** A settings row, or the defaults when the person never saved any (Ruling 192). */
function prefsOf(row: {
  enabled: string[] | null;
  quiet_from: number | null;
  quiet_to: number | null;
  has_pref: boolean;
}): Prefs {
  if (!row.has_pref) return { on: DEFAULT_ON, quiet: DEFAULT_QUIET };
  return {
    on: (row.enabled ?? []) as NotifyCategory[],
    quiet:
      row.quiet_from === null || row.quiet_to === null
        ? null
        : { from: hhmm(row.quiet_from), to: hhmm(row.quiet_to) },
  };
}

const PREF_COLUMNS = `pr.enabled, pr.quiet_from, pr.quiet_to, (pr.person_id IS NOT NULL) AS has_pref`;

interface DueRow {
  id: string;
  notification_id: string;
  firm_id: string;
  person_id: string;
  channel: 'whatsapp' | 'email';
  marketing: boolean;
  tries: number;
  kind: NotificationKind;
  doc_code: string | null;
  doc_number: string | null;
  doc_date: string | null;
  brand: string | null;
  name: string | null;
  note_at: Date;
  mobile: string | null;
  email: string | null;
  role: Role | null;
  stopped: boolean;
  enabled: string[] | null;
  quiet_from: number | null;
  quiet_to: number | null;
  has_pref: boolean;
}

export class NotificationMessages {
  private readonly now: () => Date;

  constructor(private readonly deps: MessagesDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Fan-out, then the due sends, under the run lock; `busy` when another run holds it. */
  async runOnce(): Promise<{ fanned: number; sent: number; busy?: true }> {
    const c = await this.deps.pool.connect();
    let locked = false;
    try {
      locked = (
        await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
          LOCK_KEY,
        ])
      ).rows[0]!.ok;
      if (!locked) return { fanned: 0, sent: 0, busy: true };
      const fanned = await this.fanOut();
      const sent = await this.sendDue();
      return { fanned, sent };
    } finally {
      if (locked)
        await c.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
      c.release();
    }
  }

  private channels(): ('whatsapp' | 'email')[] {
    return [
      ...(this.deps.sender ? (['whatsapp'] as const) : []),
      ...(this.deps.mailer ? (['email'] as const) : []),
    ];
  }

  /** New notices -> message rows. Returns the number of notices handled. */
  async fanOut(): Promise<number> {
    const { pool } = this.deps;
    const now = this.now();
    const expiry = new Date(now.getTime() - MESSAGE_EXPIRY_HOURS * 3600_000);
    const channels = this.channels();
    const { rows: notes } = await pool.query<{
      id: string;
      firm_id: string;
      kind: NotificationKind;
      created_at: Date;
    }>(
      `SELECT id, firm_id, kind, created_at FROM dealer.notification
        WHERE NOT fanned_out ORDER BY created_at, id LIMIT $1`,
      [FAN_BATCH],
    );
    for (const n of notes) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        if (n.created_at > expiry && channels.length > 0 && CATEGORY_OF[n.kind] !== null) {
          const { rows: people } = await c.query<{
            id: string;
            email: string | null;
            role: Role;
            enabled: string[] | null;
            quiet_from: number | null;
            quiet_to: number | null;
            has_pref: boolean;
          }>(
            `SELECT p.id, p.email, m.role, ${PREF_COLUMNS}
               FROM auth.membership m
               JOIN auth.person p ON p.id = m.person_id AND p.status = 'active'
               JOIN core.firm f ON f.id = m.firm_id AND f.active
               LEFT JOIN dealer.notify_pref pr ON pr.firm_id = m.firm_id AND pr.person_id = p.id
              WHERE m.firm_id = $1 AND m.status = 'active'`,
            [n.firm_id],
          );
          const category = CATEGORY_OF[n.kind];
          const marketing = category !== null && MARKETING_CATEGORIES.includes(category);
          // Plan 13 (Ruling 259): an in-app-only kind (order) never makes a message.
          for (const p of people) {
            if (category === null) break;
            if (!kindsFor(p.role, { deliveries: this.deps.deliveries }).includes(n.kind)) continue;
            if (!prefsOf(p).on.includes(category)) continue;
            for (const ch of channels) {
              if (ch === 'email' && p.email === null) continue;
              await c.query(
                `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel,
                                                  marketing, next_at, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $6)
                 ON CONFLICT (notification_id, person_id, channel) DO NOTHING`,
                [n.id, n.firm_id, p.id, ch, marketing, now],
              );
            }
          }
        }
        await c.query('UPDATE dealer.notification SET fanned_out = true WHERE id = $1', [n.id]);
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        this.deps.log.warn(
          { job: 'notify_messages', notificationId: n.id, reason: reasonOf(err) },
          'fan-out failed, retried next run',
        );
      } finally {
        c.release();
      }
    }
    return notes.length;
  }

  /** Due messages: checked again, then sent. Returns the number sent. */
  async sendDue(): Promise<number> {
    const { pool } = this.deps;
    const now = this.now();
    const { rows } = await pool.query<DueRow>(
      `SELECT q.id, q.notification_id, q.firm_id, q.person_id, q.channel, q.marketing, q.tries,
              n.kind, n.doc_code, n.doc_number, to_char(n.doc_date, 'YYYY-MM-DD') AS doc_date,
              n.brand, n.name, n.created_at AS note_at,
              p.mobile, p.email, m.role,
              EXISTS (SELECT 1 FROM core.wa_stop s WHERE s.mobile = p.mobile) AS stopped,
              ${PREF_COLUMNS}
         FROM core.notify_message q
         JOIN dealer.notification n ON n.id = q.notification_id
         LEFT JOIN auth.person p ON p.id = q.person_id AND p.status = 'active'
         LEFT JOIN auth.membership m ON m.person_id = q.person_id AND m.firm_id = q.firm_id
              AND m.status = 'active'
              AND EXISTS (SELECT 1 FROM core.firm f WHERE f.id = q.firm_id AND f.active)
         LEFT JOIN dealer.notify_pref pr ON pr.firm_id = q.firm_id AND pr.person_id = q.person_id
        WHERE q.state = 'pending' AND q.next_at <= $1
        ORDER BY q.next_at, q.id LIMIT $2`,
      [now, SEND_BATCH],
    );
    let sent = 0;
    for (const r of rows) if (await this.one(r, now)) sent++;
    return sent;
  }

  private async finish(
    id: string,
    state: 'skipped' | 'expired' | 'failed',
    reason: string,
  ): Promise<void> {
    await this.deps.pool.query(
      `UPDATE core.notify_message SET state = $2, reason = $3 WHERE id = $1 AND state = 'pending'`,
      [id, state, reason],
    );
  }

  private async one(r: DueRow, now: Date): Promise<boolean> {
    const expiry = r.note_at.getTime() + MESSAGE_EXPIRY_HOURS * 3600_000;
    if (now.getTime() >= expiry) {
      await this.finish(r.id, 'expired', 'expired');
      return false;
    }
    const { sender, mailer } = this.deps;
    const send: { sender: NotifySender; to: string } | { mailer: Mailer; to: string } | null =
      r.channel === 'whatsapp'
        ? sender !== undefined && r.mobile !== null
          ? { sender, to: r.mobile }
          : null
        : mailer !== undefined && r.email !== null
          ? { mailer, to: r.email }
          : null;
    if (send === null) {
      await this.finish(r.id, 'skipped', 'channel_off');
      return false;
    }
    if (
      r.role === null ||
      !kindsFor(r.role, { deliveries: this.deps.deliveries }).includes(r.kind)
    ) {
      await this.finish(r.id, 'skipped', 'no_access');
      return false;
    }
    const prefs = prefsOf(r);
    const category = CATEGORY_OF[r.kind];
    if (category === null || r.kind === 'order' || r.kind === 'issue' || r.kind === 'letter') {
      await this.finish(r.id, 'skipped', 'no_access');
      return false;
    }
    if (!prefs.on.includes(category)) {
      await this.finish(r.id, 'skipped', 'opted_out');
      return false;
    }
    // Ruling 193: STOP to the notification number stops every notification message to it.
    if (r.channel === 'whatsapp' && r.stopped) {
      await this.finish(r.id, 'skipped', 'stopped');
      return false;
    }
    if (inQuietHours(prefs.quiet, now) && prefs.quiet !== null) {
      await this.deps.pool.query('UPDATE core.notify_message SET next_at = $2 WHERE id = $1', [
        r.id,
        quietEndsAt(prefs.quiet, now),
      ]);
      return false;
    }
    if (r.marketing) {
      const c = await this.deps.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM core.notify_message
          WHERE person_id = $1 AND channel = $2 AND marketing AND state = 'sent'
            AND sent_at > $3::timestamptz - interval '7 days'`,
        [r.person_id, r.channel, now],
      );
      if ((c.rows[0]?.n ?? 0) >= MARKETING_WEEKLY_CAP) {
        await this.finish(r.id, 'skipped', 'weekly_cap');
        return false;
      }
    }
    const fields: NotificationFields = {
      kind: r.kind,
      docCode: r.doc_code,
      docNumber: r.doc_number,
      docDate: r.doc_date,
      brand: r.brand,
      name: r.name,
    };
    // Rulings 191, 204: system values only, on both channels. Anything else is never sent.
    const params = messageParams(fields);
    if (messageParamsProblem(r.kind, params) !== null) {
      await this.finish(r.id, 'failed', 'bad_params');
      await this.alert(now, 'notify_params_refused', 2, {
        notification_id: r.notification_id,
        kind: r.kind,
      });
      return false;
    }
    try {
      if ('sender' in send) await send.sender.send(send.to, r.kind, params);
      else {
        const m = emailCopy(fields);
        await send.mailer.send([send.to], m.subject, m.text);
      }
    } catch (err) {
      const tries = r.tries + 1;
      const done = tries >= MESSAGE_MAX_TRIES;
      await this.deps.pool.query(
        `UPDATE core.notify_message
            SET tries = $2, state = CASE WHEN $3 THEN 'failed' ELSE state END,
                reason = $4, next_at = $5
          WHERE id = $1 AND state = 'pending'`,
        [
          r.id,
          tries,
          done,
          'send_failed',
          new Date(now.getTime() + (BACKOFF_MIN[tries - 1] ?? 60) * 60_000),
        ],
      );
      this.deps.log.warn(
        {
          job: 'notify_messages',
          messageId: r.id,
          channel: r.channel,
          tries,
          reason: reasonOf(err),
        },
        'message alert failed',
      );
      if (done)
        await this.alert(now, 'notify_send_failed', 2, { message_id: r.id, channel: r.channel });
      return false;
    }
    await this.deps.pool.query(
      `UPDATE core.notify_message SET state = 'sent', sent_at = $2, reason = NULL
        WHERE id = $1 AND state = 'pending'`,
      [r.id, now],
    );
    this.deps.log.info(
      { job: 'notify_messages', messageId: r.id, kind: r.kind, channel: r.channel },
      'message alert sent',
    );
    return true;
  }

  /** At most once a day per code; ids only, never a number, a name or the words. */
  private async alert(
    now: Date,
    code: string,
    severity: 2 | 3,
    detail: Record<string, string>,
  ): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, $5, $2::text, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2::text AND at > $1::timestamptz - make_interval(hours => $4))`,
      [now, code, JSON.stringify(detail), ALERT_REPEAT_HOURS, severity],
    );
  }
}
