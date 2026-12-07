import { z } from 'zod';
import { BRAND_STORE_SECTIONS, type BrandStoreSection } from './brand-store.js';
import type { ListQuery } from './catalogue-view.js';

/**
 * Usage events (Ruling 398): GroNext's own record of what partners do in myGroNext, kept to
 * analyse dealer behaviour later. Business-level only (a product opened, a search, a cart
 * change, an order placed), never a micro-interaction (no swipe, scroll or tap counts).
 * Never in an event: a price, stock, cost, an amount, a location, contacts, a device
 * fingerprint or an IP address, and no free text except the normalised search words.
 * There is no opt-out (owner 23-11-2026): recording is part of the service, and the privacy
 * notice says so.
 */

/** Recorded by the API where it already knows (it holds the request). */
export const SERVER_EVENT_KINDS = [
  'login',
  'search',
  'cart_add',
  'cart_remove',
  'cart_qty',
  // Ruling 400: the Wish List and "Saved for later".
  'wishlist_add',
  'wishlist_remove',
  'save_for_later',
  'move_to_cart',
  'order_placed',
  'document_download',
  // Ruling 401: a letter's file downloaded (Download / Share), not an in-page view.
  'letter_download',
  // Ruling 411: the announcement bar's ×, recorded by POST /v1/announcements/:id/dismiss.
  'announcement_dismiss',
  // Ruling 405: a request for help on an order (its type and photo count only).
  'issue_raised',
  // Ruling 406: the person cleared their search history ("Clear all"); no props.
  'search_history_clear',
] as const;

/**
 * Recorded by the web and the app when the screen is actually shown, and sent in batches to
 * POST /v1/events. Views are client-side (Ruling 398 (c)): the same reads feed the Home, the top
 * bar and the badges, and the product pages are fetched ahead (Ruling 396), so counting GETs
 * would count screens nobody opened.
 */
export const CLIENT_EVENT_KINDS = [
  'session_resume',
  'product_view',
  'category_view',
  'group_view',
  'brand_view',
  'offer_view',
  'offer_list_view',
  // Ruling 416: "Explain to customer" opened, and shared (text or image), one per offer shown.
  'offer_explain_view',
  'offer_explain_share',
  'order_view',
  'document_view',
  'outstanding_view',
  'notification_open',
  // Ruling 401: a letter opened (its page shown).
  'letter_view',
  // Ruling 411: the announcement bar shown (once per announcement per screen open).
  'announcement_view',
  // Ruling 419: a Home banner shown (once per banner per Home open) and opened.
  'banner_view',
  'banner_click',
  // Schemes (04-12-2026): a scheme's page shown, and the list of the store's schemes shown.
  'scheme_view',
  'scheme_progress_view',
] as const;

/**
 * Reserved for the scheme module (later): the database already accepts it, the API never
 * records it and POST /v1/events drops it until that ruling. (`scheme_view` and
 * `scheme_progress_view` are client events since 04-12-2026.)
 */
export const RESERVED_EVENT_KINDS = ['scheme_join'] as const;

/**
 * Retired (Ruling 399, owner 23-11-2026: no ledger in myGroNext). Never recorded again and
 * dropped by POST /v1/events; kept in the enum (and the table's check) only so the rows already
 * written still read back. No destructive migration.
 */
export const RETIRED_EVENT_KINDS = ['ledger_view', 'ledger_download'] as const;

export const USAGE_EVENT_KINDS = [
  ...SERVER_EVENT_KINDS,
  ...CLIENT_EVENT_KINDS,
  ...RESERVED_EVENT_KINDS,
  ...RETIRED_EVENT_KINDS,
] as const;
export const UsageEventKind = z.enum(USAGE_EVENT_KINDS);
export type UsageEventKind = z.infer<typeof UsageEventKind>;
export type ClientEventKind = (typeof CLIENT_EVENT_KINDS)[number];

export const USAGE_SUBJECT_TYPES = [
  'product',
  'category',
  'group',
  'brand',
  'offer',
  'order',
  'document',
  'notification',
  'scheme',
  'letter',
  'announcement',
  'banner',
] as const;
export type UsageSubjectType = (typeof USAGE_SUBJECT_TYPES)[number];

/** What a client event names (null: nothing). */
export const CLIENT_EVENT_SUBJECT: Readonly<Record<ClientEventKind, UsageSubjectType | null>> = {
  session_resume: null,
  product_view: 'product',
  category_view: 'category',
  group_view: 'group',
  brand_view: 'brand',
  offer_view: 'offer',
  offer_list_view: null,
  offer_explain_view: 'offer',
  offer_explain_share: 'offer',
  order_view: 'order',
  document_view: 'document',
  outstanding_view: null,
  notification_open: 'notification',
  letter_view: 'letter',
  announcement_view: 'announcement',
  banner_view: 'banner',
  banner_click: 'banner',
  scheme_view: 'scheme',
  scheme_progress_view: null,
};

