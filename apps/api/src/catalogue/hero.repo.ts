import {
  type BannerRow,
  type HomeBanner,
  MAX_HOME_BANNERS,
  NEW_LAUNCH_DAYS,
  type OfferBrand,
  bannerLive,
  bannerProblem,
  parseBannerTarget,
  type SlideRules,
} from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { type CardRow, cardColumns } from './catalogue.repo.js';
import { coverSql, liveBundleSql } from './offers.repo.js';

/*
 * The Home hero reads (Ruling 407): managed banners (content.home_banner, the same for every
 * firm but for the audience), the live data the auto banners are made from, and the "Offers for
 * you" product. Nothing here selects stock or a price figure for a banner; the offer pick is a
 * card row, priced (or not) by the controller's pricer as every card. Every value is bound.
 */

interface StoredBanner {
  slot: number;
  headline: string;
  sub: string | null;
  image_url: string | null;
  photo_item: string | null;
  target: string;
  audience: string;
  active_from: string | null;
  active_to: string | null;
}

/** The categories this firm buys (from its own invoiced items), for a banner's audience. */
export async function firmCategories(tx: DealerTx, firmId: string): Promise<Set<string>> {
  const r = await tx.query<{ category: string }>(
    `SELECT DISTINCT COALESCE(i.category, g.category) AS category
       FROM dealer.bought_item bi
       JOIN catalogue.item i ON i.code = bi.item_code
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE bi.firm_id = $1`,
    [firmId],
  );
  return new Set(r.rows.map((x) => x.category));
}

export interface ManagedRead {
  banners: HomeBanner[];
  /** Rows left out, with why (the controller logs them). */
  left: { slot: number; problem: string }[];
}

/**
 * The managed banners live today for this firm, in slot order. Each row is checked again
 * (bannerProblem with today's configuration) and its references resolved now: the photo's item
 * and a product target must be in the catalogue, an offer target live, a brand known. A row that
 * fails is left out.
 */
export async function managedBanners(
  tx: DealerTx,
  firmId: string,
  today: string,
  rules: SlideRules,
): Promise<ManagedRead> {
  const r = await tx.query<StoredBanner>(
    `SELECT slot, headline, sub, image_url, photo_item, target, audience,
            to_char(active_from, 'YYYY-MM-DD') AS active_from,
            to_char(active_to, 'YYYY-MM-DD') AS active_to
       FROM content.home_banner WHERE active ORDER BY slot LIMIT $1`,
    [MAX_HOME_BANNERS],
  );
  const out: ManagedRead = { banners: [], left: [] };
  if (r.rows.length === 0) return out;
  const cats = await firmCategories(tx, firmId);
  for (const x of r.rows) {
    const row: BannerRow = {
      slot: x.slot,
      headline: x.headline,
      sub: x.sub,
      imageUrl: x.image_url,
      photoItem: x.photo_item,
      target: x.target,
      audience: x.audience,
      activeFrom: x.active_from,
      activeTo: x.active_to,
    };
    const problem = bannerProblem(row, rules);
    if (problem !== null) {
      out.left.push({ slot: x.slot, problem });
      continue;
    }
    if (!bannerLive(row, today, cats)) continue;
    const resolved = await resolve(tx, row, today);
    if (typeof resolved === 'string') out.left.push({ slot: x.slot, problem: resolved });
    else out.banners.push(resolved);
  }
  return out;
}

async function itemOf(
  tx: DealerTx,
  code: string,
): Promise<{ id: string; photo_id: string | null } | undefined> {
  const r = await tx.query<{ id: string; photo_id: string | null }>(
    `SELECT i.id,
            (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1)
              AS photo_id
       FROM catalogue.item i WHERE i.code = $1`,
    [code],
  );
  return r.rows[0];
}

async function resolve(tx: DealerTx, b: BannerRow, today: string): Promise<HomeBanner | string> {
  let photo: HomeBanner['photo'] = null;
  if (b.photoItem !== null) {
    const it = await itemOf(tx, b.photoItem);
    if (it?.photo_id == null) return `the photo item ${b.photoItem} has no photo in the catalogue`;
    photo = { id: it.photo_id };
  }
  let target: HomeBanner['target'] | null;
  if (b.target.startsWith('product:')) {
    const it = await itemOf(tx, b.target.slice('product:'.length));
    target = it === undefined ? null : { type: 'product', id: it.id };
  } else target = parseBannerTarget(b.target);
  if (target === null) return `the target ${b.target} is not in the catalogue`;
  if (target.type === 'offer') {
    const o = await tx.query(
      `SELECT 1 FROM catalogue.offer WHERE id = $1 AND valid_from <= $2::date AND valid_to >= $2::date`,
      [target.id, today],
    );
    if (o.rowCount === 0) return 'the offer is not live';
  }
  const slug =
    target.type === 'brand' ? target.slug : target.type === 'offers' ? target.brand : undefined;
  if (slug !== undefined) {
    const k = await tx.query('SELECT 1 FROM catalogue.brand WHERE slug = $1', [slug]);
    if (k.rowCount === 0) return `no brand ${slug}`;
  }
  return {
    id: `m${b.slot}`,
    source: 'managed',
    headline: b.headline,
    sub: b.sub,
    brand: null,
    photo,
    image: b.imageUrl,
    target,
  };
}

/**
 * Per brand with live offers (only when offers are live: the caller checks): how many, the one
 * offer's id, the last day, and a photo of a covered product (the newest with a photo).
 */
