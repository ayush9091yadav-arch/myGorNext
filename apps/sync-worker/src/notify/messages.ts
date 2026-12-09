import {
  CATEGORY_OF,
  DEFAULT_ON,
  DEFAULT_TYPE_SETTING,
  GROUPLESS_PUSH_CHANNEL,
  GROUPLESS_PUSH_KINDS,
  DEFAULT_QUIET,
  MARKETING_CATEGORIES,
  MARKETING_WEEKLY_CAP,
  MESSAGE_EXPIRY_HOURS,
  MESSAGE_KINDS,
  MESSAGE_MAX_TRIES,
  PUSH_DAILY_CAP,
  PUSH_DEVICE_IDLE_DAYS,
  PUSH_ONLY_KINDS,
  canSeePushAmount,
  type NotificationFields,
  type NotificationKind,
  type BroadcastType,
  type SchemeNoticeEvent,
  type NotifyCategory,
  type NotifyTypeSetting,
  type OrderNoticeState,
  type PushPlatform,
  type QuietHours,
  type Role,
  emailCopy,
  inQuietHours,
  kindsFor,
  messageParams,
  messageParamsProblem,
  noticeSettingKey,
  orderRef,
  pushText,
  pushTextProblem,
  quietEndsAt,
} from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { Mailer } from './mailer.js';
import type { NotifySender } from './notify-sender.js';
import { unreadCount } from './unread.js';
import { reasonOf } from './otp-dispatcher.js';
import { type PushOutcome, type PushSender, type PushTarget, reasonWord } from './push-sender.js';
import { failureCause } from '../schedule.js';

/**
 * Message alerts for notifications (plan 10, Rulings 190-194). Off in the read-only pilot: main
 * schedules this only when NOTIFY_WHATSAPP or NOTIFY_EMAIL is on.
 *
 * Fan-out: each new notice becomes one core.notify_message row per channel for each active person
 * of the firm whose role may see the kind and who has its group on (Documents, Payments and
 * Deliveries on by default; Offers and New launches only once turned on, except by push, where
 * they follow GroNext's per-type switch only: Ruling 544). A notice older than 24 hours gets none. Send: every check is made again at send time (the person, the role, the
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
  /** Plan 15 (Ruling 321): the push senders that are on (app: FCM and APNs; web: VAPID). */
  push?: { app?: PushSender; web?: PushSender };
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
  /** GroNext's global quiet hours (settings feed), push only; held as the person's are. */
  globalQuiet?: QuietHours | null;
  /** Ruling 457: "Show amounts in notifications"; off unless the person turned it on. */
  amounts: boolean;
}

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** A settings row, or the defaults when the person never saved any (Ruling 192). */
function prefsOf(row: {
  enabled: string[] | null;
  quiet_from: number | null;
  quiet_to: number | null;
  has_pref: boolean;
  push_amounts?: boolean | null;
}): Prefs {
  if (!row.has_pref) return { on: DEFAULT_ON, quiet: DEFAULT_QUIET, amounts: false };
  return {
    amounts: row.push_amounts === true,
    on: (row.enabled ?? []) as NotifyCategory[],
    quiet:
      row.quiet_from === null || row.quiet_to === null
        ? null
        : { from: hhmm(row.quiet_from), to: hhmm(row.quiet_to) },
  };
}

const PREF_COLUMNS = `pr.enabled, pr.quiet_from, pr.quiet_to, (pr.person_id IS NOT NULL) AS has_pref,
  pr.push_amounts`;

type Channel = 'whatsapp' | 'email' | 'push';

/**
 * GroNext's settings (catalogue.notify_settings, the last good copy of the settings feed,
 * docs/notify-settings-contract.md): per type push / in-app / amounts, and the global quiet hours.
 * They gate the PUSH channel on top of the person's own settings (no app or web screen saves those
 * any more; a choice saved earlier still counts, except for offers and launches, Ruling 544): a type whose row says push off sends none, the global quiet hours hold a push as the
 * person's do, and an amount shows only while both the type row and the person allow it. With no
 * copy ever synced, nothing changes: every type is on and the person's settings alone decide.
 */
interface Settings {
  types: Record<string, NotifyTypeSetting>;
  quiet: QuietHours | null;
}

