import { createHash } from 'node:crypto';
import { BRAND } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { ALERT_REASON_CODES } from '../provisioning/contract.js';
import type { Mailer } from './mailer.js';
import { formatIst } from './message-dispatcher.js';
import { reasonOf } from './otp-dispatcher.js';
import type { WhatsAppSender } from './whatsapp.js';

export interface AlertDispatcherDeps {
  /** portal_sync */
  pool: pg.Pool;
  whatsapp: WhatsAppSender;
  mailer: Mailer;
  log: Logger;
  /** ALERT_MOBILES (E.164) */
  mobiles: string[];
  /** ALERT_EMAILS */
  emails: string[];
  /** Clock for the retry spacing (tests). */
  now?: () => Date;
}

interface Delivery {
  attempts: number;
  /** ISO time it was delivered; null while not. */
  at: string | null;
  error?: string;
  /** ISO time before which this recipient is not tried again (after a failure). */
  retryAt?: string;
}

interface AlertRow {
  id: string;
  at: Date;
  severity: number;
  code: string;
  detail: Record<string, unknown>;
  delivery: Record<string, Delivery>;
  sent_at: Date | null;
}

const BATCH = 50;
/**
 * Tries per recipient and channel; after that the recipient is given up for that alert. Ruling
 * 549 (worker review Low 30): 8, was 5 (given up after about 18 minutes of an SMTP outage, with
 * e-mail the only channel live); now about 4 hours.
 */
export const ALERT_MAX_ATTEMPTS = 8;
/** Minutes before try n+1 (after 1 ... 7 failures): short first, an alert is urgent. */
const ALERT_BACKOFF_MIN = [1, 2, 5, 10, 30, 60, 120];
/**
 * Detail keys that are ids or references; nothing else from detail leaves the database. Snake
 * case too (Ruling 100): the account alerts carry `firm_id`.
 */
const ID_KEY = /(Id|Ids|Ref|_id|_ids)$/;
/** Fixed reason codes that may appear too (they are codes, never personal data). */
const REASON_CODES = new Set<string>(ALERT_REASON_CODES);
/**
 * Push review 09-12 (finding 11): detail keys whose value is a fixed word (the push `channel`, a
 * push failure `reason` such as `credentials` or `http_500`, a `job` name, a queue `stage`, a
 * notice `kind`). Only lower-case letters and `_`, with at most a 3-digit status at the end: no
 * number, name or address fits.
 */
const WORD_KEYS = new Set(['channel', 'reason', 'job', 'stage', 'kind']);
const FIXED_WORD = /^[a-z][a-z_]{0,39}(_\d{3})?$/;
/** Detail keys that are small counts (minutes late, rows waiting, days a certificate has left). */
const COUNT_KEYS = new Set(['count', 'minutes', 'before', 'kept', 'days']);
/**
 * Ruling 549 (worker review finding 8): keys that hold a list of uuids only (the order and
 * channel alerts' `orders`, `ids`, `issues`, `requests`, `id`). Mailed only when every value is a
 * uuid.
 */
const UUID_LIST_KEYS = new Set(['orders', 'ids', 'issues', 'requests', 'id']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when this detail entry may leave the database in an alert e-mail. */
export function mailableDetail(k: string, v: unknown): boolean {
  if (ID_KEY.test(k)) return true;
  if (UUID_LIST_KEYS.has(k))
    return typeof v === 'string'
      ? UUID.test(v)
      : Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === 'string' && UUID.test(x));
  if (k === 'reason' && REASON_CODES.has(String(v))) return true;
  if (WORD_KEYS.has(k)) return typeof v === 'string' && FIXED_WORD.test(v);
  if (COUNT_KEYS.has(k)) return Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e7;
  return false;
}

/** A recipient is stored as a hash, never as the number or address. */
const keyOf = (channel: 'whatsapp' | 'email', to: string): string =>
  `${channel}:${createHash('sha256').update(to).digest('hex').slice(0, 16)}`;