/** At most this many events in one POST /v1/events. */
export const USAGE_BATCH_MAX = 50;
/** The phone keeps at most this many unsent events (the oldest go first). */
export const USAGE_QUEUE_MAX = 200;
/** A queued event older than this (seconds) is no longer sent. */
export const USAGE_MAX_AGE_SEC = 7 * 86_400;
/** The search words are kept to this many characters, normalised. */
export const USAGE_QUERY_MAX = 120;
/** An event's props as JSON never exceed this many bytes (the table checks it too). */
export const USAGE_PROPS_MAX_BYTES = 1024;
/** The phone's queue lives with the encrypted saved copies under this key (wiped with them). */
export const USAGE_PENDING_KEY = '/usage/pending';
/** Months the events are kept before the worker deletes them (USAGE_RETENTION_MONTHS). */
export const USAGE_RETENTION_MONTHS_DEFAULT = 24;

const Uuid = z.uuid();
const Slug = z.string().regex(/^[a-z0-9-]{1,60}$/);
const Category = z.enum(['IT', 'CE', 'SDA', 'OTHER']);

/** The id a client event's subject must have (its type is fixed by the kind). */
export const SUBJECT_ID: Readonly<Record<UsageSubjectType, z.ZodType<string>>> = {
  product: Uuid,
  category: Category,
  group: Slug,
  brand: Slug,
  offer: Uuid,
  order: Uuid,
  document: Uuid,
  notification: Uuid,
  // A scheme's code (SCH-2026-0042), not a uuid: letters, digits and dashes (the table's rule).
  scheme: z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
  letter: Uuid,
  announcement: Uuid,
  // Ruling 419: m1..m8 (managed slots), offer-<brand>, new, bundles; Ruling 433: again,
  // type-<item group slug> (home-hero BannerId).
  banner: z
    .string()
    .regex(/^(m[1-8]|offer-[a-z0-9-]{1,58}|new|bundles|again|type-[a-z0-9-]{1,58})$/),
};

/** One event as the web or the app sends it. `queuedSec`: how long it waited on the phone. */
export const ClientUsageEvent = z.strictObject({
  kind: z.enum(CLIENT_EVENT_KINDS),
  subjectId: z.string().min(1).max(64).optional(),
  queuedSec: z.number().int().min(0).max(USAGE_MAX_AGE_SEC).optional(),
  /**
   * Ruling 418: a brand store's section the person followed (a product, an offer, a chip, "See
   * all"), on `brand_view` only; any other kind with a section is dropped.
   */
  section: z.enum(BRAND_STORE_SECTIONS).optional(),
});
export type ClientUsageEvent = z.infer<typeof ClientUsageEvent>;

/** POST /v1/events. Each event is checked on its own; a bad one is dropped silently. */
export const UsageEventsBody = z.strictObject({
  events: z.array(z.unknown()).min(1).max(USAGE_BATCH_MAX),
});
export type UsageEventsBody = z.infer<typeof UsageEventsBody>;

/** True when a client event names a subject of the right type, or none when it must not. */
export function clientSubjectOk(e: ClientUsageEvent): boolean {
  if (e.section !== undefined && e.kind !== 'brand_view') return false;
  const t = CLIENT_EVENT_SUBJECT[e.kind];
  if (t === null) return e.subjectId === undefined;
  return e.subjectId !== undefined && SUBJECT_ID[t].safeParse(e.subjectId).success;
}

const Units = z.number().int().min(1).max(10_000);
const DocCode = z.enum(['IN', 'CN', 'GR']);
const NoProps = z.strictObject({});

/**
 * The props each kind may carry (checked by the API before an event is queued). No price,
 * stock, cost or amount anywhere; the search words are the only free text.
 */
