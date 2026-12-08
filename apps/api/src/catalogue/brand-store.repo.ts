import {
  BRAND_STORE_GROUPS_MAX,
  storesOf,
  type CategoryCode,
  type PhraseItem,
} from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { bestsellerSql, cardColumns, type CardRow } from './catalogue.repo.js';

/**
 * Brand store reads (Ruling 418). The catalogue is shared by every firm (no firm column), so
 * nothing here is firm-scoped; nothing reads or orders by stock (decision 104).
 */

export interface StoreBrand {
  id: string;
  slug: string;
  name: string;
  code: string;
}

/** The brand by slug when it has at least one listed product; else null (no store). */
export async function storeBrand(tx: DealerTx, slug: string): Promise<StoreBrand | null> {
  const r = await tx.query<StoreBrand>(
    `SELECT b.id, b.slug, b.name, b.code
       FROM catalogue.brand b
      WHERE b.slug = $1
        AND EXISTS (SELECT 1 FROM catalogue.item i WHERE i.brand_id = b.id)`,
    [slug],
  );
  return r.rows[0] ?? null;
}

/**
 * Ruling 424: the catalogue's brands that have a store (items), as SAP names them, for brand
 * searches and the search panel's "HP Store" suggestions.
 */
export async function storeBrands(
  tx: DealerTx,
): Promise<{ slug: string; name: string; code: string }[]> {
  const r = await tx.query<{ slug: string; name: string; code: string }>(
    `SELECT b.slug, b.name, b.code FROM catalogue.brand b
      WHERE EXISTS (SELECT 1 FROM catalogue.item i WHERE i.brand_id = b.id)
      ORDER BY b.code`,
  );
  return r.rows;
}

/**
 * Ruling 435: every listed item's brand (as its store is named), group, category, name and specs,
 * for the search box's catalogue words. Shared catalogue: nothing firm-scoped, no price or stock.
 */
export async function phraseItems(tx: DealerTx): Promise<PhraseItem[]> {
  const r = await tx.query<{
    brand_slug: string;
    brand_name: string;
    group_name: string;
    group_slug: string;
    category: string | null;
    name: string;
    specs: unknown;
  }>(
    `SELECT b.slug AS brand_slug, b.name AS brand_name, g.name AS group_name, g.slug AS group_slug,
            COALESCE(i.category, g.category) AS category, i.name, i.specs
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      ORDER BY i.id`,
  );
  const store = new Map<string, string>();
  return r.rows.map((x) => {
    let brand = store.get(x.brand_slug);
    if (brand === undefined) {
      brand = storesOf([{ slug: x.brand_slug, name: x.brand_name }])[0]?.name ?? x.brand_name;
      store.set(x.brand_slug, brand);
    }
    return {
      brand,
      group: x.group_name,
      groupSlug: x.group_slug,
      category: x.category,
      name: x.name,
      specs: x.specs,
    };
  });
}

const CATEGORY_ORDER: readonly CategoryCode[] = ['IT', 'CE', 'SDA', 'OTHER'];

/** The categories the brand's products are in (each item's own, decision 281), in rail order. */
export async function storeCategories(tx: DealerTx, brandId: string): Promise<CategoryCode[]> {
  const r = await tx.query<{ code: CategoryCode }>(
    `SELECT DISTINCT COALESCE(i.category, g.category) AS code
       FROM catalogue.item i JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.brand_id = $1`,
    [brandId],
  );
  const have = new Set(r.rows.map((x) => x.code));
  return CATEGORY_ORDER.filter((c) => c !== 'OTHER' && have.has(c));
}

/**
 * The brand's item groups with its own product count, most first, each with the photo of the
 * brand's newest product in it that has one (null when none).
 */
export async function storeGroups(
  tx: DealerTx,
  brandId: string,
): Promise<{ slug: string; name: string; count: number; photo_id: string | null }[]> {
  const r = await tx.query<{ slug: string; name: string; count: number; photo_id: string | null }>(
    `SELECT g.slug, g.name, count(*)::int AS count,
            (SELECT p.id FROM catalogue.item n
               JOIN catalogue.photo p ON p.item_id = n.id AND p.ord = 0
              WHERE n.group_id = g.id AND n.brand_id = $1
              ORDER BY n.created_on DESC, n.id LIMIT 1) AS photo_id
       FROM catalogue.item i JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.brand_id = $1
      GROUP BY g.id
      ORDER BY count(*) DESC, g.name, g.slug
      LIMIT $2`,
    [brandId, BRAND_STORE_GROUPS_MAX],
  );
  return r.rows;
}

/** The brand's newest product photo (in the group when given), for the banner; or null. */
export async function storeNewestPhoto(
  tx: DealerTx,
  brandId: string,
  group?: string,
): Promise<string | null> {
  const r = await tx.query<{ id: string }>(
    `SELECT p.id FROM catalogue.item i
       JOIN catalogue.photo p ON p.item_id = i.id AND p.ord = 0
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.brand_id = $1 ${group === undefined ? '' : 'AND g.slug = $2'}
      ORDER BY i.created_on DESC, i.id LIMIT 1`,
    group === undefined ? [brandId] : [brandId, group],
  );
  return r.rows[0]?.id ?? null;
}

/** Ruling 423: every listed product of the brand, for the showcase, bestsellers then newest. */
export interface ShowcaseRow extends CardRow {
  group_slug: string;
  group_name: string;
  specs: unknown;
}

/** At most this many of a brand's products are read for its showcase. */
export const SHOWCASE_READ_MAX = 600;

export async function storeShowcaseRows(
  tx: DealerTx,
  brandId: string,
  today: string,
): Promise<ShowcaseRow[]> {
  const r = await tx.query<ShowcaseRow & { best_rank: number }>(
    `SELECT ${cardColumns('$2::date')}, g.slug AS group_slug, g.name AS group_name, i.specs
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
       JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.brand_id = $1
      ORDER BY ${bestsellerSql('i', '$2::date')} DESC, i.created_on DESC, i.id
      LIMIT $3`,
    [brandId, today, SHOWCASE_READ_MAX],
  );
  return r.rows;
}

/** GroNext's override of a kit's logo and slides (content.brand_art), active only; or null. */
export async function brandArtOverride(
  tx: DealerTx,
  kit: string,
): Promise<{ logo_url: string | null; slides: unknown } | null> {
  const r = await tx.query<{ logo_url: string | null; slides: unknown }>(
    'SELECT logo_url, slides FROM content.brand_art WHERE kit = $1 AND active',
    [kit],
  );
  return r.rows[0] ?? null;
}
