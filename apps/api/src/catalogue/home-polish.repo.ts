import {
  KEEP_SHOPPING_DAYS,
  KEEP_SHOPPING_MAX,
  KEEP_SHOPPING_THUMBS,
  type KeepShoppingGroup,
  RECENT_VIEWS_DAYS,
  RECENT_VIEWS_KEEP,
  RECENT_VIEWS_MAX,
  SEARCH_HISTORY_MAX,
  groupLabel,
} from '@mygronext/shared';
import type { SessionData } from '../auth/session.store.js';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { cardColumns, type CardRow } from './catalogue.repo.js';

/*
 * Ruling 406: the person's recent views and searches (migration 055). Every query runs in the
 * request's DealerDb transaction (RLS: the session firm) AND names the session person, so one
 * person never sees a colleague's views or searches. Catalogue rows are joined by code, so a
 * product or group that left the catalogue (hidden, no stock: Rulings 280, 340) simply drops out.
 */

export interface ViewRef {
  kind: 'product' | 'group';
  /** Item code or item group code. */
  ref: string;
  /** When it was viewed (a phone's queued view: when it was shown, not when it was sent). */
  at: Date;
}

/** Upserts the views (newest time kept) and keeps the newest RECENT_VIEWS_KEEP of each kind. */
export async function recordViews(
  tx: DealerTx,
  s: SessionData,
  views: readonly ViewRef[],
): Promise<void> {
  if (views.length === 0) return;
  await tx.query(
    `INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref, viewed_at)
     SELECT $1, $2, v.kind, v.ref, least(v.at, now())
       FROM unnest($3::text[], $4::text[], $5::timestamptz[]) AS v(kind, ref, at)
     ON CONFLICT (firm_id, person_id, kind, ref)
       DO UPDATE SET viewed_at = greatest(dealer.recent_view.viewed_at, EXCLUDED.viewed_at)`,
    [
      s.firmId,
      s.personId,
      views.map((v) => v.kind),
      views.map((v) => v.ref),
      views.map((v) => v.at.toISOString()),
    ],
  );
  await tx.query(
    `DELETE FROM dealer.recent_view WHERE id IN (
       SELECT id FROM (
         SELECT id, row_number() OVER (PARTITION BY kind ORDER BY viewed_at DESC, id) AS n
           FROM dealer.recent_view WHERE firm_id = $1 AND person_id = $2) x
        WHERE x.n > $3)`,
    [s.firmId, s.personId, RECENT_VIEWS_KEEP],
  );
}

/** Upserts the search words (already normalised) and keeps the newest SEARCH_HISTORY_MAX. */
export async function recordSearch(tx: DealerTx, s: SessionData, q: string): Promise<void> {
  await tx.query(
    `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, $3)
     ON CONFLICT (firm_id, person_id, q) DO UPDATE SET searched_at = clock_timestamp()`,
    [s.firmId, s.personId, q],
  );
  await tx.query(
    `DELETE FROM dealer.search_history WHERE id IN (
       SELECT id FROM dealer.search_history WHERE firm_id = $1 AND person_id = $2
        ORDER BY searched_at DESC, id OFFSET $3)`,
    [s.firmId, s.personId, SEARCH_HISTORY_MAX],
  );
}

/** The person's searches, newest first. */
export async function searchHistory(tx: DealerTx, s: SessionData): Promise<string[]> {
  const r = await tx.query<{ q: string }>(
    `SELECT q FROM dealer.search_history WHERE firm_id = $1 AND person_id = $2
      ORDER BY searched_at DESC, id LIMIT $3`,
    [s.firmId, s.personId, SEARCH_HISTORY_MAX],
  );
  return r.rows.map((x) => x.q);
}

export async function forgetSearch(tx: DealerTx, s: SessionData, q: string): Promise<void> {
  await tx.query(
    'DELETE FROM dealer.search_history WHERE firm_id = $1 AND person_id = $2 AND q = $3',
    [s.firmId, s.personId, q],
  );
}

/** Clears the person's searches; the number removed. */
export async function clearSearches(tx: DealerTx, s: SessionData): Promise<number> {
  const r = await tx.query(
    'DELETE FROM dealer.search_history WHERE firm_id = $1 AND person_id = $2',
    [s.firmId, s.personId],
  );
  return r.rowCount ?? 0;
}

/** "Your recently viewed items": products still in the catalogue, newest view first. */
export async function recentlyViewed(
  tx: DealerTx,
  s: SessionData,
  today: string,
): Promise<CardRow[]> {
  const r = await tx.query<CardRow>(
    `SELECT ${cardColumns('$1::date')}
       FROM dealer.recent_view v
       JOIN catalogue.item i ON i.code = v.ref
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE v.firm_id = $2 AND v.person_id = $3 AND v.kind = 'product'
        AND v.viewed_at > now() - make_interval(days => $4::int)
      ORDER BY v.viewed_at DESC, i.id
      LIMIT $5`,
    [today, s.firmId, s.personId, RECENT_VIEWS_DAYS, RECENT_VIEWS_MAX],
  );
  return r.rows;
}