export const USAGE_PROPS: Readonly<Record<UsageEventKind, z.ZodType<Record<string, unknown>>>> = {
  login: NoProps,
  session_resume: NoProps,
  search: z.strictObject({
    q: z.string().min(1).max(USAGE_QUERY_MAX),
    results: z.number().int().min(0),
    fix: z.enum(['none', 'expanded', 'corrected']),
    exact: z.boolean(),
  }),
  product_view: NoProps,
  category_view: NoProps,
  group_view: NoProps,
  // Ruling 418: from a brand store, the section followed; else nothing.
  brand_view: z.union([NoProps, z.strictObject({ section: z.enum(BRAND_STORE_SECTIONS) })]),
  offer_view: NoProps,
  offer_list_view: NoProps,
  // Ruling 416: never the dealer's typed price, nor how it was shared.
  offer_explain_view: NoProps,
  offer_explain_share: NoProps,
  // A product added (subject: the product), or "Buy again" (subject: the order; lines added).
  cart_add: z.union([
    z.strictObject({ units: Units }),
    z.strictObject({ source: z.literal('buy_again'), lines: z.number().int().min(1).max(100) }),
  ]),
  cart_remove: NoProps,
  cart_qty: z.strictObject({ units: Units }),
  // Ruling 400 (subject: the product; none when it left the catalogue). A move keeps its units.
  wishlist_add: NoProps,
  wishlist_remove: NoProps,
  save_for_later: z.strictObject({ units: Units }),
  move_to_cart: z.strictObject({ units: Units }),
  // Ruling 402: how the partner gets the order.
  order_placed: z.strictObject({
    lines: z.number().int().min(1).max(100),
    delivery_mode: z.enum(['delivery', 'pickup']),
  }),
  // Ruling 405: never the note, never a photo.
  issue_raised: z.strictObject({
    type: z.enum([
      'missing_item',
      'damaged_item',
      'wrong_item',
      'delivery_delay',
      'invoice_price',
      'other',
    ]),
    photos: z.number().int().min(0).max(4),
  }),
  order_view: NoProps,
  document_view: z.strictObject({ doc: DocCode }),
  document_download: z.strictObject({ doc: DocCode }),
  search_history_clear: NoProps,
  // Retired (Ruling 399): history only.
  ledger_view: NoProps,
  ledger_download: NoProps,
  outstanding_view: NoProps,
  notification_open: z.strictObject({ kind: z.string().regex(/^[a-z_]{1,30}$/) }),
  letter_view: NoProps,
  letter_download: z.strictObject({ type: z.enum(['pdf', 'jpeg', 'png']) }),
  // Ruling 411 (subject: the announcement).
  announcement_view: NoProps,
  banner_view: NoProps,
  banner_click: NoProps,
  announcement_dismiss: NoProps,
  scheme_view: NoProps,
  scheme_join: NoProps,
  scheme_progress_view: NoProps,
};

/** Keys never allowed in props, whatever the kind (a belt to the schemas' braces). */
const FORBIDDEN_PROP = /price|stock|cost|amount|total|nlc|value|lat|lng|location|ip|contact/i;

/** UTF-8 length of a string (shared is built without DOM or node types). */
function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

export function usagePropsOk(kind: UsageEventKind, props: Record<string, unknown>): boolean {
  if (Object.keys(props).some((k) => FORBIDDEN_PROP.test(k))) return false;
  if (!USAGE_PROPS[kind].safeParse(props).success) return false;
  return utf8Bytes(JSON.stringify(props)) <= USAGE_PROPS_MAX_BYTES;
}

/** The search words as kept: lower case, single spaces, at most USAGE_QUERY_MAX characters. */
export function normaliseSearchQuery(q: string): string {
  return q
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, USAGE_QUERY_MAX)
    .trim();
}

/**
 * The views a product list records when it opens (no search words: a search is recorded by
 * the API): the category, each group and each brand it is filtered to.
 */
export function listViewEvents(q: ListQuery): { kind: ClientEventKind; subjectId: string }[] {
  if (q.q !== undefined && q.q.trim() !== '') return [];
  const out: { kind: ClientEventKind; subjectId: string }[] = [];
  if (q.category !== undefined) out.push({ kind: 'category_view', subjectId: q.category });
  for (const g of q.group?.split(',') ?? []) if (g) out.push({ kind: 'group_view', subjectId: g });
  for (const b of q.brand?.split(',') ?? []) if (b) out.push({ kind: 'brand_view', subjectId: b });
  return out;
}

/** One waiting event: the kind, its subject, and when it happened on this device (ms). */
export interface QueuedUsageEvent {
  kind: ClientEventKind;
  subjectId?: string;
  /** Ruling 418: the brand store section followed (brand_view only). */
  section?: BrandStoreSection;
  at: number;
}

const eventKey = (e: QueuedUsageEvent): string =>
  `${e.at}:${e.kind}:${e.subjectId ?? ''}:${e.section ?? ''}`;

/** What the sender says about a batch: sent, try later (offline, rate limited), or refused. */
export type UsageSendResult = 'sent' | 'retry' | 'drop';