export async function offerBrands(tx: DealerTx, today: string): Promise<OfferBrand[]> {
  const r = await tx.query<{
    slug: string;
    name: string;
    count: number;
    offer_id: string | null;
    ends_on: string;
    photo_id: string | null;
    item_name: string | null;
    group_name: string | null;
  }>(
    `WITH live AS (
       SELECT o.id, b.id AS brand_id, b.slug, b.name, o.valid_to
         FROM catalogue.offer o JOIN catalogue.brand b ON b.code = o.brand_code
        WHERE o.valid_from <= $1::date AND o.valid_to >= $1::date),
     cover AS (${coverSql('$1::date')})
     SELECT l.slug, l.name, count(DISTINCT l.id)::int AS count,
            CASE WHEN count(DISTINCT l.id) = 1 THEN min(l.id::text) END AS offer_id,
            to_char(max(l.valid_to), 'YYYY-MM-DD') AS ends_on,
            pick.photo_id, pick.item_name, pick.group_name
       FROM live l
       -- the newest covered product with a photo: the banner's photo, and (Ruling 427) its
       -- name and group, which choose the line and the brand's key visual
       LEFT JOIN LATERAL (
         SELECT p.id AS photo_id, i.name AS item_name, g.name AS group_name
           FROM cover c
           JOIN catalogue.item i ON i.id = c.item_id
           JOIN catalogue.item_group g ON g.id = i.group_id
           JOIN catalogue.photo p ON p.item_id = i.id AND p.ord = (
             SELECT min(p2.ord) FROM catalogue.photo p2 WHERE p2.item_id = i.id)
          WHERE c.offer_id IN (SELECT id FROM live l2 WHERE l2.brand_id = l.brand_id)
          ORDER BY i.created_on DESC, i.id LIMIT 1) pick ON true
      GROUP BY l.brand_id, l.slug, l.name, pick.photo_id, pick.item_name, pick.group_name
      ORDER BY count(DISTINCT l.id) DESC, l.name
      LIMIT $2`,
    [today, MAX_HOME_BANNERS],
  );
  return r.rows.map((x) => ({
    slug: x.slug,
    name: x.name,
    count: x.count,
    offerId: x.offer_id,
    endsOn: x.ends_on,
    photoId: x.photo_id,
    item:
      x.item_name !== null && x.group_name !== null
        ? { name: x.item_name, group: x.group_name }
        : null,
  }));
}

/** New launches: how many, and the newest one's photo. */
export async function newLaunchSummary(
  tx: DealerTx,
  today: string,
): Promise<{ count: number; photoId: string | null }> {
  const r = await tx.query<{ count: number; photo_id: string | null }>(
    `SELECT (SELECT count(*)::int FROM catalogue.item WHERE created_on > $1::date - ${NEW_LAUNCH_DAYS}) AS count,
            (SELECT p.id FROM catalogue.item i JOIN catalogue.photo p ON p.item_id = i.id
              WHERE i.created_on > $1::date - ${NEW_LAUNCH_DAYS}
              ORDER BY i.created_on DESC, i.id, p.ord LIMIT 1) AS photo_id`,
    [today],
  );
  return { count: r.rows[0]?.count ?? 0, photoId: r.rows[0]?.photo_id ?? null };
}

/** Products with a live bundle: how many, and the newest bundle's photo. */
export async function bundleSummary(
  tx: DealerTx,
  today: string,
): Promise<{ count: number; photoId: string | null }> {
  const r = await tx.query<{ count: number; photo_id: string | null }>(
    `WITH lb AS (${liveBundleSql('$1::date')}),
          shown AS (SELECT i.id, lb.valid_from FROM lb JOIN catalogue.item i ON i.code = lb.main_item_code)
     SELECT (SELECT count(*)::int FROM shown) AS count,
            (SELECT p.id FROM shown s JOIN catalogue.photo p ON p.item_id = s.id
              ORDER BY s.valid_from DESC, s.id, p.ord LIMIT 1) AS photo_id`,
    [today],
  );
  return { count: r.rows[0]?.count ?? 0, photoId: r.rows[0]?.photo_id ?? null };
}

/**
 * "Offers for you": a product with a photo that a live brand offer covers, of a brand this firm
 * has bought when there is one (most recently bought brand first), else the offer ending
 * soonest; the newest product of that brand. dealer.bought_item is read under RLS and filtered
 * on the session firm.
 */
export async function offerPick(
  tx: DealerTx,
  firmId: string,
  today: string,
): Promise<CardRow | null> {
  const r = await tx.query<CardRow>(
    `WITH cover AS (${coverSql('$1::date')}),
          mine AS (
            SELECT i.brand_id, max(bi.last_on) AS last_on
              FROM dealer.bought_item bi JOIN catalogue.item i ON i.code = bi.item_code
             WHERE bi.firm_id = $2 GROUP BY i.brand_id)
     SELECT ${cardColumns('$1::date')}
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
       LEFT JOIN mine m ON m.brand_id = i.brand_id
      WHERE i.id IN (SELECT item_id FROM cover)
        AND EXISTS (SELECT 1 FROM catalogue.photo p WHERE p.item_id = i.id)
      ORDER BY m.last_on DESC NULLS LAST,
               (SELECT min(o.valid_to) FROM cover c JOIN catalogue.offer o ON o.id = c.offer_id
                 WHERE c.item_id = i.id),
               i.created_on DESC, i.id
      LIMIT 1`,
    [today, firmId],
  );
  return r.rows[0] ?? null;
}
