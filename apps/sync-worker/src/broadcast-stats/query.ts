import { PUSH_DEVICE_IDLE_DAYS } from '@mygronext/shared';
import type pg from 'pg';
import {
  MAX_STORES,
  type BroadcastPeopleResponse,
  type BroadcastPerson,
  type BroadcastStatsRequest,
  type BroadcastStatsResponse,
  type BroadcastStatsTotals,
  type BroadcastStoreRow,
} from './contract.js';

/** One active member of one store that has the notice. */
export interface StatRow {
  card_code: string;
  name: string;
  person_id: string;
  created_at: Date;
  /** core.notify_message state of the person's push row; null: no push row was made. */
  state: string | null;
  reason: string | null;
  delivered_phones: number;
  live_phones: number;
  read_at: Date | null;
  tapped_at: Date | null;
  person_name: string;
  role: string;
  /** The latest time a phone took the push. */
  delivered_at: Date | null;
  has_app: boolean;
  opens: string;
  viewed_at: Date | null;
  carted_at: Date | null;
  ordered_at: Date | null;
}

const emptyTotals = (): BroadcastStatsTotals => ({
  stores: 0,
  people: 0,
  push: {
    people: 0,
    peopleDelivered: 0,
    peopleFailed: 0,
    peopleWaiting: 0,
    skipped: {},
    phonesSentTo: 0,
    phonesDelivered: 0,
    phonesFailed: 0,
    phonesWaiting: 0,
    peopleNoPhone: 0,
    peopleNoApp: 0,
    peopleNoPush: 0,
  },
  read: 0,
  tapped: 0,
});

/** A person who took the push on a phone counts as delivered, whatever the row says now. */
const delivered = (r: StatRow): boolean => r.state === 'sent' || r.delivered_phones > 0;

/** Pure: the per-person rows -> totals and per-store rows. */
export function aggregate(
  rows: StatRow[],
  perStore: boolean,
): Pick<BroadcastStatsResponse, 'totals' | 'stores' | 'storesTruncated'> {
  const t = emptyTotals();
  const people = new Set<string>();
  const stores = new Set<string>();
  const byStore = new Map<string, BroadcastStoreRow>();
  // Per distinct person across stores (a person in two stores has two notices and two rows).
  const anyPush = new Map<string, boolean>();
  const anyLive = new Map<string, boolean>();
  const dPeople = new Set<string>();
  const fPeople = new Set<string>();
  const wPeople = new Set<string>();
  const readP = new Set<string>();
  const tapP = new Set<string>();
  const skipP = new Map<string, Set<string>>();
  for (const r of rows) {
    stores.add(r.card_code);
    people.add(r.person_id);
    const s =
      byStore.get(r.card_code) ??
      ({
        cardCode: r.card_code,
        name: r.name,
        people: 0,
        pushSent: 0,
        read: 0,
        tapped: 0,
      } satisfies BroadcastStoreRow);
    byStore.set(r.card_code, s);
    s.people++;
    if (r.read_at !== null) {
      s.read++;
      readP.add(r.person_id);
    }
    if (r.tapped_at !== null) {
      s.tapped++;
      tapP.add(r.person_id);
    }
    if (r.live_phones > 0) anyLive.set(r.person_id, true);
    if (r.state === null) {
      if (!anyPush.has(r.person_id)) anyPush.set(r.person_id, false);
      continue;
    }
    anyPush.set(r.person_id, true);
    if (delivered(r)) {
      s.pushSent++;
      dPeople.add(r.person_id);
      t.push.phonesDelivered += r.delivered_phones;
      t.push.phonesSentTo += r.delivered_phones;
    }
    const left = Math.max(r.live_phones - r.delivered_phones, 0);
    if (r.state === 'failed') {
      fPeople.add(r.person_id);
      t.push.phonesFailed += left;
      t.push.phonesSentTo += left;
    } else if (r.state === 'pending') {
      wPeople.add(r.person_id);
      t.push.phonesWaiting += left;
      t.push.phonesSentTo += left;
    } else if (!delivered(r)) {
      const word = r.reason ?? r.state;
      if (!skipP.has(word)) skipP.set(word, new Set());
      skipP.get(word)!.add(r.person_id);
    }
  }
  t.stores = stores.size;
  t.people = people.size;
  t.read = readP.size;
  t.tapped = tapP.size;
  t.push.people = [...anyPush.values()].filter(Boolean).length;
  t.push.peopleDelivered = dPeople.size;
  t.push.peopleFailed = fPeople.size;
  t.push.peopleWaiting = wPeople.size;
  for (const [k, v] of [...skipP].sort(([a], [b]) => a.localeCompare(b)))
    t.push.skipped[k] = v.size;
  const appP = new Set(rows.filter((r) => r.has_app).map((r) => r.person_id));
  for (const [p, has] of anyPush) {
    if (has) continue;
    if (anyLive.get(p) === true) t.push.peopleNoPush++;
    else {
      t.push.peopleNoPhone++;
      if (!appP.has(p)) t.push.peopleNoApp++;
    }
  }
  const all = [...byStore.values()].sort(
    (a, b) => b.people - a.people || a.cardCode.localeCompare(b.cardCode),
  );
  return {
    totals: t,
    stores: perStore ? all.slice(0, MAX_STORES) : [],
    storesTruncated: perStore && all.length > MAX_STORES,
  };
}

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

