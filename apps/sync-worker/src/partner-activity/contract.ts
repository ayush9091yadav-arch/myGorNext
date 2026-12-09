import { z } from 'zod';

/**
 * Staff read of one person's myGroNext activity (Sales Connect Partner User > Activity). The
 * written form is docs/partner-activity-contract.md. Read-only; no token, hash, code or full
 * number ever leaves.
 */
export const ACTIVITY_PATH = '/provisioning/v1/activity';
export const ACTIVITY_WINDOW_DAYS = 30;
export const TIMELINE_PAGE_SIZE = 50;
export const LOGIN_HISTORY_MAX = 30;
export const SEARCH_TOP_MAX = 10;
export const ORDERS_MAX = 20;
export const MAX_REQUEST_BYTES = 2 * 1024;

export const ActivityRequest = z.strictObject({
  v: z.literal(1),
  kind: z.literal('partner_activity_request'),
  personRef: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9-]+$/),
  /** The Sales Connect user who asked (audit). */
  requestedBy: z.string().trim().min(1).max(140),
  /** A store's card code: only that store's activity. Absent: every store. */
  store: z.string().trim().min(1).max(30).optional(),
  /** Only events newer than this (ISO, ms): the live refresh. Answers `mode: 'delta'`. */
  since: z.iso.datetime().optional(),
  /** Only events older than this (ISO, ms): "Load older". */
  before: z.iso.datetime().optional(),
  /** Timeline filter: all, logins (sign-ins and app opens), searches, orders (orders, changes). */
  type: z.enum(['all', 'logins', 'searches', 'orders']).default('all'),
});
export type ActivityRequest = z.infer<typeof ActivityRequest>;

export interface ActivityStore {
  cardCode: string;
  name: string;
  role: string;
  status: string;
}

export interface ActivityDevice {
  uaFamily: string;
  label: string;
  city: string | null;
  client: 'app' | 'web' | null;
  /** App devices only, from the app's own report (null before it reported): optional detail. */
  os?: 'ios' | 'android' | null;
  osVersion?: string | null;
  appVersion?: string | null;
  model?: string | null;
  addedAt: string;
  lastUsedAt: string;
}

export interface ActivityLogin {
  at: string;
  /** success | success_new_device | review | code_sent | wrong_code | locked */
  result: string;
  device: string | null;
  city: string | null;
}

export interface ActivitySummaryItem {
  key: string;
  label: string;
  count: number;
  lastAt: string | null;
}

export interface ActivityTimelineItem {
  at: string;
  store: string | null;
  kind: string;
  text: string;
  /** The Sales Connect document name of an order (when known). */
  scName: string | null;
}

export interface ActivityResponse {
  v: 1;
  kind: 'partner_activity';
  personRef: string;
  /** false: no such person on myGroNext (the empty state). */
  found: boolean;
  /** full: everything. delta: a `since` refresh: status, today and newer timeline items only. */
  mode: 'full' | 'delta';
  generatedAt: string;
  person: null | {
    status: string;
    mobileMasked: string;
    firstLoginAt: string | null;
    lastLoginAt: string | null;
    privacyAcceptedAt: string | null;
    neverLoggedIn: boolean;
    /** The latest sign-in, app open, event or device use. */
    lastSeenAt: string | null;
    /** lastSeenAt within the last 5 minutes. */
    activeNow: boolean;
  };
  /** Today (India time), for the chosen store or all. */
  today: {
    from: string;
    logins: number;
    searches: number;
    productsViewed: number;
    cartAdds: number;
    orders: number;
  };
  stores: ActivityStore[];
  /** The store filter in force (card code) or null. */
  storeFilter: string | null;
  devices: ActivityDevice[];
  loginHistory: ActivityLogin[];
  summary: {
    windowDays: number;
    from: string;
    items: ActivitySummaryItem[];
    searchTop: { q: string; count: number }[];
    orders: { ref: string; at: string; store: string | null; state: string; lines: number }[];
  };
  timeline: {
    pageSize: number;
    /** Older events exist (full / before) or more than one page of newer ones (delta: gap). */
    hasMore: boolean;
    /** delta only: more than one page was newer; reload in full. */
    gap: boolean;
    items: ActivityTimelineItem[];
  };
}
