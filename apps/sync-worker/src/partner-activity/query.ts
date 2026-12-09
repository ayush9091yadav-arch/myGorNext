import type pg from 'pg';
import {
  ACTIVITY_WINDOW_DAYS,
  LOGIN_HISTORY_MAX,
  ORDERS_MAX,
  SEARCH_TOP_MAX,
  TIMELINE_PAGE_SIZE,
  type ActivityDevice,
  type ActivityLogin,
  type ActivityRequest,
  type ActivityResponse,
  type ActivityStore,
  type ActivitySummaryItem,
} from './contract.js';
import { appLabel, type DeviceInfoRow } from './device-label.js';
import { AUDIT_SKIP_SQL, CORE_KINDS, type RawRow, describe, labelOf } from './text.js';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
const DAY_MS = 86_400_000;

/** Last four digits only. */
export const maskMobile = (mobile: string): string => `${'*'.repeat(6)}${mobile.slice(-4)}`;

export class UnknownStoreError extends Error {}

function empty(personRef: string, now: Date, store: string | null): ActivityResponse {
  const from = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * DAY_MS);
  return {
    v: 1,
    kind: 'partner_activity',
    personRef,
    found: false,
    mode: 'full',
    generatedAt: now.toISOString(),
    person: null,
    today: {
      from: from.toISOString(),
      logins: 0,
      searches: 0,
      productsViewed: 0,
      cartAdds: 0,
      orders: 0,
    },
    stores: [],
    storeFilter: store,
    devices: [],
    loginHistory: [],
    summary: {
      windowDays: ACTIVITY_WINDOW_DAYS,
      from: from.toISOString(),
      items: [],
      searchTop: [],
      orders: [],
    },
    timeline: { pageSize: TIMELINE_PAGE_SIZE, hasMore: false, gap: false, items: [] },
  };
}

/**
 * Everything myGroNext recorded for one person (by Partner User name), last 30 days, optionally
 * one store. Read-only; `db` is portal_sync (the two audit and login-log reads go through the
 * SECURITY DEFINER functions of migration 096).
 */
