import { pickBoughtTogether } from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';
import { type CardRow, cardColumns } from './catalogue.repo.js';

/*
 * "Frequently bought together" (owner 23-11-2026; docs/affinity-contract.md). The pairs are
 * catalogue-wide (catalogue.item_affinity, group_affinity, group_top: codes only, no firm, no
 * RLS), so two dealers always get the same suggestions for a product. Which of them may show is
 * decided here, at read time, against the catalogue as it is now: only products in the catalogue
 * (listed, visible and, with Ruling 340, in stock), with a price, never the product itself, its
 * own bundle's add-ons or another product of its own group; the pick is shared's
 * pickBoughtTogether. Every value is a bound parameter.
 */

/** The cards to show with the product `id`: 2 or 3, best first, or none. */
export async function boughtTogether(
  tx: DealerTx,
  id: string,
  today: string,
  /** Ruling 445: bundles on (BUNDLES_ENABLED); off, no add-on is held back as "already with it". */
  bundles: boolean,
): Promise<CardRow[]> {
  const head = await tx.query<{ code: string; group_code: string }>(
    `SELECT i.code, g.code AS group_code
       FROM catalogue.item i JOIN catalogue.item_group g ON g.id = i.group_id
      WHERE i.id = $1`,
    [id],
  );
  const product = head.rows[0];
  if (product === undefined) return [];
  const itemPairs = (
    await tx.query<{ with_code: string }>(
      `SELECT with_code FROM catalogue.item_affinity WHERE item_code = $1 ORDER BY rank`,
      [product.code],
    )
  ).rows.map((r) => r.with_code);
  const groupPairs = (
    await tx.query<{ with_group: string }>(
      `SELECT with_group FROM catalogue.group_affinity WHERE group_code = $1 ORDER BY rank`,
      [product.group_code],
    )
  ).rows.map((r) => r.with_group);
  if (itemPairs.length === 0 && groupPairs.length === 0) return [];
  const groupTop = new Map<string, string[]>();
  for (const r of (
    await tx.query<{ group_code: string; item_code: string }>(
      `SELECT group_code, item_code FROM catalogue.group_top
        WHERE group_code = ANY($1::text[]) ORDER BY group_code, rank`,
      [groupPairs],
    )
  ).rows)
    groupTop.set(r.group_code, [...(groupTop.get(r.group_code) ?? []), r.item_code]);
  // The add-ons of the product's bundle live today: they come with it already.
  const addOns = new Set(
    !bundles
      ? []
      : (
          await tx.query<{ item_code: string }>(
            `SELECT a.item_code FROM catalogue.bundle b
           JOIN catalogue.bundle_add_on a ON a.bundle_id = b.id
          WHERE b.main_item_code = $1 AND b.valid_from <= $2::date
            AND (b.valid_to IS NULL OR b.valid_to >= $2::date)`,
            [product.code, today],
          )
        ).rows.map((r) => r.item_code),
  );
  const candidates = [...new Set([...itemPairs, ...[...groupTop.values()].flat()])];
  const catalogue = new Map(
    (
      await tx.query<{ code: string; group_code: string; priced: boolean }>(
        `SELECT i.code, g.code AS group_code, i.nlc_incl_gst > 0 AS priced
           FROM catalogue.item i JOIN catalogue.item_group g ON g.id = i.group_id
          WHERE i.code = ANY($1::text[])`,
        [candidates],
      )
    ).rows.map((r) => [r.code, { group: r.group_code, priced: r.priced }]),
  );
  const picked = pickBoughtTogether({
    product: { code: product.code, group: product.group_code },
    itemPairs,
    groupPairs,
    groupTop,
    catalogue,
    addOns,
  });
  if (picked.length === 0) return [];
  const rows = await tx.query<CardRow & { code: string }>(
    `SELECT ${cardColumns('$1::date')}, i.code
       FROM catalogue.item i
       JOIN catalogue.brand b ON b.id = i.brand_id
      WHERE i.code = ANY($2::text[])`,
    [today, picked],
  );
  const byCode = new Map(rows.rows.map(({ code, ...row }) => [code, row as CardRow]));
  return picked.flatMap((code) => {
    const row = byCode.get(code);
    return row === undefined ? [] : [row];
  });
}
