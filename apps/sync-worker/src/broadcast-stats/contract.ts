import { z } from 'zod';

/**
 * Staff read of one broadcast's delivery results (Sales Connect "myGroNext Notification" form,
 * Results). The written form is docs/broadcast-stats-contract.md. Read-only; counts and store
 * names only: no person, number, token or device id ever leaves.
 */
export const BROADCAST_STATS_PATH = '/provisioning/v1/broadcast-stats';
export const MAX_REQUEST_BYTES = 2 * 1024;
export const MAX_STORES = 500;
export const PEOPLE_PAGE_MAX = 100;

export const BroadcastStatsRequest = z.strictObject({
  v: z.literal(1),
  kind: z.literal('broadcast_stats_request'),
  /** The Sales Connect broadcast id (the feed's `id`: MGN-2026-00002, ann:PA-..., let:...). */
  broadcastId: z
    .string()
    .min(1)
    .max(56)
    .regex(/^[A-Za-z0-9:._-]+$/),
  /** The Sales Connect user who asked (audit). */
  requestedBy: z.string().trim().min(1).max(140),
  /** `summary`: counts and per-store rows. `people`: one page of the per-person table. */
  view: z.enum(['summary', 'people']).default('summary'),
  /** Per-store rows in the summary (collapsed on the form). Default true. */
  perStore: z.boolean().default(true),
  /** people view: chip, search words (name, store, card code), sort, page. */
  filter: z.enum(['all', 'not_read', 'read', 'tapped', 'off']).default('all'),
  q: z.string().trim().max(60).default(''),
  sort: z.enum(['name', 'store', 'read', 'push', 'action']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  offset: z.number().int().min(0).max(100_000).default(0),
  limit: z.number().int().min(1).max(PEOPLE_PAGE_MAX).default(50),
});
export type BroadcastStatsRequest = z.infer<typeof BroadcastStatsRequest>;

export interface BroadcastStoreRow {
  cardCode: string;
  name: string;
  people: number;
  pushSent: number;
  read: number;
  tapped: number;
}

export interface BroadcastStatsTotals {
  /** Stores that got the in-app notice. */
  stores: number;
  /** Distinct active people of those stores: each has the notice in the app's Notifications. */
  people: number;
  push: {
    /** People who had a push made for them (a live phone when the notice was fanned out). */
    people: number;
    /** People with at least one phone that took the push. */
    peopleDelivered: number;
    peopleFailed: number;
    /** Not sent yet: waiting, retrying, or held by quiet hours. */
    peopleWaiting: number;
    /** People with no push made, by reason word (type_off, opted_out, daily_cap, no_device, ...). */
    skipped: Record<string, number>;
    /** Phones: sent to = delivered + failed + waiting. */
    phonesSentTo: number;
    phonesDelivered: number;
    phonesFailed: number;
    phonesWaiting: number;
    /** People with no phone registered for push (never turned on, or turned off): no push possible. */
    peopleNoPhone: number;
    /** Of those: people whose devices never reported the app (web only, or an old build). */
    peopleNoApp: number;
    /** People with a live phone but no push made for this notice (settings off, or set up later). */
    peopleNoPush: number;
  };
  /** People with a read mark (opened Notifications, or Mark all read). */
  read: number;
  /** People who opened this notice in Notifications (usage event `notification_open`). */
  tapped: number;
}

export interface BroadcastStatsResponse {
  v: 1;
  kind: 'broadcast_stats';
  broadcastId: string;
  /** False until the broadcasts sync has made at least one store's notice (2-minute job). */
  found: boolean;
  generatedAt: string;
  /** When the first notice was made. */
  firstNoticeAt: string | null;
  totals: BroadcastStatsTotals;
  /** Largest stores first; at most MAX_STORES. Empty when perStore was false. */
  stores: BroadcastStoreRow[];
  storesTruncated: boolean;
}

/** What happened to one person's push, in a fixed word (the form turns it into plain English). */
export type PushWord =
  | 'delivered' // took it on a phone (`pushAt`)
  | 'failed'
  | 'waiting' // not sent yet (retrying, or held by quiet hours)
  | 'off' // no phone registered for push: notifications off
  | 'no_app' // no phone registered and no app ever reported
  | 'not_sent' // a live phone but no push made (settings off, or set up later)
  | 'skipped'; // a push was made but not sent; `pushReason` says why

export interface BroadcastPerson {
  name: string;
  cardCode: string;
  store: string;
  /** owner, accounts, purchaser, viewer */
  role: string;
  /** When the notice reached the app's Notifications. */
  inAppAt: string;
  push: PushWord;
  pushAt: string | null;
  pushReason: string | null;
  readAt: string | null;
  /** Opened the notice in Notifications (usage event `notification_open`). */
  tappedAt: string | null;
  /** After the notice: what is recorded for its target (product or scheme), else all null. */
  viewedAt: string | null;
  addedToCartAt: string | null;
  orderedAt: string | null;
}

export interface BroadcastPeopleResponse {
  v: 1;
  kind: 'broadcast_people';
  broadcastId: string;
  found: boolean;
  generatedAt: string;
  /** What the notice opens: home, product, brand, scheme, letter (null when not found). */
  opens: string | null;
  /** Rows matching the filter and search, and the chip counts (without the search). */
  total: number;
  counts: { all: number; notRead: number; read: number; tapped: number; off: number };
  offset: number;
  limit: number;
  rows: BroadcastPerson[];
}
