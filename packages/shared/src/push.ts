import { z } from 'zod';
import { BRAND } from './brand.js';
import { formatInr } from './money.js';
import { type Permission, type Role, can } from './roles.js';
import { SCHEME_NOTICE_EVENTS } from './schemes.js';
import {
  ORDER_NOTICE_STATES,
  amountFree,
  type NotificationKind,
  type NotifyCategory,
  messageParams,
  messageParamsProblem,
  notificationText,
  type NotificationFields,
} from './notifications.js';

/**
 * Push notifications (plan 15, Rulings 304-327; wire rules in docs/push-contract.md).
 *
 * Push is a third channel of the notification outbox. A push leaves our servers and shows on a
 * locked screen, so its words are system values only (Ruling 318) and its data names the notice
 * and the firm, nothing else.
 */

export const PushPlatform = z.enum(['ios', 'android', 'web']);
export type PushPlatform = z.infer<typeof PushPlatform>;
export type PushChannel = 'app' | 'web';
export const channelOf = (p: PushPlatform): PushChannel => (p === 'web' ? 'web' : 'app');

/** Ruling 328: the FCM registration token of an Android device. */
export const FCM_TOKEN_RE = /^[A-Za-z0-9_:-]{32,1024}$/;
/** Ruling 328: the APNs device token of an iPhone, in lower-case hex. */
export const APNS_TOKEN_RE = /^[0-9a-f]{64,200}$/;
/**
 * Ruling 324: a fake app token starts with this (hex, so it fits both shapes); the API takes it
 * only while the mode is fake and refuses it while live.
 */
export const FAKE_APP_TOKEN_PREFIX = 'fa4ef00d';
/** 65 bytes, base64url. */
export const P256DH_RE = /^[A-Za-z0-9_-]{87}$/;
/** 16 bytes, base64url. */
export const PUSH_AUTH_RE = /^[A-Za-z0-9_-]{22}$/;

/** Ruling 309: the browser push services a web endpoint may name. */
export const WEB_PUSH_HOSTS = {
  exact: ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'],
  suffix: ['.notify.windows.com', '.push.apple.com'],
} as const;
/** Ruling 324: the endpoint host of the fake web provider (never resolvable). */
export const FAKE_WEB_PUSH_HOST = 'fake.push.invalid';
export const WEB_PUSH_ENDPOINT_MAX = 1000;

/**
 * Ruling 309. Null when the endpoint is a known browser push service at https on the default
 * port with no user part; else 'url' | 'scheme' | 'port' | 'user' | 'length' | 'host'.
 */