/** The type row that governs a notice: its own, or the defaults (all on, amounts off). */
function typeSetting(
  st: Settings,
  n: {
    kind: NotificationKind;
    scheme_event?: SchemeNoticeEvent | null;
    broadcast_type?: BroadcastType | null;
  },
): NotifyTypeSetting {
  const key = noticeSettingKey({
    kind: n.kind,
    schemeEvent: n.scheme_event ?? null,
    broadcastType: n.broadcast_type ?? null,
  });
  return (key === null ? undefined : st.types[key]) ?? DEFAULT_TYPE_SETTING;
}

/**
 * The alert group of a kind, for the person's settings and the Android channel; a group-less kind
 * that pushes (a broadcast) has no group to switch and the existing channel GROUPLESS_PUSH_CHANNEL.
 */
const groupOf = (k: NotificationKind): NotifyCategory | null => CATEGORY_OF[k];

/**
 * Ruling 544 (push review 09-12, finding 2): the app has no alert settings screen any more, so
 * nobody can turn a group on. For PUSH, offers and launches follow GroNext's per-type switch
 * (catalogue.notify_settings) only and go to every registered phone; the 2-a-week marketing cap
 * and the 20-a-day cap still hold. Every other group still honours a choice saved earlier (the
 * defaults have them on). WhatsApp and the e-mail copy keep the opt-in rule of Ruling 192.
 */
function groupOn(prefs: Prefs, category: NotifyCategory | null, channel: Channel): boolean {
  if (category === null) return true;
  if (channel === 'push' && MARKETING_CATEGORIES.includes(category)) return true;
  return prefs.on.includes(category);
}

/**
 * Push review 09-12 (finding 9): the send order. Transactional notices (documents, payments,
 * deliveries, orders, schemes) go first, then GroNext broadcasts, then offers and launches, so a
 * large broadcast never delays an order update. Within a class: oldest due first.
 */
const SEND_PRIORITY = `CASE WHEN q.marketing THEN 2 WHEN n.kind = 'broadcast' THEN 1 ELSE 0 END`;

/** A fixed reason word for an alert detail: `http_500`, `network`, or the error class. */
export function alertReason(reason: string): string {
  const http = /HTTP (\d{3})/.exec(reason);
  if (http) return `http_${http[1]}`;
  if (/^[a-z][a-z0-9_]{0,39}$/.test(reason)) return reason;
  return reasonWord(reason.replace(/^SendFailed: /, ''));
}
const pushesWithoutGroup = (k: NotificationKind): boolean => GROUPLESS_PUSH_KINDS.includes(k);

interface DueRow {
  id: string;
  notification_id: string;
  firm_id: string;
  person_id: string;
  channel: Channel;
  marketing: boolean;
  tries: number;
  delivered: Record<string, string>;
  kind: NotificationKind;
  order_id: string | null;
  order_state: OrderNoticeState | null;
  body: string | null;
  scheme_event: SchemeNoticeEvent | null;
  broadcast_type: BroadcastType | null;
  doc_code: string | null;
  doc_number: string | null;
  doc_date: string | null;
  brand: string | null;
  name: string | null;
  note_at: Date;
  mobile: string | null;
  email: string | null;
  /** False when the person is gone or blocked. */
  person_active: boolean;
  role: Role | null;
  stopped: boolean;
  enabled: string[] | null;
  quiet_from: number | null;
  quiet_to: number | null;
  has_pref: boolean;
  push_amounts: boolean | null;
}

/** The structured fields of a due row (the words are made from these only). */
function fieldsOf(r: DueRow): NotificationFields {
  return {
    kind: r.kind,
    docCode: r.doc_code,
    docNumber: r.doc_number,
    docDate: r.doc_date,
    brand: r.brand,
    name: r.name,
    orderRef: r.order_id !== null ? orderRef(r.order_id) : null,
    orderState: r.order_state,
    body: r.body,
    schemeEvent: r.scheme_event,
    broadcastType: r.broadcast_type,
  };
}

/**
 * Review fix (caps): a message counts toward the 20-a-day and 2-a-week caps once it reached the
 * person: sent, or (push) delivered to any device even if another device then failed it.
 * `now` is the query parameter holding the current time ($3 unless named).
 */