/**
 * "Keep shopping for": item groups the person browsed in the last KEEP_SHOPPING_DAYS (a group
 * list opened, or a product of the group viewed) for which the firm placed no order with a
 * product of that group since the last such view; newest first, at most KEEP_SHOPPING_MAX, each
 * with 4 thumbnails (the products of the group the person viewed, newest first, then the
 * group's newest). A group with no product in the catalogue is not shown.
 */
export async function keepShopping(tx: DealerTx, s: SessionData): Promise<KeepShoppingGroup[]> {
  const r = await tx.query<{
    slug: string;
    gname: string;
    id: string;
    name: string;
    photo_id: string | null;
    photo_sha: string | null;
  }>(
    `WITH seen AS (
       SELECT g.id, max(v.viewed_at) AS at
         FROM dealer.recent_view v
         JOIN catalogue.item_group g ON g.code = v.ref
        WHERE v.firm_id = $1 AND v.person_id = $2 AND v.kind = 'group'
          AND v.viewed_at > now() - make_interval(days => $3::int)
        GROUP BY g.id
       UNION ALL
       SELECT i.group_id, max(v.viewed_at)
         FROM dealer.recent_view v
         JOIN catalogue.item i ON i.code = v.ref
        WHERE v.firm_id = $1 AND v.person_id = $2 AND v.kind = 'product'
          AND v.viewed_at > now() - make_interval(days => $3::int)
        GROUP BY i.group_id
     ), groups AS (
       SELECT s.id, max(s.at) AS at FROM seen s GROUP BY s.id
     ), open_groups AS (
       SELECT g.id, g.at FROM groups g
        WHERE NOT EXISTS (
          SELECT 1 FROM dealer.order_request o
            JOIN dealer.order_line l ON l.order_id = o.id
            JOIN catalogue.item oi ON oi.code = l.item_code
           WHERE o.firm_id = $1 AND oi.group_id = g.id AND o.created_at >= g.at)
        ORDER BY g.at DESC, g.id
        LIMIT $4
     )
     SELECT g.slug, g.name AS gname, p.id, p.name, p.photo_id, p.photo_sha
       FROM open_groups og
       JOIN catalogue.item_group g ON g.id = og.id
      CROSS JOIN LATERAL (
        SELECT i.id, i.name,
               (SELECT ph.id FROM catalogue.photo ph WHERE ph.item_id = i.id
                 ORDER BY ph.ord LIMIT 1) AS photo_id,
               (SELECT ph.sha256 FROM catalogue.photo ph WHERE ph.item_id = i.id
                 ORDER BY ph.ord LIMIT 1) AS photo_sha
          FROM catalogue.item i
          LEFT JOIN dealer.recent_view rv
            ON rv.firm_id = $1 AND rv.person_id = $2 AND rv.kind = 'product' AND rv.ref = i.code
         WHERE i.group_id = og.id
           -- owner 24-11: a thumbnail is a real photo (never a blank tile; Ruling 433, point 79:
           -- a good one, never a weak photo), and the products
           -- the person viewed in the group when there are any (else its newest)
           AND COALESCE((SELECT ph2.good FROM catalogue.photo ph2 WHERE ph2.item_id = i.id
                          ORDER BY ph2.ord LIMIT 1), false)
           AND (rv.viewed_at IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM dealer.recent_view v2
                  JOIN catalogue.item i2 ON i2.code = v2.ref
                 WHERE v2.firm_id = $1 AND v2.person_id = $2 AND v2.kind = 'product'
                   AND i2.group_id = og.id
                   AND COALESCE((SELECT ph3.good FROM catalogue.photo ph3 WHERE ph3.item_id = i2.id
                                      ORDER BY ph3.ord LIMIT 1), false)))
         ORDER BY rv.viewed_at DESC NULLS LAST, i.created_on DESC, i.id
         LIMIT $5) p
      ORDER BY og.at DESC, og.id`,
    // twice the thumbnails, so a repeated picture can be passed over (Fable check 2)
    [s.firmId, s.personId, KEEP_SHOPPING_DAYS, KEEP_SHOPPING_MAX, KEEP_SHOPPING_THUMBS * 2],
  );
  const out: KeepShoppingGroup[] = [];
  const seen = new Set<string>();
  for (const row of r.rows) {
    let g = out.at(-1);
    if (g === undefined || g.group.slug !== row.slug) {
      g = { group: { slug: row.slug, name: groupLabel(row.gname) }, products: [] };
      out.push(g);
      seen.clear();
    }
    // Fable check 2: one picture once (two models sold with the same photo show it once)
    if (g.products.length >= KEEP_SHOPPING_THUMBS) continue;
    if (row.photo_sha !== null && seen.has(row.photo_sha)) continue;
    if (row.photo_sha !== null) seen.add(row.photo_sha);
    g.products.push({
      id: row.id,
      name: row.name,
      photo: row.photo_id === null ? null : { id: row.photo_id },
    });
  }
  return out;
}
