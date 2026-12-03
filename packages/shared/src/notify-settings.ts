import { z } from 'zod';
import { appVersionBelow } from './app-release.js';
import { cleanText, plainTextProblem } from './offers.js';

/**
 * GroNext's notification settings and broadcasts, both made by staff in Sales Connect and pulled
 * by the sync worker (docs/notify-settings-contract.md):
 *  - settings feed `sales_connect.portal.settings_feed?v=1`: which notification types send a push
 *    and show in-app, whether amounts show, quiet hours, the broadcast daily cap;
 *  - broadcasts feed `sales_connect.portal.broadcasts_feed?v=1`: approved, due, not-yet-expired
 *    "Send notification" items (and announcements / letters pushed on request) with the audience
 *    already resolved to card codes.
 * Both are signed as the catalogue feed. Wire names are snake_case, as the schemes feed.
 */

// ---------------------------------------------------------------- settings feed

/**
 * The notification types GroNext's settings list. `scheme_*` are the four scheme events;
 * `announcement`, `letter` and `broadcast` are the three broadcast types.
 */
export const NOTIFY_SETTING_KINDS = [
  'invoice',
  'credit_note',
  'receipt',
  'dispatched',
  'delivered',
  'order',
  'issue',
  'offer',
  'launch',
  'letter',
  'announcement',
  'broadcast',
  'scheme_new',
  'scheme_reward',
  'scheme_reward_confirmed',
  'scheme_ending',
] as const;
export const NotifySettingKind = z.enum(NOTIFY_SETTING_KINDS);
export type NotifySettingKind = z.infer<typeof NotifySettingKind>;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const SettingsFeed = z.strictObject({
  v: z.literal(1),
  generated_at: z.iso.datetime({ offset: true }),
  notification_types: z
    .array(
      z.strictObject({
        kind: NotifySettingKind,
        push: z.boolean(),
        in_app: z.boolean(),
        show_amounts: z.boolean(),
      }),
    )
    .max(64),
  /** One global pair (IST, "HH:MM"); null: no quiet hours. */
  quiet_hours: z
    .strictObject({ start: z.string().regex(HHMM), end: z.string().regex(HHMM) })
    .refine((q) => q.start !== q.end, 'quiet hours need two different times')
    .nullable()
    .default(null),
  /** Broadcasts a partner can get per IST day (SC enforces it too). */
  broadcast_daily_cap: z.number().int().min(1).max(20).default(2),
  /** The contact feed's data may be moved here later; accepted and not used by the notify jobs. */
  contact: z.looseObject({}).nullable().default(null),
});
export type SettingsFeed = z.infer<typeof SettingsFeed>;

export interface NotifyTypeSetting {
  push: boolean;
  in_app: boolean;
  show_amounts: boolean;
}
/** No row, or no entry: everything on, amounts off (owner 04-12-2026). */
export const DEFAULT_TYPE_SETTING: NotifyTypeSetting = {
  push: true,
  in_app: true,
  show_amounts: false,
};

export type BroadcastType = 'broadcast' | 'announcement' | 'letter';

/** The settings kind that governs a notice (by its kind, scheme event or broadcast type). */
export function noticeSettingKey(n: {
  kind: string;
  schemeEvent?: string | null;
  broadcastType?: string | null;
}): NotifySettingKind | null {
  if (n.kind === 'scheme') {
    switch (n.schemeEvent) {
      case 'new':
        return 'scheme_new';
      case 'reward':
        return 'scheme_reward';
      case 'confirmed':
        return 'scheme_reward_confirmed';
      case 'ending':
        return 'scheme_ending';
      default:
        return null;
    }
  }
  if (n.kind === 'broadcast')
    return n.broadcastType === 'announcement'
      ? 'announcement'
      : n.broadcastType === 'letter'
        ? 'letter'
        : 'broadcast';
  const parsed = NotifySettingKind.safeParse(n.kind === 'credit_note' ? 'credit_note' : n.kind);
  return parsed.success ? parsed.data : null;
}

export const hhmmToMinutes = (t: string): number =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

// ---------------------------------------------------------------- broadcasts feed

export const BROADCAST_TITLE_MAX = 60;
export const BROADCAST_TEXT_MAX = 180;
export const BROADCAST_CARDS_MAX = 50_000;
export const BROADCAST_OPENS = ['home', 'product', 'brand', 'scheme', 'letter'] as const;

