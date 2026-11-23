import {
  CATALOGUE_PAGE,
  CATEGORY_NAMES,
  type CategoryCode,
  type CategoryTile,
  NEW_LAUNCH_DAYS,
  type ProductSort,
} from '@mygronext/shared';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { type OfferFilter, offerFilterSql } from './offers.repo.js';

/*
 * Catalogue reads (decisions 104-110). catalogue.* is the same for every partner (no firm, no
 * RLS); it is read inside the request's DealerDb transaction so the per-firm rail (bought
 * before, under RLS) comes from the same snapshot. Nothing here selects, filters or sorts on
 * stock: the tables have no such column (decision 104). Money leaves Postgres as 2-decimal
 * text, dates as 'YYYY-MM-DD'. Every value is a bound parameter.
 */

/** One catalogue row as every card needs it; the price columns are dropped for non-price roles. */
export interface CardRow {
  id: string;
  name: string;
  brand: string;
  model: string | null;
  photo_id: string | null;
  nlc: string;
  nlc_from: string | null;
  is_new: boolean;
}

export interface ProductRow extends CardRow {
  part_no: string | null;
  warranty: string | null;
  category: CategoryCode;
  group_slug: string;
  group_name: string;
  photos: string[];
}

/** The catalogue as-of time: the last good sync; 404 not_synced before the first one. */
export async function catalogueAsOf(tx: DealerTx): Promise<Date> {
  const r = await tx.query<{ synced_at: Date }>(
    'SELECT synced_at FROM catalogue.sync_state WHERE id',
  );
  const row = r.rows[0];
  if (row === undefined)
    throw new NotFoundException({ code: 'not_synced', message: 'Catalogue not synced yet' });
  return row.synced_at;
}

/** Categories in rail order (decision 106); OTHER is listed last. */
const CATEGORY_ORDER: readonly CategoryCode[] = ['IT', 'CE', 'SDA', 'OTHER'];

/** Card columns of `catalogue.item i` joined to `catalogue.brand b`; `today` = IST today. */
export const cardColumns = (today: string) => `
  i.id, i.name, b.name AS brand, i.model,
  (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord LIMIT 1) AS photo_id,
  i.nlc_incl_gst::text AS nlc, to_char(i.nlc_from, 'YYYY-MM-DD') AS nlc_from,
  i.created_on > ${today} - ${NEW_LAUNCH_DAYS} AS is_new`;

/** Bound parameters numbered as they are used (Postgres refuses an unused untyped one). */
class Params {
  readonly values: unknown[] = [];
  add(value: unknown, type: string): string {
    this.values.push(value);
    return `$${this.values.length}::${type}`;
  }
}

/** A search query normalised as the stored search text (decision 108). */
export interface SearchTerms {
  tokens: string[];
  /** The tokens joined by single spaces (trigram similarity and the search-miss log). */
  text: string;
}

/**
 * Lower-cased, punctuation to spaces (exactly as the sync builds `item.search`), at most 6
 * tokens of at most 40 characters. Null when nothing searchable is left.
 */
export function searchTerms(q: string | undefined): SearchTerms | null {
  if (q === undefined) return null;
  const tokens = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((t) => t.length > 0)
    .slice(0, 6)
    .map((t) => t.slice(0, 40));
  return tokens.length === 0 ? null : { tokens, text: tokens.join(' ') };
}