export interface UsageQueueOptions {
  send(events: ClientUsageEvent[]): Promise<UsageSendResult>;
  /** Where the waiting events are kept (the phone: its encrypted saved copies). Default: memory. */
  store?: { load(): QueuedUsageEvent[]; save(events: QueuedUsageEvent[]): void };
  max?: number;
  now?: () => number;
  /** The same kind and subject again within this many ms is one view (a re-render). */
  dedupeMs?: number;
}

/**
 * The client side of usage events (web and app): record() keeps an event, flush() sends the
 * waiting ones in batches of USAGE_BATCH_MAX. At most `max` wait (the oldest are dropped);
 * offline or rate limited they wait for the next flush; a batch the API refuses is dropped.
 * wipe() forgets them all (log out, a 401, a firm switch: an event must never be sent for
 * another session or firm).
 */
export class UsageQueue {
  private mem: QueuedUsageEvent[] = [];
  private sending: Promise<void> | null = null;
  private last = new Map<string, number>();
  private generation = 0;
  private readonly now: () => number;

  constructor(private readonly opts: UsageQueueOptions) {
    this.now = opts.now ?? (() => Date.now());
  }

  private load(): QueuedUsageEvent[] {
    return this.opts.store ? this.opts.store.load() : this.mem;
  }

  private save(events: QueuedUsageEvent[]): void {
    if (this.opts.store) this.opts.store.save(events);
    else this.mem = events;
  }

  size(): number {
    return this.load().length;
  }

  pending(): readonly QueuedUsageEvent[] {
    return this.load();
  }

  record(kind: ClientEventKind, subjectId?: string, section?: BrandStoreSection): void {
    const e: ClientUsageEvent = {
      kind,
      ...(subjectId === undefined ? {} : { subjectId }),
      ...(section === undefined ? {} : { section }),
    };
    if (!ClientUsageEvent.safeParse(e).success || !clientSubjectOk(e)) return;
    const at = this.now();
    const key = `${kind}:${subjectId ?? ''}:${section ?? ''}`;
    const before = this.last.get(key);
    if (before !== undefined && at - before < (this.opts.dedupeMs ?? 2_000)) return;
    this.last.set(key, at);
    if (this.last.size > 500) this.last = new Map([...this.last].slice(-250));
    const max = this.opts.max ?? USAGE_QUEUE_MAX;
    const q = [
      ...this.load(),
      {
        kind,
        ...(subjectId === undefined ? {} : { subjectId }),
        ...(section === undefined ? {} : { section }),
        at,
      },
    ];
    this.save(q.length > max ? q.slice(q.length - max) : q);
  }

  /** Send what waits, one batch at a time; one flush at a time. */
  flush(): Promise<void> {
    if (this.sending) return this.sending;
    const gen = this.generation;
    this.sending = (async () => {
      for (;;) {
        if (gen !== this.generation) return;
        const now = this.now();
        const all = this.load().filter((e) => now - e.at <= USAGE_MAX_AGE_SEC * 1000);
        if (all.length === 0) {
          if (this.load().length > 0) this.save([]);
          return;
        }
        const batch = all.slice(0, USAGE_BATCH_MAX);
        const wire = batch.map((e) => ({
          kind: e.kind,
          ...(e.subjectId === undefined ? {} : { subjectId: e.subjectId }),
          ...(e.section === undefined ? {} : { section: e.section }),
          queuedSec: Math.min(USAGE_MAX_AGE_SEC, Math.max(0, Math.round((now - e.at) / 1000))),
        }));
        let r: UsageSendResult;
        try {
          r = await this.opts.send(wire);
        } catch {
          r = 'retry';
        }
        if (gen !== this.generation) return;
        if (r === 'retry') {
          this.save(all);
          return;
        }
        // Sent or refused: those events are done (anything recorded meanwhile stays).
        const done = new Set(batch.map(eventKey));
        this.save(
          this.load().filter(
            (e) => !done.has(eventKey(e)) && now - e.at <= USAGE_MAX_AGE_SEC * 1000,
          ),
        );
      }
    })().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  wipe(): void {
    this.generation += 1;
    this.last.clear();
    this.save([]);
    this.sending = null;
  }
}

/**
 * The plain line the consent step shows (Ruling 398). No opt-out (owner): recording is part of
 * the service. The full notice is FULL_PRIVACY_NOTICE.
 */
export const USAGE_PRIVACY_LINE =
  'myGroNext records which products, offers, documents and letters you view, what you search for and what you order, to improve our service. This is part of how myGroNext works. We never sell it or share it with other companies.';

/** The link under the consent text. */
export const FULL_NOTICE_LINK = 'Read the full privacy notice';