/** The push word of one row (see PushWord). */
export function pushOf(r: StatRow): Pick<BroadcastPerson, 'push' | 'pushAt' | 'pushReason'> {
  if (delivered(r)) return { push: 'delivered', pushAt: iso(r.delivered_at), pushReason: null };
  if (r.state === 'failed') return { push: 'failed', pushAt: null, pushReason: r.reason };
  if (r.state === 'pending') return { push: 'waiting', pushAt: null, pushReason: null };
  if (r.state !== null) return { push: 'skipped', pushAt: null, pushReason: r.reason ?? r.state };
  if (r.live_phones > 0) return { push: 'not_sent', pushAt: null, pushReason: null };
  return { push: r.has_app ? 'off' : 'no_app', pushAt: null, pushReason: null };
}

const personOf = (r: StatRow): BroadcastPerson => ({
  name: r.person_name,
  cardCode: r.card_code,
  store: r.name,
  role: r.role,
  inAppAt: r.created_at.toISOString(),
  ...pushOf(r),
  readAt: iso(r.read_at),
  tappedAt: iso(r.tapped_at),
  viewedAt: iso(r.viewed_at),
  addedToCartAt: iso(r.carted_at),
  orderedAt: iso(r.ordered_at),
});

const isOff = (p: BroadcastPerson): boolean => p.push === 'off' || p.push === 'no_app';
const FILTERS: Record<BroadcastStatsRequest['filter'], (p: BroadcastPerson) => boolean> = {
  all: () => true,
  not_read: (p) => p.readAt === null && p.tappedAt === null,
  read: (p) => p.readAt !== null,
  tapped: (p) => p.tappedAt !== null,
  off: isOff,
};
const PUSH_ORDER: Record<BroadcastPerson['push'], number> = {
  delivered: 0,
  waiting: 1,
  failed: 2,
  skipped: 3,
  not_sent: 4,
  off: 5,
  no_app: 6,
};
const when = (s: string | null): number => (s === null ? 0 : Date.parse(s));
const furthest = (p: BroadcastPerson): number =>
  p.orderedAt !== null
    ? 3
    : p.addedToCartAt !== null
      ? 2
      : p.viewedAt !== null || p.tappedAt !== null
        ? 1
        : 0;

