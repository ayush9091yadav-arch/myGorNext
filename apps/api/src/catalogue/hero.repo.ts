import {
  type BannerRow,
  type HeroArtRow,
  type HeroArtWidth,
  type HeroFacts,
  type HomeBanner,
  heroArtPath,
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
import { coverSql, liveBundleSql, offerForStoreSql } from './offers.repo.js';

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
  /** Ruling 433: each banner's slot and photo item (by banner id). */
  rows: Record<string, { slot: number; photoItem: string | null }>;
  /** Rows left out, with why (the controller logs them). */
  left: { slot: number; problem: string }[];
}

/**
 * The managed banners live today for this firm, in slot order. Each row is checked again
 * (bannerProblem with today's configuration) and its references resolved now: the photo's item
 * and a product target must be in the catalogue, an offer target live, a brand known. A row that
 * fails is left out. Ruling 445: while bundles are off (`bundles` false) a banner that opens the
 * Bundles list is left out too.
 */
export async function managedBanners(
  tx: DealerTx,
  firmId: string,
  today: string,
  rules: SlideRules,
  bundles: boolean,
): Promise<ManagedRead> {
  const r = await tx.query<StoredBanner>(
    `SELECT slot, headline, sub, image_url, photo_item, target, audience,
            to_char(active_from, 'YYYY-MM-DD') AS active_from,
            to_char(active_to, 'YYYY-MM-DD') AS active_to
       FROM content.home_banner WHERE active ORDER BY slot LIMIT $1`,
    [MAX_HOME_BANNERS],
  );
  const out: ManagedRead = { banners: [], rows: {}, left: [] };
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
    if (!bundles && x.target === 'bundles') {
      out.left.push({ slot: x.slot, problem: 'bundles are off (BUNDLES_ENABLED)' });
      continue;
    }
    const resolved = await resolve(tx, row, today);
    if (typeof resolved === 'string') out.left.push({ slot: x.slot, problem: resolved });
    else {
      out.banners.push(resolved);
      out.rows[resolved.id] = { slot: x.slot, photoItem: x.photo_item };
    }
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
      `SELECT 1 FROM catalogue.offer o WHERE o.id = $1 AND o.valid_from <= $2::date
          AND o.valid_to >= $2::date AND ${offerForStoreSql('o')}`,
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
        WHERE o.valid_from <= $1::date AND o.valid_to >= $1::date
          -- only the offers this store may see: one limited to other stores is not counted
          AND ${offerForStoreSql('o')}),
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

/*
 * Ruling 433 (review points 69 to 75, option A): the art set (content.hero_art, the approved
 * list) joined to the catalogue, with what each slide's rule needs to know about each item for
 * this firm today, and the live counts the fact lines read. heroSlides (shared) chooses.
 */

/** The approved art set, as HeroArtRow (an item no longer in the catalogue drops out). */
export async function heroArt(
  tx: DealerTx,
  firmId: string,
  today: string,
  offersLive: boolean,
  /** Ruling 445: bundles on and the offers run fresh; otherwise no item has a bundle. */
  bundlesLive: boolean,
): Promise<HeroArtRow[]> {
  const r = await tx.query<{
    id: string;
    code: string;
    name: string;
    kind: 'render' | 'catalogue';
    brand_slug: string;
    brand_name: string;
    group_slug: string;
    group_name: string;
    category: string;
    created_on: string;
    is_new: boolean;
    photo_id: string | null;
    width: number;
    height: number;
    sha256: string;
    bought_on: string | null;
    bundle_from: string | null;
    offer: boolean;
  }>(
    `WITH ${offersLive ? `cover AS (${coverSql('$1::date')}),` : ''}
          ${bundlesLive ? `lb AS (${liveBundleSql('$1::date')}),` : ''}
          art AS (SELECT item_code, kind, width, height, sha256 FROM content.hero_art WHERE approved)
     SELECT i.id, i.code, i.name, a.kind, b.slug AS brand_slug, b.name AS brand_name,
            g.slug AS group_slug, g.name AS group_name,
            COALESCE(i.category, g.category) AS category,
            to_char(i.created_on, 'YYYY-MM-DD') AS created_on,
            i.created_on > $1::date - ${NEW_LAUNCH_DAYS} AS is_new,
            (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1)
              AS photo_id,
            a.width, a.height, a.sha256,
            (SELECT to_char(bi.last_on, 'YYYY-MM-DD') FROM dealer.bought_item bi
              WHERE bi.firm_id = $2 AND bi.item_code = i.code) AS bought_on,
            ${
              bundlesLive
                ? `(SELECT to_char(lb.valid_from, 'YYYY-MM-DD') FROM lb WHERE lb.main_item_code = i.code)
                     AS bundle_from,`
                : 'NULL::text AS bundle_from,'
            }
            ${offersLive ? 'EXISTS (SELECT 1 FROM cover c WHERE c.item_id = i.id) AS offer' : 'false AS offer'}
       FROM art a
       JOIN catalogue.item i ON i.code = a.item_code
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      ORDER BY i.code`,
    [today, firmId],
  );
  return r.rows.map((x) => ({
    id: x.id,
    code: x.code,
    name: x.name,
    kind: x.kind,
    brand: { slug: x.brand_slug, name: x.brand_name },
    group: { slug: x.group_slug, name: x.group_name },
    category: x.category,
    createdOn: x.created_on,
    isNew: x.is_new,
    photoId: x.photo_id,
    image: heroArtPath(x.code, x.sha256),
    width: x.width,
    height: x.height,
    boughtOn: x.bought_on,
    bundleFrom: x.bundle_from,
    offer: x.offer,
  }));
}