export const FeedBroadcast = z
  .strictObject({
    /** Sales Connect's id; `ann:` / `let:` prefixes mark an announcement or letter push. */
    id: z.string().regex(/^[A-Za-z0-9:._-]{1,56}$/),
    title: z.string().min(1).max(200),
    text: z.string().min(1).max(400),
    opens: z
      .strictObject({
        kind: z.enum(BROADCAST_OPENS),
        /** Product: the item code; brand: the brand code; scheme and letter: their code. */
        ref: z.string().min(1).max(64).nullable().default(null),
      })
      .nullable(),
    send_at: z.iso.datetime({ offset: true }),
    expires_at: z.iso.datetime({ offset: true }),
    card_codes: z.array(z.string().min(1).max(64)).max(BROADCAST_CARDS_MAX),
  })
  .refine((b) => Date.parse(b.expires_at) > Date.parse(b.send_at), 'expires_at before send_at')
  .refine(
    (b) => b.opens === null || b.opens.kind === 'home' || b.opens.ref !== null,
    'opens needs a ref',
  );
export type FeedBroadcast = z.infer<typeof FeedBroadcast>;

export const BroadcastsFeed = z.strictObject({
  v: z.literal(1),
  generated_at: z.iso.datetime({ offset: true }),
  broadcasts: z.array(FeedBroadcast).max(500),
});
export type BroadcastsFeed = z.infer<typeof BroadcastsFeed>;

export const broadcastTypeOf = (id: string): BroadcastType =>
  id.startsWith('ann:') ? 'announcement' : id.startsWith('let:') ? 'letter' : 'broadcast';

const PRICE = /₹|\b(?:rs\.?|inr)\s*\d|\d\s*\/-/i;
const BANNED = /\b(?:nlc|stock|in stock|credit limit|firm|portal)\b/i;

/**
 * Why a broadcast text may not be sent, or null: too long, markup, e-mail, link, phone number,
 * a price or amount, or the words NLC, stock, credit limit, firm, portal. Cleaned first.
 */
export function broadcastTextProblem(raw: string, max: number): string | null {
  const t = cleanText(raw);
  if (t === '') return 'empty';
  if (t.length > max) return 'long';
  const p = plainTextProblem(t, { brandOfferText: true });
  if (p !== null && p !== 'word') return p;
  if (PRICE.test(t)) return 'price';
  if (BANNED.test(t)) return 'word';
  return null;
}

/**
 * SQL (for `dealer.notification n`) that is true when GroNext's settings do NOT turn this notice's
 * type off for the in-app list. No settings row, or no entry for the type: shown. Shared by the
 * API's list and the worker's unread count so the bell and the list agree.
 */
export const NOTICE_IN_APP_ON_SQL = `NOT EXISTS (
  SELECT 1 FROM catalogue.notify_settings st
   WHERE st.id AND (st.types -> (CASE n.kind
           WHEN 'scheme' THEN CASE n.scheme_event
             WHEN 'new' THEN 'scheme_new' WHEN 'reward' THEN 'scheme_reward'
             WHEN 'confirmed' THEN 'scheme_reward_confirmed' WHEN 'ending' THEN 'scheme_ending' END
           WHEN 'broadcast' THEN coalesce(n.broadcast_type, 'broadcast')
           ELSE n.kind END) ->> 'in_app') = 'false')`;

// ---------------------------------------------------------------- old-app compatibility

/**
 * Installed apps (1.0.1) parse every API answer with strict schemas and reject an unknown value.
 * The notification kinds, alert groups and link pages added for schemes and broadcasts are
 * therefore served only to a client that can read them: the web (no version header) and an app
 * at or above this version (the next OTA). An older app keeps getting exactly what it got.
 */
export const NEW_NOTIFICATIONS_MIN_APP_VERSION = '1.0.2';
export const NEW_NOTIFICATION_KINDS = ['scheme', 'broadcast'] as const;
export const NEW_NOTIFY_CATEGORIES = ['schemes', 'announcements'] as const;

/** True for the web (no header) and for an app version that can read the new kinds. */
export function clientReadsNewNotifications(appVersionHeader: unknown): boolean {
  return (
    appVersionHeader === undefined ||
    !appVersionBelow(appVersionHeader, NEW_NOTIFICATIONS_MIN_APP_VERSION)
  );
}