const REACHED_SINCE = (span: string, now = '$3') =>
  `((m.state = 'sent' AND m.sent_at > ${now}::timestamptz - interval '${span}')
     OR (m.channel = 'push' AND EXISTS (
           SELECT 1 FROM jsonb_each_text(m.delivered) e
            WHERE e.value::timestamptz > ${now}::timestamptz - interval '${span}')))`;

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

  /** The last good settings copy, or null when GroNext's settings never synced. */
  private async settings(): Promise<Settings | null> {
    const r = await this.deps.pool.query<{
      types: Record<string, NotifyTypeSetting>;
      quiet_from: number | null;
      quiet_to: number | null;
    }>('SELECT types, quiet_from, quiet_to FROM catalogue.notify_settings WHERE id');
    const row = r.rows[0];
    if (row === undefined) return null;
    return {
      types: row.types,
      quiet:
        row.quiet_from === null || row.quiet_to === null
          ? null
          : { from: hhmm(row.quiet_from), to: hhmm(row.quiet_to) },
    };
  }

  private channels(): Channel[] {
    return [
      ...(this.deps.sender ? (['whatsapp'] as const) : []),
      ...(this.deps.mailer ? (['email'] as const) : []),
      ...(this.platforms().length > 0 ? (['push'] as const) : []),
    ];
  }

  /** The platforms a push sender is on for (Ruling 321). */
  private platforms(): PushPlatform[] {
    return [
      ...(this.deps.push?.app ? (['ios', 'android'] as const) : []),
      ...(this.deps.push?.web ? (['web'] as const) : []),
    ];
  }

  /** The kinds a role may get by this channel: order notices push only (Rulings 259, 316). */
  private kinds(role: Role, channel: Channel): NotificationKind[] {
    return kindsFor(role, {
      deliveries: this.deps.deliveries,
      ordering: channel === 'push',
    }).filter((k) => channel === 'push' || !PUSH_ONLY_KINDS.includes(k));
  }

  /** New notices -> message rows. Returns the number of notices handled. */
  async fanOut(): Promise<number> {
    const { pool } = this.deps;
    const now = this.now();
    const expiry = new Date(now.getTime() - MESSAGE_EXPIRY_HOURS * 3600_000);
    const channels = this.channels();
    const st = await this.settings();
    const { rows: notes } = await pool.query<{
      id: string;
      firm_id: string;
      kind: NotificationKind;
      created_at: Date;
      scheme_event: SchemeNoticeEvent | null;
      broadcast_type: BroadcastType | null;
    }>(
      `SELECT id, firm_id, kind, created_at, scheme_event, broadcast_type FROM dealer.notification
        WHERE NOT fanned_out ORDER BY created_at, id LIMIT $1`,
      [FAN_BATCH],
    );
    for (const n of notes) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const category = groupOf(n.kind);
        if (
          n.created_at > expiry &&
          channels.length > 0 &&
          (category !== null || pushesWithoutGroup(n.kind))
        ) {
          const { rows: people } = await c.query<{
            id: string;
            email: string | null;
            role: Role;
            enabled: string[] | null;
            quiet_from: number | null;
            quiet_to: number | null;
            has_pref: boolean;
            has_push: boolean;
          }>(
            `SELECT p.id, p.email, m.role, ${PREF_COLUMNS},
                    EXISTS (SELECT 1 FROM auth.push_subscription s
                              JOIN auth.trusted_device d ON d.id = s.device_id
                             WHERE s.person_id = p.id AND s.platform = ANY($2)
                               AND d.last_used_at > $3::timestamptz - make_interval(days => $4))
                      AS has_push
               FROM auth.membership m
               JOIN auth.person p ON p.id = m.person_id AND p.status = 'active'
               JOIN core.firm f ON f.id = m.firm_id AND f.active
               LEFT JOIN dealer.notify_pref pr ON pr.firm_id = m.firm_id AND pr.person_id = p.id
              WHERE m.firm_id = $1 AND m.status = 'active'`,
            [n.firm_id, this.platforms(), now, PUSH_DEVICE_IDLE_DAYS],
          );
          const marketing = category !== null && MARKETING_CATEGORIES.includes(category);
          // GroNext's settings: a type whose push is off makes no push rows.
          const pushOn = st === null || typeSetting(st, n).push;
          const rowsPerson: string[] = [];
          const rowsChannel: Channel[] = [];
          for (const p of people) {
            const pp = prefsOf(p);
            for (const ch of channels) {
              if (!groupOn(pp, category, ch)) continue;
              // Plan 13 (Ruling 259, amended by 316): an order notice pushes, never a message
              // (a broadcast too).
              if (!this.kinds(p.role, ch).includes(n.kind)) continue;
              if (ch === 'push' && !pushOn) continue;
              if (ch === 'email' && p.email === null) continue;
              // Ruling 321: a push row only for a person with a live subscription.
              if (ch === 'push' && !p.has_push) continue;
              rowsPerson.push(p.id);
              rowsChannel.push(ch);
            }
          }
          // One statement for all the store's people (was one INSERT per person and channel).
          if (rowsPerson.length > 0)
            await c.query(
              `INSERT INTO core.notify_message (notification_id, firm_id, person_id, channel,
                                                marketing, next_at, created_at)
               SELECT $1, $2, t.person_id, t.channel, $3, $4, $4
                 FROM unnest($5::uuid[], $6::text[]) AS t (person_id, channel)
               ON CONFLICT (notification_id, person_id, channel) DO NOTHING`,
              [n.id, n.firm_id, marketing, now, rowsPerson, rowsChannel],
            );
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
    const st = await this.settings();
    const { rows } = await pool.query<DueRow>(
      `SELECT q.id, q.notification_id, q.firm_id, q.person_id, q.channel, q.marketing, q.tries,
              q.delivered, n.order_id, n.order_state, n.body, n.scheme_event, n.broadcast_type,
              n.kind, n.doc_code, n.doc_number, to_char(n.doc_date, 'YYYY-MM-DD') AS doc_date,
              n.brand, n.name, n.created_at AS note_at,
              p.mobile, p.email, (p.id IS NOT NULL) AS person_active, m.role,
              core.wa_stopped(p.mobile) AS stopped,
              ${PREF_COLUMNS}
         FROM core.notify_message q
         JOIN dealer.notification n ON n.id = q.notification_id
         LEFT JOIN auth.person p ON p.id = q.person_id AND p.status = 'active'
         LEFT JOIN auth.membership m ON m.person_id = q.person_id AND m.firm_id = q.firm_id
              AND m.status = 'active'
              AND EXISTS (SELECT 1 FROM core.firm f WHERE f.id = q.firm_id AND f.active)
         LEFT JOIN dealer.notify_pref pr ON pr.firm_id = q.firm_id AND pr.person_id = q.person_id
        WHERE q.state = 'pending' AND q.next_at <= $1
        ORDER BY ${SEND_PRIORITY}, q.next_at, q.id LIMIT $2`,
      [now, SEND_BATCH],
    );
    let sent = 0;
    for (const r of rows) {
      // Push review 09-12 (finding 7): one row whose handling throws must not block the queue
      // (it would be first again 30 seconds later, forever). It ends failed with a reason.
      try {
        if (await this.one(r, now, st)) sent++;
      } catch (err) {
        await this.rowFailed(r, now, err);
      }
    }
    return sent;
  }

  /** A row whose handling threw: failed `row_error`, a readable cause logged, one alert. */
  private async rowFailed(r: DueRow, now: Date, err: unknown): Promise<void> {
    this.deps.log.warn(
      {
        job: 'notify_messages',
        messageId: r.id,
        channel: r.channel,
        kind: r.kind,
        ...failureCause(err),
      },
      'message row failed, moved to failed',
    );
    try {
      await this.finish(r.id, 'failed', 'row_error');
      await this.alert(now, 'notify_send_failed', 2, {
        message_id: r.id,
        channel: r.channel,
        reason: 'row_error',
      });
    } catch (e) {
      this.deps.log.warn(
        { job: 'notify_messages', messageId: r.id, ...failureCause(e) },
        'could not mark the message row failed',
      );
    }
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

  private async one(r: DueRow, now: Date, st: Settings | null = null): Promise<boolean> {
    const expiry = r.note_at.getTime() + MESSAGE_EXPIRY_HOURS * 3600_000;
    if (now.getTime() >= expiry) {
      await this.finish(r.id, 'expired', 'expired');
      return false;
    }
    if (r.channel === 'push') return this.onePush(r, now, expiry, st);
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
    const prefs = await this.allowed(r, null);
    if (prefs === null) return false;
    const kind = MESSAGE_KINDS.find((k) => k === r.kind);
    if (kind === undefined) {
      // never reached: kinds() keeps order notices to push (Ruling 316), and an issue or a
      // letter has no group (allowed() ends it)
      await this.finish(r.id, 'skipped', 'no_access');
      return false;
    }
    // Ruling 193: STOP to the notification number stops every notification message to it.
    if (r.channel === 'whatsapp' && r.stopped) {
      await this.finish(r.id, 'skipped', 'stopped');
      return false;
    }
    if (!(await this.timely(r, prefs, now))) return false;
    const fields = fieldsOf(r);
    // Rulings 191, 204: system values only, on both channels. Anything else is never sent.
    const params = messageParams(fields);
    if (messageParamsProblem(r.kind, params) !== null) {
      await this.refuseWords(r, now);
      return false;
    }
    try {
      if ('sender' in send) await send.sender.send(send.to, kind, params);
      else {
        const m = emailCopy(fields);
        await send.mailer.send([send.to], m.subject, m.text);
      }
    } catch (err) {
      await this.retry(r, now, reasonOf(err));
      return false;
    }
    await this.markSent(r, now);
    return true;
  }

  /**
   * The role, the group and the settings (the person's, and GroNext's for a push), checked again
   * at send; null when it ended here.
   */
  private async allowed(r: DueRow, st: Settings | null): Promise<Prefs | null> {
    if (!r.person_active || r.role === null || !this.kinds(r.role, r.channel).includes(r.kind)) {
      await this.finish(r.id, 'skipped', 'no_access');
      return null;
    }
    let prefs = prefsOf(r);
    const category = groupOf(r.kind);
    if (category === null && !(r.channel === 'push' && pushesWithoutGroup(r.kind))) {
      await this.finish(r.id, 'skipped', 'no_access');
      return null;
    }
    if (r.channel === 'push' && st !== null) {
      const t = typeSetting(st, r);
      if (!t.push) {
        await this.finish(r.id, 'skipped', 'type_off');
        return null;
      }
      prefs = { ...prefs, amounts: prefs.amounts && t.show_amounts, globalQuiet: st.quiet };
    }
    // Ruling 544: push quiet hours are fixed at 21:00-09:00 IST for everyone (no screen sets them).
    if (r.channel === 'push') prefs = { ...prefs, quiet: DEFAULT_QUIET };
    if (!groupOn(prefs, category, r.channel)) {
      await this.finish(r.id, 'skipped', 'opted_out');
      return null;
    }
    return prefs;
  }

  /** Quiet hours hold it; the marketing cap (per channel) ends it. False when not sent now. */
  private async timely(r: DueRow, prefs: Prefs, now: Date): Promise<boolean> {
    // The person's quiet hours, then GroNext's (push): each holds the message to its end.
    for (const q of [prefs.quiet, prefs.globalQuiet ?? null]) {
      if (q === null || !inQuietHours(q, now)) continue;
      await this.deps.pool.query('UPDATE core.notify_message SET next_at = $2 WHERE id = $1', [
        r.id,
        quietEndsAt(q, now),
      ]);
      return false;
    }
    if (r.marketing) {
      const c = await this.deps.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM core.notify_message m
          WHERE m.person_id = $1 AND m.channel = $2 AND m.marketing AND m.id <> $4
            AND ${REACHED_SINCE('7 days')}`,
        [r.person_id, r.channel, now, r.id],
      );
      if ((c.rows[0]?.n ?? 0) >= MARKETING_WEEKLY_CAP) {
        await this.finish(r.id, 'skipped', 'weekly_cap');
        return false;
      }
    }
    return true;
  }

  private async refuseWords(r: DueRow, now: Date): Promise<void> {
    await this.finish(r.id, 'failed', 'bad_params');
    await this.alert(now, 'notify_params_refused', 2, {
      notification_id: r.notification_id,
      kind: r.kind,
    });
  }

  /** Backoff (Ruling 192), never sooner than a Retry-After (Ruling 330); the fifth try ends it. */
  private async retry(r: DueRow, now: Date, reason: string, afterSeconds = 0): Promise<void> {
    const tries = r.tries + 1;
    const done = tries >= MESSAGE_MAX_TRIES;
    const waitMs = Math.max((BACKOFF_MIN[tries - 1] ?? 60) * 60_000, afterSeconds * 1000);
    await this.deps.pool.query(
      `UPDATE core.notify_message
          SET tries = $2, state = CASE WHEN $3 THEN 'failed' ELSE state END,
              reason = $4, next_at = $5
        WHERE id = $1 AND state = 'pending'`,
      [r.id, tries, done, 'send_failed', new Date(now.getTime() + waitMs)],
    );
    this.deps.log.warn(
      { job: 'notify_messages', messageId: r.id, channel: r.channel, tries, reason },
      'message alert failed',
    );
    if (done)
      await this.alert(now, 'notify_send_failed', 2, {
        message_id: r.id,
        channel: r.channel,
        reason: alertReason(reason),
      });
  }

  private async markSent(r: DueRow, now: Date): Promise<void> {
    await this.deps.pool.query(
      `UPDATE core.notify_message SET state = 'sent', sent_at = $2, reason = NULL
        WHERE id = $1 AND state = 'pending'`,
      [r.id, now],
    );
    this.deps.log.info(
      { job: 'notify_messages', messageId: r.id, kind: r.kind, channel: r.channel },
      'message alert sent',
    );
  }

  /**
   * Plan 15 (Rulings 318, 321, 330): one push to each of the person's live devices that has not
   * had it yet. `delivered` is written after each OK, so a retry sends only to the devices that
   * failed; a dead token deletes its subscription. Logs carry subscription ids, never a token.
   */
  private async onePush(
    r: DueRow,
    now: Date,
    expiry: number,
    st: Settings | null,
  ): Promise<boolean> {
    const platforms = this.platforms();
    if (platforms.length === 0) {
      await this.finish(r.id, 'skipped', 'channel_off');
      return false;
    }
    const prefs = await this.allowed(r, st);
    if (prefs === null) return false;
    if (!(await this.timely(r, prefs, now))) return false;
    const day = await this.deps.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.notify_message m
        WHERE m.person_id = $1 AND m.channel = 'push' AND m.id <> $3
          AND ${REACHED_SINCE('24 hours', '$2')}`,
      [r.person_id, now, r.id],
    );
    if ((day.rows[0]?.n ?? 0) >= PUSH_DAILY_CAP) {
      await this.finish(r.id, 'skipped', 'daily_cap');
      return false;
    }
    const fields = fieldsOf(r);
    // Ruling 457: the amount only when the person turned it on and the role may see that figure;
    // none found (or not positive) sends the plain words, never a failure.
    if (prefs.amounts && r.role !== null && canSeePushAmount(r.role, r.kind)) {
      const amount = await this.amountOf(r).catch(() => null);
      if (amount !== null) fields.amount = amount;
    }
    if (pushTextProblem(fields) !== null) {
      await this.refuseWords(r, now);
      return false;
    }
    const words = pushText(fields);
    const { rows: subs } = await this.deps.pool.query<{
      id: string;
      platform: PushPlatform;
      device_token: string | null;
      endpoint: string | null;
      p256dh: string | null;
      auth_key: string | null;
    }>(
      `SELECT s.id, s.platform, s.device_token, s.endpoint, s.p256dh, s.auth_key
         FROM auth.push_subscription s
         JOIN auth.trusted_device d ON d.id = s.device_id
        WHERE s.person_id = $1 AND s.platform = ANY($2)
          AND d.last_used_at > $3::timestamptz - make_interval(days => $4)
        ORDER BY s.created_at, s.id`,
      [r.person_id, platforms, now, PUSH_DEVICE_IDLE_DAYS],
    );
    const delivered = r.delivered ?? {};
    const targets: PushTarget[] = subs
      .filter((s) => !(s.id in delivered))
      .map((s) => ({
        subscriptionId: s.id,
        platform: s.platform,
        ...(s.device_token !== null && { token: s.device_token }),
        ...(s.endpoint !== null && { endpoint: s.endpoint }),
        ...(s.p256dh !== null && { p256dh: s.p256dh }),
        ...(s.auth_key !== null && { auth: s.auth_key }),
      }));
    const hadAny = Object.keys(delivered).length > 0;
    if (targets.length === 0) {
      if (hadAny) {
        await this.markSent(r, now);
        return true;
      }
      await this.finish(r.id, 'skipped', 'no_device');
      return false;
    }
    const note = {
      title: words.title,
      body: words.body,
      data: { n: r.notification_id, firm: r.firm_id },
      ttlSeconds: Math.max(1, Math.floor((expiry - now.getTime()) / 1000)),
      marketing: r.marketing,
      // Ruling 459: the group names the Android channel; a broadcast uses an existing one.
      channel: groupOf(r.kind) ?? GROUPLESS_PUSH_CHANNEL,
      // Ruling 458: the same count the bell shows; a failed read sends no badge.
      ...(await this.badgeOf(r, now)),
    };
    let okNow = 0;
    let failed = null as { reason: string; after: number } | null;
    for (const channel of ['app', 'web'] as const) {
      const sender = this.deps.push?.[channel];
      const group = targets.filter((t) => (t.platform === 'web') === (channel === 'web'));
      if (sender === undefined || group.length === 0) continue;
      let outcomes: PushOutcome[];
      try {
        outcomes = await sender.send(group, note);
      } catch {
        outcomes = group.map(() => ({ status: 'failed', reason: 'sender_error' }));
      }
      for (const [i, t] of group.entries()) {
        const o: PushOutcome = outcomes[i] ?? { status: 'failed', reason: 'sender_error' };
        if (o.status === 'ok') {
          okNow++;
          await this.deps.pool.query(
            `UPDATE core.notify_message SET delivered = delivered || $2::jsonb WHERE id = $1`,
            [r.id, JSON.stringify({ [t.subscriptionId]: now.toISOString() })],
          );
        } else if (o.status === 'gone') {
          await this.deps.pool.query('DELETE FROM auth.push_subscription WHERE id = $1', [
            t.subscriptionId,
          ]);
          this.deps.log.info(
            { job: 'notify_messages', subscriptionId: t.subscriptionId, reason: 'gone' },
            'push subscription removed',
          );
        } else {
          if (failed === null || (o.retryAfterSeconds ?? 0) > failed.after)
            failed = {
              reason: failed?.reason ?? o.reason,
              after: o.retryAfterSeconds ?? failed?.after ?? 0,
            };
          if (o.refused === true)
            await this.alert(now, 'push_sender_refused', 2, { channel, reason: o.reason });
          this.deps.log.warn(
            {
              job: 'notify_messages',
              messageId: r.id,
              subscriptionId: t.subscriptionId,
              reason: o.reason,
            },
            'push failed',
          );
        }
      }
    }
    if (failed !== null) {
      await this.retry(r, now, failed.reason, failed.after);
      return false;
    }
    if (okNow > 0 || hadAny) {
      await this.markSent(r, now);
      return true;
    }
    await this.finish(r.id, 'skipped', 'no_device');
    return false;
  }

  /**
   * Ruling 457: the amount of the document or receipt, as a positive decimal string, read when the
   * push is sent (the worker reads dealer.* directly, as derive.ts does). Null when none.
   */
  private async amountOf(r: DueRow): Promise<string | null> {
    const q =
      r.kind === 'receipt'
        ? await this.deps.pool.query<{ amount: string | null }>(
            `SELECT sum(l.credit)::text AS amount FROM dealer.ledger_line l
              WHERE l.firm_id = $1 AND l.code = 'RCT' AND l.number = $2 AND NOT l.cancelled`,
            [r.firm_id, r.doc_number],
          )
        : await this.deps.pool.query<{ amount: string | null }>(
            `SELECT d.total::text AS amount FROM dealer.document d
              JOIN dealer.notification n ON n.doc_id = d.id
              WHERE n.id = $1 AND d.firm_id = $2`,
            [r.notification_id, r.firm_id],
          );
    const a = q.rows[0]?.amount ?? null;
    return a !== null && /^\d{1,12}\.\d{2}$/.test(a) && Number(a) > 0 ? a : null;
  }

  /** Ruling 458: `{ badge }` for the push, or nothing when the count could not be read. */
  private async badgeOf(r: DueRow, now: Date): Promise<{ badge?: number }> {
    if (r.role === null) return {};
    try {
      return {
        badge: await unreadCount(this.deps.pool, {
          firmId: r.firm_id,
          personId: r.person_id,
          role: r.role,
          deliveries: this.deps.deliveries,
          now,
        }),
      };
    } catch {
      return {};
    }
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