export function webPushEndpointProblem(raw: string, allowFake: boolean): string | null {
  if (raw.length > WEB_PUSH_ENDPOINT_MAX) return 'length';
  // No URL parser here (React Native's is partial): a strict split that refuses anything a
  // WHATWG parser would read differently (a backslash, white space, control characters).
  // eslint-disable-next-line no-control-regex
  if (/[\s\\\u0000-\u001f\u007f]/.test(raw)) return 'url';
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([/?#].*)?$/.exec(raw);
  if (m === null) return 'url';
  const [, scheme = '', authority = ''] = m;
  if (scheme.toLowerCase() !== 'https') return 'scheme';
  if (authority.includes('@')) return 'user';
  if (authority.startsWith('[')) return 'host'; // an IPv6 address
  if (authority.includes(':')) return 'port';
  const host = authority.toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return 'host';
  if (allowFake && host === FAKE_WEB_PUSH_HOST) return null;
  const exact: readonly string[] = WEB_PUSH_HOSTS.exact;
  if (exact.includes(host)) return null;
  for (const s of WEB_PUSH_HOSTS.suffix)
    if (host.endsWith(s) && host.length > s.length) return null;
  return 'host';
}

export const PushSubscriptionBody = z.discriminatedUnion('platform', [
  z.strictObject({ platform: z.literal('ios'), token: z.string().regex(APNS_TOKEN_RE) }),
  z.strictObject({ platform: z.literal('android'), token: z.string().regex(FCM_TOKEN_RE) }),
  z.strictObject({
    platform: z.literal('web'),
    endpoint: z.string().min(12).max(WEB_PUSH_ENDPOINT_MAX),
    keys: z.strictObject({
      p256dh: z.string().regex(P256DH_RE),
      auth: z.string().regex(PUSH_AUTH_RE),
    }),
  }),
]);
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBody>;

/** Ruling 313: what the device holds now, or that it holds none. */
export const PushSyncBody = z.union([
  PushSubscriptionBody,
  z.strictObject({ none: z.literal(true) }),
]);
export type PushSyncBody = z.infer<typeof PushSyncBody>;

export const PushStateResponse = z.object({
  data: z.object({
    on: z.boolean(),
    mode: z.enum(['live', 'fake']),
    vapidPublicKey: z.string().regex(P256DH_RE).nullable(),
  }),
});
export type PushStateResponse = z.infer<typeof PushStateResponse>;

/** Ruling 318: the data of every push, and nothing else. */
export const PushData = z.strictObject({ n: z.uuid(), firm: z.uuid() });
export type PushData = z.infer<typeof PushData>;

/** Ruling 321. */
export const PUSH_DAILY_CAP = 20;
/** Ruling 318. */
export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 120;
/** Push review 09-12 (finding 4): a scheme push whose title quotes a figure shows this. */
export const SCHEME_PUSH_GENERIC_BODY = 'A scheme update for your store.';
/** Ruling 312. */
export const PUSH_DEVICE_IDLE_DAYS = 90;
/** Ruling 314. */
export const PUSH_HEARTBEAT_STALE_MINUTES = 5;

/**
 * Ruling 318: the words of a push. The in-app words for documents, payments, deliveries and
 * orders; for an offer the brand and its last day only; for a launch the brand only. Never an
 * offer's title or an item's name (as the e-mail copy, Ruling 204).
 */
export function pushText(f: NotificationFields): { title: string; body: string } {
  switch (f.kind) {
    case 'broadcast': {
      // A push body is at most PUSH_BODY_MAX; the in-app text (up to 180) is cut with an ellipsis.
      const t = notificationText(f);
      return {
        title: t.title,
        body: t.body.length > PUSH_BODY_MAX ? `${t.body.slice(0, PUSH_BODY_MAX - 1)}…` : t.body,
      };
    }
    case 'offer':
      return notificationText({ ...f, name: null });
    case 'launch':
      return { title: `New launch from ${f.brand ?? ''}`, body: `Open ${BRAND.name} to see it.` };
    case 'scheme': {
      // Push review 09-12 (finding 4): a scheme's partner title is GroNext's own words and may
      // quote a figure ("Buy 10, get Rs 5,000 credit"). A push shows on a locked screen, so the
      // title goes there only when it holds no figure, as for a letter (amountFree); otherwise a
      // fixed text, and the scheme page (which the push opens) shows the rest.
      const t = notificationText(f);
      return { title: t.title, body: amountFree(t.body) ? t.body : SCHEME_PUSH_GENERIC_BODY };
    }
    default: {
      const t = notificationText(f);
      // Ruling 457: the amount first, only when the worker found one for a person who may see it.
      return f.amount != null && PUSH_AMOUNT_PERMISSION[f.kind] !== undefined
        ? { title: t.title, body: `${formatInr(f.amount)} · ${t.body}` }
        : t;
    }
  }
}

/**
 * Ruling 457 (amends 318 for push only): the kinds whose push may carry the amount, and the
 * permission the role needs to see that figure in the app (documents: the PDF; a receipt: the
 * credit page).
 */
export const PUSH_AMOUNT_PERMISSION: Readonly<Partial<Record<NotificationKind, Permission>>> = {
  invoice: 'documents.pdf',
  credit_note: 'documents.pdf',
  receipt: 'credit.view',
};
/** Ruling 457: true when this role may have the amount in a push of this kind. */
export const canSeePushAmount = (role: Role, kind: NotificationKind): boolean => {
  const p = PUSH_AMOUNT_PERMISSION[kind];
  return p !== undefined && can(role, p);
};
/** Ruling 457: true when this role has at least one kind with an amount (shows the switch). */
export const hasPushAmountKind = (role: Role): boolean =>
  (Object.keys(PUSH_AMOUNT_PERMISSION) as NotificationKind[]).some((k) =>
    canSeePushAmount(role, k),
  );
/** Ruling 457: the words of the settings switch, for the web and the app alike. */
export const PUSH_AMOUNTS_WORDS = {
  label: 'Show amounts in notifications',
  hint: 'Off: a notification names only the document. On an iPhone, Settings › Notifications › Show Previews › When Unlocked keeps notifications off the locked screen.',
} as const;
const PUSH_AMOUNT = /^\d{1,12}\.\d{2}$/;

/**
 * Ruling 459: the Android channels, one per notify group. The worker names a group as the FCM
 * `channel_id`; the app creates exactly these (and removes the old 'alerts' one).
 */
export const PUSH_CHANNELS: readonly {
  id: NotifyCategory;
  name: string;
  importance: 'high' | 'default';
}[] = [
  { id: 'documents', name: 'Invoices and credit notes', importance: 'high' },
  { id: 'payments', name: 'Payments received', importance: 'high' },
  { id: 'deliveries', name: 'Deliveries', importance: 'high' },
  { id: 'orders', name: 'Order updates', importance: 'high' },
  { id: 'offers', name: 'Brand offers', importance: 'default' },
  { id: 'launches', name: 'New launches', importance: 'default' },
  { id: 'schemes', name: 'Schemes', importance: 'high' },
];
/** Ruling 459: the single channel of Rulings 323-328, deleted by the app. */
export const LEGACY_PUSH_CHANNEL = 'alerts';

const ORDER_REF = /^MG-[0-9A-F]{8}$/;

/** Ruling 318: null when the push words are exactly the system values the kind allows. */
export function pushTextProblem(f: NotificationFields): string | null {
  if (f.kind === 'order') {
    if (!ORDER_REF.test(f.orderRef ?? '')) return 'reference';
    if (f.orderState == null || !ORDER_NOTICE_STATES.includes(f.orderState)) return 'state';
  } else if (f.kind === 'broadcast') {
    // GroNext's own title and text, checked against the partner rules when the feed was read.
    if ((f.name ?? '').trim() === '' || (f.body ?? '').trim() === '') return 'name';
    if (f.broadcastType == null) return 'type';
  } else if (f.kind === 'scheme') {
    // Schemes: a fixed title per event and the scheme's partner title (checked by the worker).
    if (f.schemeEvent == null || !SCHEME_NOTICE_EVENTS.includes(f.schemeEvent)) return 'event';
    if ((f.name ?? '').trim() === '') return 'name';
  } else {
    let params: string[];
    try {
      params = messageParams(f);
    } catch {
      return 'date'; // a stored date that is not an ISO date
    }
    const p = messageParamsProblem(f.kind, params);
    if (p !== null) return p;
  }
  if (f.amount != null) {
    if (PUSH_AMOUNT_PERMISSION[f.kind] === undefined) return 'amount';
    if (!PUSH_AMOUNT.test(f.amount)) return 'amount';
  }
  const t = pushText(f);
  if (t.title.length > PUSH_TITLE_MAX || t.body.length > PUSH_BODY_MAX) return 'length';
  return null;
}

/** What the token hash is taken of: the device token, or the endpoint. */
export const pushTokenOf = (b: PushSubscriptionBody): string =>
  b.platform === 'web' ? b.endpoint : b.token;