/** ILIKE pattern of one token: `%`, `_` and the escape character itself match literally. */
export const containsPattern = (token: string): string =>
  `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A model or part number normalised like the search tokens (lower case, punctuation = space). */
const norm = (col: string) =>
  `btrim(regexp_replace(lower(coalesce(${col}, '')), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * Keyset sort keys, all ascending (descending orders are negated), then `i.id`. Relevance with
 * a query (decision 108): an exact model / part number hit, then trigram similarity, then
 * newest. Relevance without a query is newest. Price-on-request items (NLC 0) sort after
 * priced ones. Nothing sorts on stock, sales or popularity.
 */
function sortKeys(
  sort: ProductSort,
  search: { tokens: string; text: string } | null,
): [string, string, string, string] {
  const newest = `-(i.created_on - DATE '2000-01-01')::numeric`;
  switch (sort) {
    case 'relevance':
      if (search === null) return ['0::numeric', '0::numeric', newest, `''::text`];
      return [
        `-(CASE WHEN ${norm('i.model')} = ANY(${search.tokens})
                  OR ${norm('i.part_no')} = ANY(${search.tokens})
                  OR ${norm('i.model')} = ${search.text}
                  OR ${norm('i.part_no')} = ${search.text} THEN 1 ELSE 0 END)::numeric`,
        `-round(catalogue.word_similarity(${search.text}, i.search)::numeric, 6)`,
        newest,
        `''::text`,
      ];
    case 'newest':
      return ['0::numeric', '0::numeric', newest, `''::text`];
    case 'name':
      return ['0::numeric', '0::numeric', '0::numeric', 'lower(i.name)'];
    case 'price_asc':
      return ['(i.nlc_incl_gst = 0)::int::numeric', 'i.nlc_incl_gst', '0::numeric', `''::text`];
    case 'price_desc':
      return ['(i.nlc_incl_gst = 0)::int::numeric', '-i.nlc_incl_gst', '0::numeric', `''::text`];
  }
}

export interface ProductsFilter {
  terms: SearchTerms | null;
  category?: CategoryCode | undefined;
  /** Item group slugs; any of them matches (Ruling 342). */
  groups?: readonly string[] | undefined;
  /** Brand slugs; any of them matches (Ruling 342). */
  brands?: readonly string[] | undefined;
  /** GST-inclusive NLC range in whole rupees; price-on-request items are left out (Ruling 342). */
  price?: { min?: number | undefined; max?: number | undefined } | undefined;
  /** New launches only (decision 109). */
  newOnly?: boolean | undefined;
  sort: ProductSort;
  /** The id of the previous page's last item (the decoded cursor). */
  after?: string | undefined;
  /** By one brand offer, or only products with a bundle / an offer (plan 7). */
  offers?: OfferFilter | undefined;
}

export interface ProductsPage {
  rows: CardRow[];
  /** Id of the page's last item when another page follows. */
  lastId: string | null;
  total: number;
  brands: { slug: string; name: string; count: number }[];
  categories: { code: CategoryCode; count: number }[];
  groups: { slug: string; name: string; count: number }[];
}

/** The filter part a facet leaves out, so it counts what picking one of its values would give. */
type Facet = 'brand' | 'group' | 'category' | null;

/**
 * One page of products. Every token must occur in `item.search` (ILIKE per token, served by
 * the trigram GIN index). Each facet counts the current filter without its own part (Ruling
 * 342): brands without the brand filter, groups without the group filter, categories without
 * the category and group filters. Keyset paging: the cursor names the previous page's last
 * item, whose sort keys are computed here with the same expressions (so the cursor carries no
 * price, name or score); a cursor item no longer in the catalogue is 400 bad_cursor. No part of
 * any filter, facet or order reads stock (decision 104): the tables have no such column.
 */
export async function productsPage(
  tx: DealerTx,
  f: ProductsFilter,
  today: string,
): Promise<ProductsPage> {
  const brands = f.brands ?? [];
  const groups = f.groups ?? [];
  const filter = (p: Params, omit: Facet) => {
    const tokens = f.terms?.tokens ?? [];
    const o = f.offers;
    const offers =
      o === undefined || (o.offer === undefined && o.has === undefined)
        ? ''
        : offerFilterSql(o, o.live ? p.add(today, 'date') : '', (v, t) => p.add(v, t));
    const min = f.price?.min;
    const max = f.price?.max;
    const priced = min !== undefined || max !== undefined;
    return `
      FROM catalogue.item i
      JOIN catalogue.brand b ON b.id = i.brand_id
      JOIN catalogue.item_group g ON g.id = i.group_id
     WHERE true
       ${f.category === undefined || omit === 'category' ? '' : `AND COALESCE(i.category, g.category) = ${p.add(f.category, 'text')}`}
       ${groups.length === 0 || omit === 'group' || omit === 'category' ? '' : `AND g.slug = ANY(${p.add(groups, 'text[]')})`}
       ${brands.length === 0 || omit === 'brand' ? '' : `AND b.slug = ANY(${p.add(brands, 'text[]')})`}
       ${priced ? 'AND i.nlc_incl_gst > 0' : ''}
       ${min === undefined ? '' : `AND i.nlc_incl_gst >= ${p.add(min, 'numeric')}`}
       ${max === undefined ? '' : `AND i.nlc_incl_gst <= ${p.add(max, 'numeric')}`}
       ${f.newOnly ? `AND i.created_on > ${p.add(today, 'date')} - ${NEW_LAUNCH_DAYS}` : ''}
       ${tokens.map((t) => `AND i.search ILIKE ${p.add(containsPattern(t), 'text')}`).join(' ')}
       ${offers}`;
  };

  if (f.after !== undefined) {
    const c = await tx.query('SELECT 1 FROM catalogue.item WHERE id = $1', [f.after]);
    if (c.rowCount === 0)
      throw new BadRequestException({ code: 'bad_cursor', message: 'Invalid page cursor' });
  }

  const p = new Params();
  const from = filter(p, null);
  // Only relevance ranks by the query; another sort must not bind (unused, untyped) parameters.
  const search =
    f.terms === null || f.sort !== 'relevance'
      ? null
      : { tokens: p.add(f.terms.tokens, 'text[]'), text: p.add(f.terms.text, 'text') };
  const [k1, k2, k3, k4] = sortKeys(f.sort, search);
  const keys = `${k1}, ${k2}, ${k3}, ${k4} COLLATE "C", i.id`;
  const after =
    f.after === undefined
      ? ''
      : `AND (${keys}) > (SELECT ${keys} FROM catalogue.item i
                           WHERE i.id = ${p.add(f.after, 'uuid')})`;
  const items = await tx.query<CardRow>(
    `SELECT ${cardColumns(p.add(today, 'date'))}
       ${from} ${after}
      ORDER BY ${keys}
      LIMIT ${p.add(CATALOGUE_PAGE + 1, 'int')}`,
    p.values,
  );

  const qb = new Params();
  const brandCounts = await tx.query<{ slug: string; name: string; count: number }>(
    `SELECT b.slug, b.name, count(*)::int AS count
       ${filter(qb, 'brand')}
      GROUP BY b.slug, b.name
      ORDER BY count(*) DESC, b.name, b.slug`,
    qb.values,
  );
  const qg = new Params();
  const groupCounts = await tx.query<{ slug: string; name: string; count: number }>(
    `SELECT g.slug, g.name, count(*)::int AS count
       ${filter(qg, 'group')}
      GROUP BY g.slug, g.name
      ORDER BY count(*) DESC, g.name, g.slug`,
    qg.values,
  );
  const qc = new Params();
  const categoryCounts = await tx.query<{ code: CategoryCode; count: number }>(
    `SELECT COALESCE(i.category, g.category) AS code, count(*)::int AS count
       ${filter(qc, 'category')}
      GROUP BY 1`,
    qc.values,
  );
  const rows = items.rows.slice(0, CATALOGUE_PAGE);
  const counted =
    brands.length === 0
      ? brandCounts.rows
      : brandCounts.rows.filter((b) => brands.includes(b.slug));
  return {
    rows,
    lastId: items.rows.length > CATALOGUE_PAGE ? (rows.at(-1)?.id ?? null) : null,
    total: counted.reduce((n, b) => n + b.count, 0),
    brands: brandCounts.rows,
    groups: groupCounts.rows,
    categories: CATEGORY_ORDER.flatMap((code) => {
      const c = categoryCounts.rows.find((r) => r.code === code);
      return c ? [{ code, count: c.count }] : [];
    }),
  };
}

export async function product(tx: DealerTx, id: string, today: string): Promise<ProductRow> {
  const r = await tx.query<ProductRow>(
    `SELECT ${cardColumns('$1::date')}, i.part_no, i.warranty,
            COALESCE(i.category, g.category) AS category,
            g.slug AS group_slug, g.name AS group_name,
            ARRAY(SELECT p.id::text FROM catalogue.photo p WHERE p.item_id = i.id ORDER BY p.ord)
              AS photos
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.id = $2`,
    [today, id],
  );
  const row = r.rows[0];
  if (row === undefined)
    throw new NotFoundException({ code: 'not_found', message: 'Product not found' });
  return row;
}

/**
 * Shop by category (decision 106): every item group with items, under its category, with a
 * count and the photo of its newest item that has a photo (Ruling 373; null when none of its
 * items has one). Ruling 281: the category is each item's own, so a group whose items span
 * categories shows under each.
 */
export async function categoryTiles(tx: DealerTx): Promise<CategoryTile[]> {
  const r = await tx.query<{
    category: CategoryCode;
    slug: string;
    name: string;
    count: number;
    photo_id: string | null;
  }>(
    `SELECT c.category, g.slug, g.name, count(*)::int AS count,
            (SELECT p.id FROM catalogue.item n
               JOIN catalogue.photo p ON p.item_id = n.id AND p.ord = 0
              WHERE n.group_id = g.id AND COALESCE(n.category, g.category) = c.category
              ORDER BY n.created_on DESC, n.id LIMIT 1) AS photo_id
       FROM catalogue.item_group g
       JOIN catalogue.item i ON i.group_id = g.id
       CROSS JOIN LATERAL (SELECT COALESCE(i.category, g.category) AS category) c
      GROUP BY g.id, c.category
      ORDER BY g.name, g.slug`,
  );
  return CATEGORY_ORDER.map((code) => ({
    code,
    name: CATEGORY_NAMES[code],
    groups: r.rows
      .filter((g) => g.category === code)
      .map((g) => ({
        slug: g.slug,
        name: g.name,
        count: g.count,
        photo: g.photo_id === null ? null : { id: g.photo_id },
      })),
  })).filter((c) => c.groups.length > 0);
}

/** New launches (decision 109): created in the last NEW_LAUNCH_DAYS days, newest first, 20. */
export async function newLaunches(tx: DealerTx, today: string): Promise<CardRow[]> {
  const r = await tx.query<CardRow>(
    `SELECT ${cardColumns('$1::date')}
       FROM catalogue.item i JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE i.created_on > $1::date - ${NEW_LAUNCH_DAYS}
      ORDER BY i.created_on DESC, i.id
      LIMIT 20`,
    [today],
  );
  return r.rows;
}

/**
 * Bought before (decision 109): the session firm's invoiced items still in the catalogue,
 * newest purchase first, 20. dealer.bought_item is read under RLS (DealerDb) AND filtered on
 * the session firm.
 */
export async function boughtBefore(
  tx: DealerTx,
  firmId: string,
  today: string,
): Promise<CardRow[]> {
  const r = await tx.query<CardRow>(
    `SELECT ${cardColumns('$1::date')}
       FROM dealer.bought_item bi
       JOIN catalogue.item i ON i.code = bi.item_code
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE bi.firm_id = $2
      ORDER BY bi.last_on DESC, i.id
      LIMIT 20`,
    [today, firmId],
  );
  return r.rows;
}

/** The stored WebP bytes of one photo, or null. */
export async function photoBytes(
  tx: DealerTx,
  id: string,
  size: 'thumb' | 'full',
): Promise<Buffer | null> {
  const r = await tx.query<{ bytes: Buffer }>(
    `SELECT ${size === 'thumb' ? 'thumb_webp' : 'full_webp'} AS bytes
       FROM catalogue.photo WHERE id = $1`,
    [id],
  );
  return r.rows[0]?.bytes ?? null;
}