/**
 * Sends `audit.alert` rows to the security team: WhatsApp template `security_alert` to each
 * ALERT_MOBILES number and one email to each ALERT_EMAILS address. Messages carry ids and codes
 * only. Each recipient and channel is tracked on its own (review Task 9 I1): one that got the
 * alert is never sent it again, one that fails is retried up to 5 times, and an email is still
 * tried while WhatsApp is down. `sent_at` marks the first delivery on any channel; `done_at`
 * ends the work once every recipient has it or has used its tries.
 */
export class AlertDispatcher {
  constructor(private readonly deps: AlertDispatcherDeps) {}

  /** Works up to 50 pending alerts; returns how many were delivered for the first time. */
  async runOnce(): Promise<number> {
    const { mobiles, emails } = this.deps;
    if (mobiles.length === 0 && emails.length === 0) return 0;
    const { rows } = await this.deps.pool.query<AlertRow>(
      `SELECT id, at, severity, code, detail, delivery, sent_at FROM audit.alert
        WHERE done_at IS NULL ORDER BY at, id LIMIT $1`,
      [BATCH],
    );
    let delivered = 0;
    for (const a of rows) if (await this.dispatch(a)) delivered++;
    return delivered;
  }

  /** True when this run delivered the alert for the first time. */
  private async dispatch(a: AlertRow): Promise<boolean> {
    const { mobiles, emails } = this.deps;
    const now = (this.deps.now ?? (() => new Date()))();
    const when = formatIst(a.at);
    const state: Record<string, Delivery> = { ...(a.delivery ?? {}) };
    const sends: { key: string; send: () => Promise<void> }[] = [
      ...mobiles.map((m) => ({
        key: keyOf('whatsapp', m),
        send: () =>
          this.deps.whatsapp.sendTemplate(m, 'security_alert', [
            String(a.id),
            a.code,
            `severity ${a.severity}`,
            when,
          ]),
      })),
      ...emails.map((e) => ({ key: keyOf('email', e), send: () => this.email(a, when, e) })),
    ];
    for (const { key, send } of sends) {
      const st = state[key] ?? { attempts: 0, at: null };
      if (st.at !== null || st.attempts >= ALERT_MAX_ATTEMPTS) continue;
      if (st.retryAt !== undefined && Date.parse(st.retryAt) > now.getTime()) continue;
      try {
        await send();
        state[key] = { attempts: st.attempts + 1, at: now.toISOString() };
      } catch (err) {
        const reason = reasonOf(err);
        const attempts = st.attempts + 1;
        state[key] = {
          attempts,
          at: null,
          error: reason,
          retryAt: new Date(
            now.getTime() + (ALERT_BACKOFF_MIN[attempts - 1] ?? 120) * 60_000,
          ).toISOString(),
        };
        this.deps.log.warn(
          { alertId: a.id, code: a.code, channel: key.split(':')[0], reason },
          'alert send failed',
        );
      }
    }
    const results = sends.map((s) => state[s.key] as Delivery);
    const any = results.some((r) => r.at !== null);
    const done = results.every((r) => r.at !== null || r.attempts >= ALERT_MAX_ATTEMPTS);
    if (done && !any)
      this.deps.log.error({ alertId: a.id, code: a.code }, 'alert could not be delivered');
    await this.deps.pool.query(
      `UPDATE audit.alert SET delivery = $2,
              sent_at = CASE WHEN $3 THEN coalesce(sent_at, now()) ELSE sent_at END,
              done_at = CASE WHEN $4 THEN now() END
        WHERE id = $1`,
      [a.id, state, any, done],
    );
    return any && a.sent_at === null;
  }

  private async email(a: AlertRow, when: string, to: string): Promise<void> {
    const ids = Object.entries(a.detail ?? {})
      .filter(([k, v]) => mailableDetail(k, v))
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
    await this.deps.mailer.send(
      [to],
      `[${BRAND.name}] severity ${a.severity} alert ${a.code} #${a.id}`,
      [
        `Alert #${a.id}`,
        `Code: ${a.code}`,
        `Severity: ${a.severity}`,
        `At: ${when} IST`,
        ...ids,
      ].join('\n'),
    );
  }
}
