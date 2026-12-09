import { z } from 'zod';
import { withAsOf } from './asof.js';
import { BRAND } from './brand.js';
import { formatDmy } from './money.js';
import { type Permission, type Role, can } from './roles.js';
import type { BroadcastType } from './notify-settings.js';
import { SCHEME_NOTICE_TITLE, type SchemeNoticeEvent } from './schemes.js';

/**
 * Notifications (plan 10, rulings 183-196; wire rules in docs/notifications-contract.md).
 *
 * Events are derived by the sync worker from rows the existing syncs already write (no new SAP
 * read). Every notification stores structured fields only; the words are made here, so the
 * in-app list, the e-mail copy and the WhatsApp template parameters agree and never carry an
 * amount, a price, a link, a serial or stock.
 */

export const NotificationKind = z.enum([
  'invoice',
  'credit_note',
  'receipt',
  'offer',
  'launch',
  'dispatched',
  'delivered',
  // Plan 13 (Ruling 259): an order request's state, in the in-app list only.
  'order',
  // Ruling 405: GroNext replied to, or closed, a partner's request for help on an order.
  'issue',
  // Ruling 401: a new letter (GroNext or a brand), in the in-app list only.
  'letter',
  // Schemes: a new scheme, a reward reached or confirmed, a scheme ending soon (push + in-app).
  // Served only to a client that reads it (clientReadsNewNotifications).
  'scheme',
  // GroNext's "Send notification" from Sales Connect (also announcements and letters pushed on
  // request). The API serves it as `letter` to an installed 1.0.1 app (wireKindOf), because that
  // app parses the kind strictly (docs/notify-settings-contract.md, "Old apps").
  'broadcast',
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * The kinds an API answer may carry: exactly what installed 1.0.1 apps parse (a new value makes
 * them reject the whole list). A stored kind that is not here is served as one of these.
 */
export const WireNotificationKind = z.enum([
  'invoice',
  'credit_note',
  'receipt',
  'offer',
  'launch',
  'dispatched',
  'delivered',
  'order',
  'issue',
  'letter',
]);
export type WireNotificationKind = z.infer<typeof WireNotificationKind>;

/** A broadcast is shown as a GroNext letter notice (the envelope), the closest kind 1.0.1 knows. */
export const BROADCAST_WIRE_KIND: WireNotificationKind = 'letter';

/**
 * The kind an API answer carries for a stored kind. An installed 1.0.1 app gets a broadcast as
 * `letter`; a client that reads the new kinds (the web, an app from 1.0.2) gets it as it is.
 */
export const wireKindOf = (k: NotificationKind, modern = false): NotificationKind =>
  k === 'broadcast' && !modern ? BROADCAST_WIRE_KIND : k;

/**
 * Kinds that only ever show in the in-app list (no template, no e-mail copy): no message alert
 * (Ruling 259). An order notice also pushes (Ruling 316); an issue or a letter does not.
 */
export const IN_APP_ONLY_KINDS: readonly NotificationKind[] = [
  'order',
  'issue',
  'letter',
  'scheme',
  'broadcast',
];
/** Kinds that push but never make a message alert (Rulings 259, 316). */
export const PUSH_ONLY_KINDS: readonly NotificationKind[] = ['order', 'scheme', 'broadcast'];
/** The kinds a message alert can be sent for (each needs a template). */
export type MessageKind = Exclude<
  NotificationKind,
  'order' | 'issue' | 'letter' | 'scheme' | 'broadcast'
>;
export const MESSAGE_KINDS = NotificationKind.options.filter(
  (k): k is MessageKind => !IN_APP_ONLY_KINDS.includes(k),
);

/** The groups a person turns alerts on or off for, every channel alike (Rulings 192, 316). */
export const NotifyCategory = z.enum([
  'documents',
  'payments',
  'offers',
  'launches',
  'deliveries',
  'orders',
  'schemes',
]);
export type NotifyCategory = z.infer<typeof NotifyCategory>;
/** Groups whose kinds only push (Ruling 316): listed only while push is offered. */
export const PUSH_ONLY_CATEGORIES: readonly NotifyCategory[] = ['orders', 'schemes'];

/** The alert group of each kind; null = in-app only, no alert on any channel. */
export const CATEGORY_OF: Readonly<Record<NotificationKind, NotifyCategory | null>> = {
  invoice: 'documents',
  credit_note: 'documents',
  receipt: 'payments',
  offer: 'offers',
  launch: 'launches',
  dispatched: 'deliveries',
  delivered: 'deliveries',
  order: 'orders',
  issue: null,
  letter: null,
  scheme: 'schemes',
  // A broadcast is in no alert group a person switches (1.0.1's Alerts list stays as it is):
  // GroNext's settings feed (its `broadcast` / `announcement` / `letter` rows) decides its push.
  broadcast: null,
};

/**
 * Kinds with no alert group that still push (GroNext's settings decide), and the existing
 * Android channel (Ruling 459, created by every installed app) their push goes to.
 */
export const GROUPLESS_PUSH_KINDS: readonly NotificationKind[] = ['broadcast'];
export const GROUPLESS_PUSH_CHANNEL: NotifyCategory = 'orders';

export const NOTIFY_CATEGORY_LABELS: Readonly<Record<NotifyCategory, string>> = {
  documents: 'Invoices and credit notes',
  payments: 'Payments received',
  offers: 'Customer offers',
  launches: 'New launches',
  deliveries: 'Deliveries',
  orders: 'Order updates',
  schemes: 'Schemes',
};

/** Marketing groups: messages only after the person turns them on, at most 2 a week (192). */
export const MARKETING_CATEGORIES: readonly NotifyCategory[] = ['offers', 'launches'];
/**
 * Groups on until the person turns them off (192, 316). `schemes` is on for everyone: nobody had
 * a chance to choose it, and migration 085 turns it on for people who already saved settings.
 */
export const DEFAULT_ON: readonly NotifyCategory[] = [
  'documents',
  'payments',
  'deliveries',
  'orders',
  'schemes',
];

/** Ruling 188: the permission each kind needs, for the list, the count and the messages. */
export const NOTIFICATION_PERMISSION: Readonly<Record<NotificationKind, Permission>> = {
  invoice: 'documents.list',
  credit_note: 'documents.list',
  // Ruling 399: the old ledger audience (Owner, Accounts); the notice opens Outstanding.
  receipt: 'receipts.view',
  offer: 'catalogue.view',
  launch: 'catalogue.view',
  dispatched: 'deliveries.view',
  delivered: 'deliveries.view',
  order: 'orders.view',
  issue: 'orders.view',
  letter: 'letters.view',
  // Schemes carry amounts (support, earned credit): the price roles, as the letters.
  scheme: 'catalogue.price',
  // A broadcast carries no price (its text is checked for that): every role that browses.
  broadcast: 'catalogue.view',
};

/**
 * Ruling 188: no kind carries a price or an amount. A kind that ever does must need
 * `catalogue.price` (Owner and Purchaser only); a test holds the two maps together.
 */
export const NOTIFICATION_PRICE_BEARING: Readonly<Record<NotificationKind, boolean>> = {
  invoice: false,
  credit_note: false,
  receipt: false,
  offer: false,
  launch: false,
  dispatched: false,
  delivered: false,
  // An order notice names the order and its state only, never an amount.
  order: false,
  // A help notice names the order and that GroNext replied or closed it, never the words.
  issue: false,
  // A letter notice names the brand and, when it holds no figure, the letter's title.
  letter: false,
  // The notice carries the partner title only, never an amount of its own.
  scheme: false,
  broadcast: false,
};

const DELIVERY_KINDS: readonly NotificationKind[] = ['dispatched', 'delivered'];

export interface NotifyFeatures {
  deliveries: boolean;
  /** Plan 13 (Ruling 260): order notices only while ordering is on. */
  ordering?: boolean;
}

/**
 * The kinds a role may see; delivery kinds only while deliveries are on (Ruling 92), order
 * notices only while ordering is on (Ruling 260).
 */
export function kindsFor(role: Role, features: NotifyFeatures): NotificationKind[] {
  return NotificationKind.options.filter(
    (k) =>
      can(role, NOTIFICATION_PERMISSION[k]) &&
      (features.deliveries || !DELIVERY_KINDS.includes(k)) &&
      (features.ordering === true || (k !== 'order' && k !== 'issue')),
  );
}

/** Which alert channels are offered: message alerts (190) and push (314). */
export interface AlertChannels {
  messages: boolean;
  push: boolean;
}

/**
 * The alert groups a role can have, in the fixed order; a push-only group only while push is
 * offered (Ruling 316). Default: message alerts only.
 */
export function categoriesFor(
  role: Role,
  features: NotifyFeatures,
  channels: AlertChannels = { messages: true, push: false },
): NotifyCategory[] {
  const kinds = kindsFor(role, features);
  return NotifyCategory.options.filter(
    (c) =>
      kinds.some((k) => CATEGORY_OF[k] === c) &&
      (channels.push || !PUSH_ONLY_CATEGORIES.includes(c)),
  );
}

// ---------------------------------------------------------------- words

/** The structured fields of one notification (as stored by the worker). */
export interface NotificationFields {
  kind: NotificationKind;
  /** IN, CN, GR or RCT for document, receipt and delivery kinds. */
  docCode?: string | null;
  docNumber?: string | null;
  /** ISO date: the document date, the state date, an offer's valid-to, a launch's first sight. */
  docDate?: string | null;
  brand?: string | null;
  /** An offer's approved title or an item's name (both already plain-text checked). */
  name?: string | null;
  /** Plan 13: the order's reference ("MG-1A2B3C4D") and its new state. */
  orderRef?: string | null;
  orderState?: OrderNoticeState | null;
  /**
   * Ruling 457: a decimal string ("123456.00"), push only, for invoice, credit_note and receipt.
   * `notificationText` and `messageParams` never read it: the in-app list, the e-mail copy and
   * WhatsApp stay amount-free (Ruling 318).
   */
  amount?: string | null;
  /** Ruling 405: what happened to a request for help on the order. */
  issueEvent?: IssueNoticeEvent | null;
  /** Schemes: which event; `name` is the scheme's partner title. */
  schemeEvent?: SchemeNoticeEvent | null;
  /** A broadcast: `name` is GroNext's title, `body` its text; the type picks the settings row. */
  body?: string | null;
  broadcastType?: BroadcastType | null;
}

/** Ruling 405: a reply marked for the partner arrived, or the issue was closed. */
export type IssueNoticeEvent = 'reply' | 'closed';

/** The order states that make a notice (Ruling 259). */
export type OrderNoticeState =
  | 'received'
  | 'part_approved'
  | 'approved'
  | 'confirmed'
  | 'on_hold'
  | 'part_billed'
  | 'billed'
  | 'cancelled'
  | 'declined'
  // Ruling 402: a self-pickup order is ready at the branch.
  | 'ready_for_pickup';
export const ORDER_NOTICE_STATES: readonly OrderNoticeState[] = [
  'received',
  'part_approved',
  'approved',
  'confirmed',
  'on_hold',
  'part_billed',
  'billed',
  'cancelled',
  'declined',
  'ready_for_pickup',
];

const ORDER_NOTICE: Readonly<Record<OrderNoticeState, { title: string; body: string }>> = {
  received: { title: 'received by GroNext', body: 'GroNext team will confirm it.' },
  part_approved: {
    title: 'is being approved', // H4 (UX review 09-12-2026)
    body: "Some approvals are done. We'll update you soon.",
  },
  approved: { title: 'approved', body: 'GroNext approved your order request.' },
  confirmed: { title: 'confirmed', body: 'Your order is confirmed. Billing comes next.' },
  on_hold: { title: 'on hold', body: 'GroNext team will call you about it.' },
  part_billed: { title: 'billed in part', body: 'Part of it is billed. See it in Orders.' },
  billed: { title: 'billed', body: 'See it in Orders and Documents.' },
  cancelled: { title: 'cancelled', body: 'See it in Orders.' },
  declined: { title: 'declined by GroNext', body: 'GroNext team will call you.' },
  ready_for_pickup: {
    title: 'ready for pickup',
    body: 'Collect it at the branch on the day you chose.',
  },
};

const ref = (f: NotificationFields) => `${f.docCode ?? ''} ${f.docNumber ?? ''}`.trim();
const dmy = (iso: string | null | undefined) => (iso ? formatDmy(iso) : '');

/**
 * Ruling 204: an offer's title is the brand's own words and may quote a figure ("Up to ₹5,000
 * cashback", "10% back"). A notice never carries an amount, so the title is shown only when it
 * holds no digit, no currency word and no per cent; otherwise the notice gives the brand and the
 * date, and the offer page (which the notice opens) shows the rest.
 */
const FIGURE = /\d|₹|%|\b(rs|inr|rupees?|per ?cent|lakhs?|crores?)\b/i;
export const amountFree = (s: string): boolean => !FIGURE.test(s);

/** Ruling 185: one title and one body per kind, from the structured fields only. */
export function notificationText(f: NotificationFields): { title: string; body: string } {
  switch (f.kind) {
    case 'invoice':
      return {
        title: `Invoice ${ref(f)} raised`,
        body: `Dated ${dmy(f.docDate)}. See it in Documents.`,
      };
    case 'credit_note':
      return {
        title:
          f.docCode === 'GR' ? `Goods return ${ref(f)} recorded` : `Credit note ${ref(f)} issued`,
        body: `Dated ${dmy(f.docDate)}. See it in Documents.`,
      };
    case 'receipt':
      return {
        title: `Payment received: ${ref(f)}`,
        body: `Dated ${dmy(f.docDate)}. Thank you.`,
      };
    case 'dispatched':
      return { title: `Invoice ${ref(f)} dispatched`, body: `Dispatched on ${dmy(f.docDate)}.` };
    case 'delivered':
      return { title: `Invoice ${ref(f)} delivered`, body: `Delivered on ${dmy(f.docDate)}.` };
    case 'offer': {
      const name = (f.name ?? '').trim();
      const valid = `Valid to ${dmy(f.docDate)}`;
      return {
        title: `New customer offer from ${f.brand ?? ''}`,
        body: name !== '' && amountFree(name) ? `${name} · ${valid}` : valid,
      };
    }
    case 'launch':
      return { title: `New launch from ${f.brand ?? ''}`, body: f.name ?? '' };
    case 'letter': {
      const name = (f.name ?? '').trim();
      return {
        title: `New letter from ${f.brand ?? 'GroNext'}`,
        body: name !== '' && amountFree(name) ? name : 'Open it in Letters.',
      };
    }
    case 'order': {
      const w = ORDER_NOTICE[f.orderState ?? 'received'];
      return { title: `Order ${f.orderRef ?? ''} ${w.title}`, body: w.body };
    }
    case 'broadcast':
      return { title: (f.name ?? '').trim(), body: (f.body ?? '').trim() };
    case 'scheme':
      return {
        title: SCHEME_NOTICE_TITLE[f.schemeEvent ?? 'new'],
        body: (f.name ?? '').trim(),
      };
    case 'issue':
      return f.issueEvent === 'closed'
        ? {
            title: `Your request for help on order ${f.orderRef ?? ''} is closed`,
            body: 'See it in Orders.',
          }
        : {
            title: `GroNext replied about order ${f.orderRef ?? ''}`,
            body: 'Open the order to read the reply.',
          };
  }
}

/**
 * Ruling 194: the e-mail copy is the in-app words, plain text, with no link. Ruling 204: like the
 * WhatsApp message it leaves the app, so it carries system values only: an offer or a launch
 * names the brand (and the offer's last day), never the offer title or the item name. The worker
 * sends it only when `messageParamsProblem` passes, as for WhatsApp.
 */
export function emailCopy(f: NotificationFields): { subject: string; text: string } {
  const t = notificationText(DOC_REF[f.kind] === null ? { ...f, name: null } : f);
  const lines = [`${t.title}.`, t.body, `Open the ${BRAND.name} app to see it.`];
  return {
    subject: `${BRAND.name}: ${t.title}`,
    text: lines.filter((l) => l !== '').join('\n'),
  };
}

// ---------------------------------------------------------------- message parameters

const DOC_REF: Readonly<Record<NotificationKind, RegExp | null>> = {
  invoice: /^IN [A-Za-z0-9/-]{1,20}$/,
  credit_note: /^(CN|GR) [A-Za-z0-9/-]{1,20}$/,
  receipt: /^RCT [A-Za-z0-9/-]{1,20}$/,
  dispatched: /^IN [A-Za-z0-9/-]{1,20}$/,
  delivered: /^IN [A-Za-z0-9/-]{1,20}$/,
  offer: null,
  launch: null,
  order: null,
  issue: null,
  letter: null,
  scheme: null,
  broadcast: null,
};
const DMY = /^(0[1-9]|[12]\d|3[01])-(0[1-9]|1[0-2])-20\d\d$/;
/** A brand name: letters first, then letters, spaces and `& . ' -`, at most 2 digits in all. */
const BRAND_NAME = /^[A-Za-z][A-Za-z0-9 &.'-]{0,39}$/;

/**
 * Ruling 191 (B7): the template parameters, system values only. A document kind sends its code
 * and number and a date; an offer or launch sends the brand and a date. Never an amount.
 */
export function messageParams(f: NotificationFields): string[] {
  const date = dmy(f.docDate);
  return DOC_REF[f.kind] === null ? [f.brand ?? '', date] : [ref(f), date];
}

/** Null when the parameters are exactly the system values the kind allows. */
export function messageParamsProblem(
  kind: NotificationKind,
  params: readonly string[],
): string | null {
  if (params.length !== 2) return 'count';
  const [first = '', date = ''] = params;
  if (!DMY.test(date)) return 'date';
  const docRef = DOC_REF[kind];
  if (docRef !== null) return docRef.test(first) ? null : 'reference';
  if (!BRAND_NAME.test(first) || (first.match(/\d/g) ?? []).length > 2) return 'brand';
  if (/www|http|\.(com|in|net|org)\b/i.test(first)) return 'brand';
  return null;
}

// ---------------------------------------------------------------- quiet hours (IST)

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const QuietHours = z
  .strictObject({ from: z.string().regex(HHMM), to: z.string().regex(HHMM) })
  .refine((q) => q.from !== q.to, 'quiet hours need two different times');
export type QuietHours = z.infer<typeof QuietHours>;

export const DEFAULT_QUIET: QuietHours = { from: '21:00', to: '09:00' };

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const istMinute = (d: Date) => Math.floor(((d.getTime() + IST_MS) % DAY_MS) / 60_000);

/** True while `now` is inside the quiet hours (which may run past midnight). */
export function inQuietHours(q: QuietHours | null, now: Date): boolean {
  if (q === null) return false;
  const m = istMinute(now);
  const a = minutesOf(q.from);
  const b = minutesOf(q.to);
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** The next time the quiet hours end, after `now` (IST). */
export function quietEndsAt(q: QuietHours, now: Date): Date {
  const istNow = now.getTime() + IST_MS;
  const dayStart = Math.floor(istNow / DAY_MS) * DAY_MS;
  let end = dayStart + minutesOf(q.to) * 60_000;
  if (end <= istNow) end += DAY_MS;
  return new Date(end - IST_MS);
}

// ---------------------------------------------------------------- constants

/** Ruling 189: the list shows the newest 50 of the last 90 days; the bell counts up to 99. */
export const NOTIFY_LIST_MAX = 50;
export const NOTIFY_LIST_DAYS = 90;
export const NOTIFY_COUNT_CAP = 99;
/** Ruling 186: a new key notifies only when dated within this many IST days. */
export const NOTIFY_RECENT_DAYS = 7;
/** Ruling 187: launch notifications per firm per IST day. */
export const LAUNCH_DAILY_CAP = 10;
/** Ruling 192. */
export const MARKETING_WEEKLY_CAP = 2;
export const MESSAGE_EXPIRY_HOURS = 24;
export const MESSAGE_MAX_TRIES = 5;

// ---------------------------------------------------------------- API shapes

export const NotificationLink = z.discriminatedUnion('page', [
  // `code` (IN, CN or GR) lets an app open that exact document; an older app ignores it.
  z.object({
    page: z.literal('documents'),
    number: z.string().min(1).max(30),
    code: z.enum(['IN', 'CN', 'GR']).optional(),
  }),
  // Ruling 399: a receipt opens Outstanding (there is no ledger page any more).
  z.object({ page: z.literal('outstanding') }),
  z.object({ page: z.literal('offer'), id: z.uuid() }),
  z.object({ page: z.literal('product'), id: z.uuid() }),
  z.object({ page: z.literal('deliveries') }),
  // Plan 13: an order notice opens the order.
  z.object({ page: z.literal('order'), id: z.uuid() }),
  // Ruling 401: a letter notice opens the letter.
  z.object({ page: z.literal('letter'), id: z.uuid() }),
  // Schemes: a scheme notice opens the scheme's detail.
  z.object({ page: z.literal('scheme'), code: z.string().min(1).max(64) }),
  // Broadcasts: Home, or a brand's store (by its slug); product, scheme and letter as above.
  z.object({ page: z.literal('home') }),
  z.object({ page: z.literal('brand'), slug: z.string().min(1).max(100) }),
]);
export type NotificationLink = z.infer<typeof NotificationLink>;

export const Notification = z.object({
  id: z.uuid(),
  // A client that cannot read `scheme` or `broadcast` is never sent one; see wireKindOf.
  kind: NotificationKind,
  title: z.string(),
  body: z.string(),
  at: z.iso.datetime(),
  read: z.boolean(),
  link: NotificationLink,
});
export type Notification = z.infer<typeof Notification>;

export const NotificationsResponse = withAsOf(
  z.object({ items: z.array(Notification), unread: z.number().int().min(0) }),
);
export type NotificationsResponse = z.infer<typeof NotificationsResponse>;

export const NotificationCountResponse = z.object({
  data: z.object({ unread: z.number().int().min(0).max(NOTIFY_COUNT_CAP) }),
});
export type NotificationCountResponse = z.infer<typeof NotificationCountResponse>;

export const NotificationReadRequest = z.union([
  z.strictObject({ ids: z.array(z.uuid()).min(1).max(NOTIFY_LIST_MAX) }),
  z.strictObject({ all: z.literal(true) }),
]);
export type NotificationReadRequest = z.infer<typeof NotificationReadRequest>;

export const NotifyPrefs = z.strictObject({
  on: z
    .array(NotifyCategory)
    .max(NotifyCategory.options.length)
    .refine((a) => new Set(a).size === a.length, 'each group once'),
  quiet: QuietHours.nullable(),
  /** Ruling 457: "Show amounts in notifications" (push only). Absent = leave it as stored. */
  amounts: z.boolean().optional(),
});
export type NotifyPrefs = z.infer<typeof NotifyPrefs>;

export const NotifyPrefsResponse = z.object({
  data: NotifyPrefs.safeExtend({
    /** The groups this person's role can have, in order. */
    categories: z.array(NotifyCategory),
  }),
});
export type NotifyPrefsResponse = z.infer<typeof NotifyPrefsResponse>;

/** The bell's label: "9+" past nine. */
export const bellCount = (n: number): string => (n > 9 ? '9+' : String(n));
