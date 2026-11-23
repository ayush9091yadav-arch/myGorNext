import { BRAND_STORE_GROUPS_MAX, type CategoryCode } from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';

/**
 * Brand store reads (Ruling 417). The catalogue is shared by every firm (no firm column), so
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