/** The live counts behind the fact lines, each from the data its target page shows. */
export async function heroFacts(
  tx: DealerTx,
  firmId: string,
  today: string,
  offersLive: boolean,
  /** Ruling 445: bundles on and the offers run fresh; otherwise the bundle count is 0. */
  bundlesLive: boolean,
  groupSlugs: readonly string[],
): Promise<HeroFacts> {
  const launches = await newLaunchSummary(tx, today);
  const bundles = bundlesLive ? await bundleSummary(tx, today) : { count: 0 };
  const offers = offersLive
    ? (
        await tx.query<{ count: number; brands: number }>(
          `SELECT count(*)::int AS count, count(DISTINCT o.brand_code)::int AS brands
             FROM catalogue.offer o JOIN catalogue.brand b ON b.code = o.brand_code
            WHERE o.valid_from <= $1::date AND o.valid_to >= $1::date
              AND ${offerForStoreSql('o')}`,
          [today],
        )
      ).rows[0]
    : undefined;
  const last = await tx.query<{ last_on: string | null }>(
    `SELECT to_char(max(last_on), 'YYYY-MM-DD') AS last_on FROM dealer.bought_item
      WHERE firm_id = $1`,
    [firmId],
  );
  const groups: Record<string, { models: number; brands: number }> = {};
  if (groupSlugs.length > 0) {
    const g = await tx.query<{ slug: string; models: number; brands: number }>(
      `SELECT g.slug, count(*)::int AS models, count(DISTINCT i.brand_id)::int AS brands
         FROM catalogue.item i JOIN catalogue.item_group g ON g.id = i.group_id
        WHERE g.slug = ANY($1::text[])
        GROUP BY g.slug`,
      [groupSlugs],
    );
    for (const x of g.rows) groups[x.slug] = { models: x.models, brands: x.brands };
  }
  return {
    newCount: launches.count,
    bundleCount: bundles.count,
    offers: offers !== undefined && offers.count > 0 ? offers : null,
    lastBought: last.rows[0]?.last_on ?? null,
    firmCategories: [...(await firmCategories(tx, firmId))],
    groups,
  };
}

const COLUMN: Record<HeroArtWidth, string> = {
  320: 'webp_320',
  640: 'webp_640',
  1040: 'webp_1040',
};

/** The bytes of one approved hero picture at one width, with its version; null when none. */
export async function heroArtBytes(
  tx: DealerTx,
  code: string,
  width: HeroArtWidth,
): Promise<{ sha256: string; bytes: Buffer } | null> {
  const r = await tx.query<{ sha256: string; bytes: Buffer }>(
    `SELECT sha256, ${COLUMN[width]} AS bytes FROM content.hero_art
      WHERE item_code = $1 AND approved`,
    [code],
  );
  return r.rows[0] ?? null;
}