export async function buildActivity(
  db: pg.Pool,
  req: ActivityRequest,
  now: Date,
): Promise<ActivityResponse> {
  const store = req.store ?? null;
  const p = await db.query<{
    id: string;
    status: string;
    mobile: string;
    erased_at: Date | null;
    last_login_at: Date | null;
    privacy_accepted_at: Date | null;
  }>(
    `SELECT id, status, mobile, erased_at, last_login_at, privacy_accepted_at
       FROM auth.person WHERE ext_ref = $1`,
    [req.personRef],
  );
  const person = p.rows[0];
  if (person === undefined) return empty(req.personRef, now, store);
  const pid = person.id;
  const from = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * DAY_MS);

  const st = await db.query<{
    id: string;
    card_code: string;
    name: string;
    role: string;
    status: string;
  }>(
    `SELECT f.id, f.card_code, f.name, m.role, m.status
       FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
      WHERE m.person_id = $1 ORDER BY f.card_code LIMIT 50`,
    [pid],
  );
  const stores: ActivityStore[] = st.rows.map((r) => ({
    cardCode: r.card_code,
    name: r.name,
    role: r.role,
    status: r.status,
  }));
  let firmId: string | null = null;
  if (store !== null) {
    const hit = st.rows.find((r) => r.card_code === store);
    if (hit === undefined) throw new UnknownStoreError();
    firmId = hit.id;
  }

  const delta = req.since !== undefined;
  const extras = async () => {
    const dev = await db.query<{
      id: string;
      ua_family: string;
      label: string;
      city: string | null;
      created_at: Date;
      last_used_at: Date;
      client: string | null;
      app_version: string | null;
      os: string | null;
      os_version: string | null;
      maker: string | null;
      model: string | null;
    }>(
      `SELECT d.id, d.ua_family, d.label, d.city, d.created_at, d.last_used_at,
              i.app_version, i.os, i.os_version, i.maker, i.model,
              (SELECT a.client FROM analytics.event a
                WHERE a.person_id = d.person_id AND a.device_id = d.id
                ORDER BY a.occurred_at DESC LIMIT 1) AS client
         FROM auth.trusted_device d LEFT JOIN auth.device_info i ON i.device_id = d.id
        WHERE d.person_id = $1
        ORDER BY d.last_used_at DESC LIMIT 20`,
      [pid],
    );
    const devices: ActivityDevice[] = dev.rows.map((d) => {
      const client: 'app' | 'web' | null =
        d.client === 'app' || d.client === 'web' ? d.client : null;
      const info: DeviceInfoRow | null =
        d.app_version !== null && d.os !== null
          ? {
              app_version: d.app_version,
              os: d.os,
              os_version: d.os_version,
              maker: d.maker,
              model: d.model,
            }
          : null;
      // An app phone is stored as ua_family "app" (label "Unknown device"); name it from its report.
      const isApp = d.ua_family === 'app' || info !== null;
      const base = {
        uaFamily: d.ua_family,
        label: isApp ? appLabel(info) : d.label,
        city: d.city,
        client: isApp && client === null ? 'app' : client,
        addedAt: d.created_at.toISOString(),
        lastUsedAt: d.last_used_at.toISOString(),
      };
      return info === null || !isApp
        ? base
        : {
            ...base,
            os: info.os === 'ios' || info.os === 'android' ? info.os : null,
            osVersion: info.os_version,
            appVersion: info.app_version,
            model: info.model,
          };
    });
    const deviceById = new Map(dev.rows.map((d) => [d.id, d]));
    const labelById = new Map(dev.rows.map((d, n) => [d.id, devices[n]!.label]));

    // ---- first login: the earliest of a recorded sign-in and the oldest device
    const first = await db.query<{ at: Date | null }>(
      `SELECT least(
          (SELECT min(occurred_at) FROM analytics.event WHERE person_id = $1 AND kind = 'login'),
          (SELECT min(created_at) FROM auth.trusted_device WHERE person_id = $1)) AS at`,
      [pid],
    );
    const firstLoginAt = first.rows[0]?.at ?? null;

    // ---- login history: signed in (audit) and code requests / wrong codes / locks (otp log)
    const since = new Date(now.getTime() - 180 * DAY_MS);
    const [au, otp] = await Promise.all([
      db.query<{ at: Date; action: string; detail: { deviceId?: unknown } }>(
        `SELECT at, action, detail FROM auth.person_audit_events($1, $2, 400)
          WHERE action IN ('login.ok', 'login.new_device', 'login.review')`,
        [pid, since],
      ),
      db.query<{ at: Date; kind: string; trusted: boolean }>(
        `SELECT at, kind, trusted FROM auth.person_login_log($1, $2, 200)`,
        [pid, since],
      ),
    ]);
    const logins: (ActivityLogin & { t: number })[] = [];
    for (const r of au.rows) {
      const d =
        typeof r.detail?.deviceId === 'string' ? deviceById.get(r.detail.deviceId) : undefined;
      logins.push({
        t: r.at.getTime(),
        at: r.at.toISOString(),
        result:
          r.action === 'login.new_device'
            ? 'success_new_device'
            : r.action === 'login.review'
              ? 'review'
              : 'success',
        device: d === undefined ? null : (labelById.get(d.id) ?? d.ua_family),
        city: d?.city ?? null,
      });
    }
    for (const r of otp.rows)
      logins.push({
        t: r.at.getTime(),
        at: r.at.toISOString(),
        result:
          r.kind === 'wrong_code' ? 'wrong_code' : r.kind === 'locked' ? 'locked' : 'code_sent',
        device: null,
        city: null,
      });
    logins.sort((a, b) => b.t - a.t);
    const loginHistory: ActivityLogin[] = logins
      .slice(0, LOGIN_HISTORY_MAX)
      .map(({ at, result, device, city }) => ({ at, result, device, city }));

    // ---- summary
    const kinds = await db.query<{ kind: string; n: number; last: Date }>(
      `SELECT kind, count(*)::int AS n, max(occurred_at) AS last
         FROM analytics.event
        WHERE person_id = $1 AND occurred_at >= $2 AND ($3::uuid IS NULL OR firm_id = $3)
          AND kind NOT IN ('order_placed', 'issue_raised')
        GROUP BY kind`,
      [pid, from, firmId],
    );
    const items = new Map<string, ActivitySummaryItem>();
    for (const k of CORE_KINDS) items.set(k, { key: k, label: labelOf(k), count: 0, lastAt: null });
    for (const r of kinds.rows)
      items.set(r.kind, { key: r.kind, label: labelOf(r.kind), count: r.n, lastAt: iso(r.last) });

    const orders = await db.query<{
      at: Date;
      card_code: string;
      ref: string;
      state: string;
      line_count: number;
      n: number;
    }>(
      `SELECT o.created_at AS at, f.card_code, coalesce(o.sc_name, o.partner_ref, 'pending') AS ref,
              o.state, o.line_count, count(*) OVER ()::int AS n
         FROM dealer.order_request o JOIN core.firm f ON f.id = o.firm_id
        WHERE o.person_id = $1 AND o.created_at >= $2 AND ($3::uuid IS NULL OR o.firm_id = $3)
        ORDER BY o.created_at DESC LIMIT ${ORDERS_MAX}`,
      [pid, from, firmId],
    );
    const agg = async (sql: string): Promise<{ n: number; last: Date | null }> => {
      const r = await db.query<{ n: number; last: Date | null }>(sql, [pid, from, firmId]);
      return r.rows[0] ?? { n: 0, last: null };
    };
    const f = '($3::uuid IS NULL OR firm_id = $3)';
    const [oc, oi, pi] = await Promise.all([
      agg(
        `SELECT count(*)::int AS n, max(created_at) AS last FROM dealer.order_change
          WHERE person_id = $1 AND created_at >= $2 AND ${f}`,
      ),
      agg(
        `SELECT count(*)::int AS n, max(created_at) AS last FROM dealer.order_issue
          WHERE person_id = $1 AND created_at >= $2 AND ${f}`,
      ),
      agg(
        `SELECT count(*)::int AS n, max(created_at) AS last FROM dealer.partner_issue
          WHERE person_id = $1 AND created_at >= $2 AND ${f}`,
      ),
    ]);
    const latest = (a: Date | null, b: Date | null): Date | null =>
      a === null ? b : b === null ? a : a > b ? a : b;
    items.set('orders', {
      key: 'orders',
      label: 'Orders placed',
      count: orders.rows[0]?.n ?? 0,
      lastAt: iso(orders.rows[0]?.at ?? null),
    });
    items.set('order_changes', {
      key: 'order_changes',
      label: 'Order change or cancel requests',
      count: oc.n,
      lastAt: iso(oc.last),
    });
    items.set('issues', {
      key: 'issues',
      label: 'Problems raised',
      count: oi.n + pi.n,
      lastAt: iso(latest(oi.last, pi.last)),
    });

    const top = await db.query<{ q: string; n: number }>(
      `SELECT props->>'q' AS q, count(*)::int AS n FROM analytics.event
        WHERE person_id = $1 AND occurred_at >= $2 AND ($3::uuid IS NULL OR firm_id = $3)
          AND kind = 'search' AND props ? 'q'
        GROUP BY 1 ORDER BY n DESC, max(occurred_at) DESC LIMIT ${SEARCH_TOP_MAX}`,
      [pid, from, firmId],
    );

    return { devices, firstLoginAt, loginHistory, summaryItems: [...items.values()], top, orders };
  };
  const x = delta ? null : await extras();

  // ---- timeline: every recorded event, newest first
  const union = `
    SELECT a.occurred_at AS at, a.firm_id, 'a'::text AS src, a.kind AS k,
           CASE WHEN a.kind = 'search' THEN a.props->>'q'
                WHEN a.kind IN ('document_view', 'document_download') THEN a.props->>'doc'
                ELSE i.code END AS s1,
           i.name AS s2, a.client AS s3,
           coalesce(a.props->>'units', a.props->>'results', a.props->>'lines')::int AS n,
           NULL::text AS sc
      FROM analytics.event a
      LEFT JOIN catalogue.item i ON a.subject_type = 'product' AND i.id::text = a.subject_id
     WHERE a.person_id = $1 AND a.occurred_at >= $2 AND ($3::uuid IS NULL OR a.firm_id = $3)
       AND a.kind NOT IN ('order_placed', 'issue_raised')
    UNION ALL
    SELECT e.at, e.firm_id, 'u', e.action, NULL, NULL, NULL, NULL, NULL
      FROM auth.person_audit_events($1, $2, 2000) e
     WHERE ($3::uuid IS NULL OR e.firm_id = $3) AND NOT ${AUDIT_SKIP_SQL}
    UNION ALL
    SELECT o.created_at, o.firm_id, 'o', 'order', coalesce(o.sc_name, o.partner_ref, 'pending'),
           o.state, NULL, o.line_count, o.sc_name
      FROM dealer.order_request o
     WHERE o.person_id = $1 AND o.created_at >= $2 AND ($3::uuid IS NULL OR o.firm_id = $3)
    UNION ALL
    SELECT c.created_at, c.firm_id, 'c', c.type, coalesce(o.sc_name, o.partner_ref, 'pending'),
           NULL, NULL, NULL, o.sc_name
      FROM dealer.order_change c JOIN dealer.order_request o ON o.id = c.order_id
     WHERE c.person_id = $1 AND c.created_at >= $2 AND ($3::uuid IS NULL OR c.firm_id = $3)
    UNION ALL
    SELECT s.created_at, s.firm_id, 'i', s.type, coalesce(o.sc_name, o.partner_ref, 'pending'),
           NULL, NULL, NULL, o.sc_name
      FROM dealer.order_issue s JOIN dealer.order_request o ON o.id = s.order_id
     WHERE s.person_id = $1 AND s.created_at >= $2 AND ($3::uuid IS NULL OR s.firm_id = $3)
    UNION ALL
    SELECT p.created_at, p.firm_id, 'p', p.type, NULL, NULL, NULL, NULL, NULL
      FROM dealer.partner_issue p
     WHERE p.person_id = $1 AND p.created_at >= $2 AND ($3::uuid IS NULL OR p.firm_id = $3)`;
  const params = [pid, from, firmId, req.since ?? null, req.before ?? null, req.type];
  const typeSql = `($6 = 'all'
      OR ($6 = 'logins' AND ((t.src = 'a' AND t.k IN ('login', 'session_resume'))
                             OR (t.src = 'u' AND t.k LIKE 'login.%')))
      OR ($6 = 'searches' AND t.src = 'a' AND t.k = 'search')
      OR ($6 = 'orders' AND t.src IN ('o', 'c', 'i')))`;
  const tl = await db.query<RawRow & { at: Date; card_code: string | null; sc: string | null }>(
    `WITH t AS (${union})
     SELECT t.*, f.card_code FROM t LEFT JOIN core.firm f ON f.id = t.firm_id
      WHERE ${typeSql}
        AND ($4::timestamptz IS NULL OR date_trunc('milliseconds', t.at) > $4::timestamptz)
        AND ($5::timestamptz IS NULL OR date_trunc('milliseconds', t.at) < $5::timestamptz)
      ORDER BY t.at DESC, t.src, t.k LIMIT ${TIMELINE_PAGE_SIZE + 1}`,
    params,
  );
  const more = tl.rows.length > TIMELINE_PAGE_SIZE;
  const rows = tl.rows.slice(0, TIMELINE_PAGE_SIZE);

  // ---- status and today (India time)
  const IST_MS = 19_800_000;
  const todayFrom = new Date(Math.floor((now.getTime() + IST_MS) / DAY_MS) * DAY_MS - IST_MS);
  const seen = await db.query<{ at: Date | null }>(
    `SELECT max(occurred_at) AS at FROM analytics.event WHERE person_id = $1`,
    [pid],
  );
  const cnt = async (sql: string): Promise<number> =>
    (await db.query<{ n: number }>(sql, [pid, todayFrom, firmId])).rows[0]?.n ?? 0;
  const fa = `($3::uuid IS NULL OR firm_id = $3)`;
  const ev = (kinds: string): string =>
    `SELECT count(*)::int AS n FROM analytics.event WHERE person_id = $1 AND occurred_at >= $2
        AND ${fa} AND kind IN (${kinds})`;
  const [tLogins, tSearches, tViews, tCart, tOrders] = await Promise.all([
    cnt(ev(`'login'`)),
    cnt(ev(`'search'`)),
    cnt(ev(`'product_view'`)),
    cnt(ev(`'cart_add'`)),
    cnt(
      `SELECT count(*)::int AS n FROM dealer.order_request WHERE person_id = $1 AND created_at >= $2 AND ${fa}`,
    ),
  ]);
  const stamps = [
    seen.rows[0]?.at ?? null,
    person.last_login_at,
    ...(x?.devices.map((d) => new Date(d.lastUsedAt)) ?? []),
  ].filter((d): d is Date => d !== null);
  if (x === null) {
    const du = await db.query<{ at: Date | null }>(
      `SELECT max(last_used_at) AS at FROM auth.trusted_device WHERE person_id = $1`,
      [pid],
    );
    if (du.rows[0]?.at) stamps.push(du.rows[0].at);
  }
  const lastSeen =
    stamps.length === 0 ? null : new Date(Math.max(...stamps.map((d) => d.getTime())));
  const firstLoginAt = x?.firstLoginAt ?? null;
  const loginSeen = person.last_login_at !== null || lastSeen !== null;

  return {
    v: 1,
    kind: 'partner_activity',
    personRef: req.personRef,
    found: true,
    mode: delta ? 'delta' : 'full',
    generatedAt: now.toISOString(),
    person: {
      status: person.erased_at !== null ? 'erased' : person.status,
      mobileMasked: maskMobile(person.mobile),
      firstLoginAt: iso(firstLoginAt),
      lastLoginAt: iso(person.last_login_at),
      privacyAcceptedAt: iso(person.privacy_accepted_at),
      neverLoggedIn: !loginSeen,
      lastSeenAt: iso(lastSeen),
      activeNow: lastSeen !== null && now.getTime() - lastSeen.getTime() <= 5 * 60_000,
    },
    today: {
      from: todayFrom.toISOString(),
      logins: tLogins,
      searches: tSearches,
      productsViewed: tViews,
      cartAdds: tCart,
      orders: tOrders,
    },
    stores,
    storeFilter: store,
    devices: x?.devices ?? [],
    loginHistory: x?.loginHistory ?? [],
    summary: {
      windowDays: ACTIVITY_WINDOW_DAYS,
      from: from.toISOString(),
      items: x?.summaryItems ?? [],
      searchTop: x?.top.rows.map((r) => ({ q: r.q, count: r.n })) ?? [],
      orders:
        x?.orders.rows.map((o) => ({
          ref: o.ref,
          at: o.at.toISOString(),
          store: o.card_code,
          state: o.state,
          lines: o.line_count,
        })) ?? [],
    },
    timeline: {
      pageSize: TIMELINE_PAGE_SIZE,
      hasMore: delta ? false : more,
      gap: delta && more,
      items: rows.map((r) => ({
        at: r.at.toISOString(),
        store: r.card_code,
        kind: r.src === 'a' || r.src === 'u' ? r.k : `${r.src}:${r.k}`,
        text: describe(r),
        scName: r.sc,
      })),
    },
  };
}