/** Pure: filter, search, sort and page the per-person rows. */
export function pageOfPeople(
  rows: StatRow[],
  q: Pick<BroadcastStatsRequest, 'filter' | 'q' | 'sort' | 'dir' | 'offset' | 'limit'>,
): Pick<BroadcastPeopleResponse, 'total' | 'counts' | 'rows' | 'offset' | 'limit'> {
  const people = rows.map(personOf);
  const counts = {
    all: people.length,
    notRead: people.filter(FILTERS.not_read).length,
    read: people.filter(FILTERS.read).length,
    tapped: people.filter(FILTERS.tapped).length,
    off: people.filter(FILTERS.off).length,
  };
  const words = q.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (p: BroadcastPerson): boolean => {
    const hay = `${p.name} ${p.store} ${p.cardCode} ${p.role}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const keep = people.filter(FILTERS[q.filter]).filter(hit);
  const cmp: Record<typeof q.sort, (a: BroadcastPerson, b: BroadcastPerson) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    store: (a, b) => a.store.localeCompare(b.store) || a.name.localeCompare(b.name),
    read: (a, b) => when(a.readAt) - when(b.readAt),
    push: (a, b) => PUSH_ORDER[a.push] - PUSH_ORDER[b.push],
    action: (a, b) => furthest(a) - furthest(b),
  };
  const sign = q.dir === 'desc' ? -1 : 1;
  keep.sort(
    (a, b) =>
      sign * cmp[q.sort](a, b) ||
      a.name.localeCompare(b.name) ||
      a.cardCode.localeCompare(b.cardCode),
  );
  return {
    total: keep.length,
    counts,
    rows: keep.slice(q.offset, q.offset + q.limit),
    offset: q.offset,
    limit: q.limit,
  };
}

interface Loaded {
  rows: StatRow[];
  notices: number;
  first: Date | null;
  opens: string | null;
}

const CACHE_MS = 10_000;
const CACHE_MAX = 20;
const cache = new Map<string, { at: number; value: Loaded }>();

/**
 * Reads one broadcast's per-person rows (portal_sync: SELECT on the notices, outbox, read marks,
 * events, memberships, devices, push subscriptions, orders). The notice of a store is
 * `broadcast:<id>` (the broadcasts sync's event key). No write. Paging the people table asks
 * again for each page, so the rows are kept for ten seconds.
 */
async function load(db: pg.Pool, broadcastId: string, now: Date): Promise<Loaded> {
  const hit = cache.get(broadcastId);
  if (hit !== undefined && now.getTime() - hit.at < CACHE_MS && now.getTime() >= hit.at)
    return hit.value;
  const { rows } = await db.query<StatRow>(
    `SELECT f.card_code, f.name, m.person_id, p.display_name AS person_name, m.role,
            n.created_at, n.opens, mg.state, mg.reason,
            COALESCE((SELECT count(*) FROM jsonb_object_keys(mg.delivered)), 0)::int
              AS delivered_phones,
            (SELECT max(e.value::timestamptz) FROM jsonb_each_text(mg.delivered) e)
              AS delivered_at,
            (SELECT count(*) FROM auth.push_subscription s
               JOIN auth.trusted_device d ON d.id = s.device_id
              WHERE s.person_id = m.person_id
                AND d.last_used_at > $2::timestamptz - make_interval(days => $3))::int
              AS live_phones,
            EXISTS (SELECT 1 FROM auth.device_info i
                      JOIN auth.trusted_device d ON d.id = i.device_id
                     WHERE d.person_id = m.person_id) AS has_app,
            (SELECT r.read_at FROM dealer.notification_read r
              WHERE r.notification_id = n.id AND r.person_id = m.person_id) AS read_at,
            (SELECT min(e.occurred_at) FROM analytics.event e
              WHERE e.person_id = m.person_id AND e.kind = 'notification_open'
                AND e.subject_type = 'notification' AND e.subject_id = n.id::text) AS tapped_at,
            CASE n.opens
              WHEN 'product' THEN (SELECT min(e.occurred_at) FROM analytics.event e
                 WHERE e.person_id = m.person_id AND e.kind = 'product_view'
                   AND e.occurred_at >= n.created_at AND e.subject_id = it.id::text)
              WHEN 'scheme' THEN (SELECT min(e.occurred_at) FROM analytics.event e
                 WHERE e.person_id = m.person_id AND e.kind = 'scheme_view'
                   AND e.occurred_at >= n.created_at AND e.subject_id = n.ref)
            END AS viewed_at,
            CASE WHEN n.opens = 'product' THEN (SELECT min(e.occurred_at)
                 FROM analytics.event e
                WHERE e.person_id = m.person_id AND e.kind = 'cart_add'
                  AND e.occurred_at >= n.created_at AND e.subject_id = it.id::text) END
              AS carted_at,
            CASE WHEN n.opens = 'product' THEN (SELECT min(e.occurred_at)
                 FROM analytics.event e
                 JOIN dealer.order_line l ON l.order_id::text = e.subject_id
                                         AND l.firm_id = n.firm_id AND l.item_code = n.ref
                WHERE e.person_id = m.person_id AND e.kind = 'order_placed'
                  AND e.occurred_at >= n.created_at) END AS ordered_at
       FROM dealer.notification n
       JOIN core.firm f ON f.id = n.firm_id
       JOIN auth.membership m ON m.firm_id = n.firm_id AND m.status = 'active'
       JOIN auth.person p ON p.id = m.person_id AND p.status = 'active'
       LEFT JOIN catalogue.item it ON n.opens = 'product' AND it.code = n.ref
       LEFT JOIN core.notify_message mg
              ON mg.notification_id = n.id AND mg.person_id = m.person_id AND mg.channel = 'push'
      WHERE n.kind = 'broadcast' AND n.event_key = 'broadcast:' || $1::text`,
    [broadcastId, now, PUSH_DEVICE_IDLE_DAYS],
  );
  const notices = await db.query<{ n: number; first: Date | null; opens: string | null }>(
    `SELECT count(*)::int AS n, min(created_at) AS first, min(opens) AS opens
       FROM dealer.notification WHERE kind = 'broadcast' AND event_key = 'broadcast:' || $1::text`,
    [broadcastId],
  );
  const value: Loaded = {
    rows,
    notices: notices.rows[0]?.n ?? 0,
    first: notices.rows[0]?.first ?? null,
    opens: notices.rows[0]?.opens ?? null,
  };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(broadcastId, { at: now.getTime(), value });
  return value;
}

export function clearBroadcastStatsCache(): void {
  cache.clear();
}

export async function buildBroadcastStats(
  db: pg.Pool,
  broadcastId: string,
  perStore: boolean,
  now: Date,
): Promise<BroadcastStatsResponse> {
  const l = await load(db, broadcastId, now);
  const body = aggregate(l.rows, perStore);
  // A store whose notice has no active member still counts as a store that was sent to.
  body.totals.stores = Math.max(body.totals.stores, l.notices);
  return {
    v: 1,
    kind: 'broadcast_stats',
    broadcastId,
    found: l.notices > 0,
    generatedAt: now.toISOString(),
    firstNoticeAt: iso(l.first),
    ...body,
  };
}

export async function buildBroadcastPeople(
  db: pg.Pool,
  broadcastId: string,
  q: BroadcastStatsRequest,
  now: Date,
): Promise<BroadcastPeopleResponse> {
  const l = await load(db, broadcastId, now);
  return {
    v: 1,
    kind: 'broadcast_people',
    broadcastId,
    found: l.notices > 0,
    generatedAt: now.toISOString(),
    opens: l.opens,
    ...pageOfPeople(l.rows, q),
  };
}
