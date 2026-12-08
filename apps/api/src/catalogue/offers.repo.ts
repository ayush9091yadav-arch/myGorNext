import {
  type EmiType,
  OFFER_LIMITS,
  type OfferAudience,
  type OfferBenefit,
  type OfferCard,
  type OfferCategory,
  type OfferType,
  type ProductBundle,
  offerHeadline,
  groupLabel,
} from '@mygronext/shared';
import type { DealerTx } from '../scope/dealer-db.service.js';
import type { CardRow } from './catalogue.repo.js';

/*
 * Brand offers and bundles reads (plan 7, decisions 119-125). catalogue.offer* and
 * catalogue.bundle* are the same for every partner (no firm, no RLS) and join the catalogue by
 * code. Whether an offer, a line or a bundle is live is worked out here, at read time, against
 * IST today, so nothing waits for a job at midnight (decision 119). Nothing here selects stock:
 * the tables have no such column. Every value is a bound parameter; `today` is always a
 * placeholder such as `$1::date`.
 */

/** Over this, no offer and no bundle is shown anywhere (decision 123). */
export const OFFERS_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** The last good offers run, or null before the first one. */
export async function offersAsOf(tx: DealerTx): Promise<Date | null> {
  const r = await tx.query<{ synced_at: Date }>(
    'SELECT synced_at FROM catalogue.offer_sync_state WHERE id',
  );
  return r.rows[0]?.synced_at ?? null;
}

/**
 * A line this store may see: for every store (`selected_only` false) or limited to selected stores
 * that include the store of this transaction. `catalogue.store_line_ids()` answers only for the
 * transaction's own store (app.dealer_id), so no other store's code is ever read. `l` is the line
 * alias. Nothing user-supplied is in it.
 */
export const lineForStoreSql = (l = 'l'): string =>
  `(NOT ${l}.selected_only OR ${l}.id IN (SELECT catalogue.store_line_ids()))`;

/** An offer with at least one line this store may see (`o` is the offer alias). */
export const offerForStoreSql = (o = 'o'): string =>
  `EXISTS (SELECT 1 FROM catalogue.offer_line vl
            WHERE vl.offer_id = ${o}.id AND ${lineForStoreSql('vl')})`;

/**
 * (offer_id, line_id, item_id) for every live line of every live offer and each catalogue item
 * it covers (decision 121): items of the offer's brand only, then the line's listed codes, its
 * item group or the whole brand. An offer or line outside its dates covers nothing.
 */
export const coverSql = (today: string): string => `
  SELECT l.offer_id, l.id AS line_id, i.id AS item_id
    FROM catalogue.offer o
    JOIN catalogue.offer_line l ON l.offer_id = o.id
    JOIN catalogue.brand b ON b.code = o.brand_code
    JOIN catalogue.item i ON i.brand_id = b.id
    JOIN catalogue.item_group g ON g.id = i.group_id
   WHERE o.valid_from <= ${today} AND o.valid_to >= ${today}
     AND ${lineForStoreSql('l')}
     AND (l.line_from IS NULL OR (l.line_from <= ${today} AND l.line_to >= ${today}))
     AND CASE l.applies_to
           WHEN 'brand' THEN true
           WHEN 'group' THEN g.code = l.group_code
           ELSE EXISTS (SELECT 1 FROM catalogue.offer_line_item li
                         WHERE li.line_id = l.id AND li.item_code = i.code)
         END`;

/**
 * The live bundle of each main item (decision 122): in its dates (an open end = no end), the
 * latest start winning when two are live. The main item's presence in the catalogue is the
 * caller's join (an item is stored only when it may be shown at all: Ruling 280).
 *
 * Rulings 279 and 280 (owner 22-11, amend 278): a bundle is shown only when every add-on is
 * IT, CE or SDA: by the category the offers feed sent with it (Sales Connect's own derivation
 * for an order line), or, when an older feed sent none (stored null), by being a shown catalogue
 * item. Any other bundle is treated as if it did not exist.
 */
export const liveBundleSql = (today: string): string => `
  SELECT DISTINCT ON (bu.main_item_code) bu.id, bu.main_item_code, bu.valid_from
    FROM catalogue.bundle bu
   WHERE bu.valid_from <= ${today} AND (bu.valid_to IS NULL OR bu.valid_to >= ${today})
     AND NOT EXISTS (
       SELECT 1 FROM catalogue.bundle_add_on xa
         LEFT JOIN catalogue.item xi ON xi.code = xa.item_code
         LEFT JOIN catalogue.item_group xg ON xg.id = xi.group_id
        WHERE xa.bundle_id = bu.id
          AND COALESCE(xa.category, xi.category, xg.category, 'OTHER') NOT IN ('IT', 'CE', 'SDA'))
   ORDER BY bu.main_item_code, bu.valid_from DESC, bu.code`;

export interface CardExtra {
  bundle: ProductBundle | null;
  offerCount: number;
}

/**
 * The bundle and the live offer count of each card (decisions 121, 122). `bundles` false
 * (Ruling 445: BUNDLES_ENABLED off) reads no bundle at all: every card's `bundle` is null.
 */
export async function cardExtras(
  tx: DealerTx,
  itemIds: readonly string[],
  today: string,
  bundles: boolean,
): Promise<Map<string, CardExtra>> {
  const out = new Map<string, CardExtra>();
  if (itemIds.length === 0) return out;
  const ids = [...new Set(itemIds)];
  const withBundles = !bundles
    ? []
    : (
        await tx.query<{ item_id: string; add_ons: { name: string; units: number }[] }>(
          `WITH lb AS (${liveBundleSql('$1::date')})
     SELECT i.id AS item_id,
            json_agg(json_build_object('name', a.name, 'units', a.units) ORDER BY a.ord)
              AS add_ons
       FROM catalogue.item i
       JOIN lb ON lb.main_item_code = i.code
       JOIN catalogue.bundle_add_on a ON a.bundle_id = lb.id
      WHERE i.id = ANY($2::uuid[])
      GROUP BY i.id`,
          [today, ids],
        )
      ).rows;
  const counts = await tx.query<{ item_id: string; n: number }>(
    `SELECT c.item_id, count(DISTINCT c.offer_id)::int AS n
       FROM (${coverSql('$1::date')}) c
      WHERE c.item_id = ANY($2::uuid[])
      GROUP BY c.item_id`,
    [today, ids],
  );
  for (const r of withBundles)
    out.set(r.item_id, {
      bundle: { addOns: r.add_ons.slice(0, OFFER_LIMITS.addOns) },
      offerCount: 0,
    });
  for (const r of counts.rows) {
    const e = out.get(r.item_id);
    if (e) e.offerCount = r.n;
    else out.set(r.item_id, { bundle: null, offerCount: r.n });
  }
  return out;
}

/** Card rows of the products with a live bundle (the Home "Bundles" rail), newest bundle first. */
export async function bundleCards(
  tx: DealerTx,
  today: string,
  columns: (today: string) => string,
): Promise<CardRow[]> {
  const r = await tx.query<CardRow>(
    `WITH lb AS (${liveBundleSql('$1::date')})
     SELECT ${columns('$1::date')}
       FROM lb
       JOIN catalogue.item i ON i.code = lb.main_item_code
       JOIN catalogue.brand b ON b.id = i.brand_id
      ORDER BY lb.valid_from DESC, i.name, i.id
      LIMIT 20`,
    [today],
  );
  return r.rows;
}

interface OfferRow {
  id: string;
  brand_slug: string;
  brand_name: string;
  category: OfferCategory;
  title: string;
  offer_type: OfferType;
  audience: OfferAudience;
  valid_from: string;
  valid_to: string;
  partner_note: string | null;
}

interface LineRow {
  offer_id: string;
  applies_to: 'items' | 'group' | 'brand';
  group_slug: string | null;
  group_name: string | null;
  covered: number;
  upi_cashback: string | null;
  upi_note: string | null;
  card_cashback: string | null;
  card_cashback_pct: string | null;
  card_label: string | null;
  dbd_pct: string | null;
  emi_type: EmiType | null;
  emi_tenures: string | null;
  banks: string | null;
  min_bill: string | null;
  slab_cashback: string | null;
  max_amount: string | null;
  benefit_text: string | null;
  line_to: string | null;
  partner_only: boolean;
  selected_only: boolean;
}

const OFFER_COLUMNS = `
  o.id, b.slug AS brand_slug, b.name AS brand_name, o.category, o.title, o.offer_type,
  o.audience, to_char(o.valid_from, 'YYYY-MM-DD') AS valid_from,
  to_char(o.valid_to, 'YYYY-MM-DD') AS valid_to, o.partner_note`;

/** Ending soonest first, then brand, then title (decision 125); never by popularity. */
const OFFER_ORDER = 'o.valid_to, b.name, o.title, o.id';

/**
 * The live lines that cover at least one product, in their order, for these offers. With
 * `itemId`, only the lines covering that product (a product page never shows a benefit of
 * another product's line: review M2).
 */
async function liveLines(
  tx: DealerTx,
  offerIds: readonly string[],
  today: string,
  itemId?: string,
): Promise<Map<string, LineRow[]>> {
  const out = new Map<string, LineRow[]>();
  if (offerIds.length === 0) return out;
  const r = await tx.query<LineRow>(
    `WITH c AS (${coverSql('$1::date')} AND l.offer_id = ANY($2::uuid[])
                ${itemId === undefined ? '' : 'AND i.id = $3::uuid'})
     SELECT l.offer_id, l.applies_to, g.slug AS group_slug, g.name AS group_name,
            (SELECT count(DISTINCT c.item_id)::int FROM c WHERE c.line_id = l.id) AS covered,
            l.upi_cashback::text, l.upi_note, l.card_cashback::text,
            l.card_cashback_pct::text, l.card_label, l.dbd_pct::text, l.emi_type, l.emi_tenures, l.banks,
            l.min_bill::text, l.slab_cashback::text, l.max_amount::text, l.benefit_text, l.partner_only, l.selected_only,
            CASE WHEN l.line_to < o.valid_to THEN to_char(l.line_to, 'YYYY-MM-DD') END AS line_to
       FROM catalogue.offer_line l
       JOIN catalogue.offer o ON o.id = l.offer_id
       LEFT JOIN catalogue.item_group g ON l.applies_to = 'group' AND g.code = l.group_code
      WHERE l.id IN (SELECT line_id FROM c)
      ORDER BY l.offer_id, l.ord`,
    itemId === undefined ? [today, offerIds] : [today, offerIds, itemId],
  );
  for (const row of r.rows) {
    const list = out.get(row.offer_id) ?? [];
    list.push(row);
    out.set(row.offer_id, list);
  }
  return out;
}

const benefit = (l: LineRow): OfferBenefit => ({
  appliesTo:
    l.applies_to === 'items'
      ? { kind: 'items', count: l.covered }
      : l.applies_to === 'group'
        ? {
            kind: 'group',
            group: { slug: l.group_slug ?? '', name: groupLabel(l.group_name ?? '') },
          }
        : { kind: 'brand' },
  upiCashback: l.upi_cashback,
  upiNote: l.upi_note,
  cardCashback: l.card_cashback,
  cardCashbackPct: l.card_cashback_pct === null ? null : Number(l.card_cashback_pct),
  cardLabel: l.card_label,
  ...(l.dbd_pct === null ? {} : { dbdPct: Number(l.dbd_pct) }),
  emiType: l.emi_type,
  emiTenures: l.emi_tenures,
  banks: l.banks,
  minBill: l.min_bill,
  slabCashback: l.slab_cashback,
  maxAmount: l.max_amount,
  benefitText: l.benefit_text,
  validTo: l.line_to,
  ...(l.partner_only ? { partnerOnly: true as const } : {}),
  ...(l.selected_only ? { selectedOnly: true as const } : {}),
});

const card = (o: OfferRow, lines: readonly LineRow[]): OfferCard => ({
  id: o.id,
  brand: { slug: o.brand_slug, name: o.brand_name },
  category: o.category,
  title: o.title,
  type: o.offer_type,
  audience: o.audience,
  headline: offerHeadline(o.offer_type, lines.map(benefit)),
  validFrom: o.valid_from,
  validTo: o.valid_to,
});

async function cards(
  tx: DealerTx,
  rows: OfferRow[],
  today: string,
  itemId?: string,
): Promise<OfferCard[]> {
  const lines = await liveLines(
    tx,
    rows.map((o) => o.id),
    today,
    itemId,
  );
  return rows.map((o) => card(o, lines.get(o.id) ?? []));
}

/** Every live offer covering at least one product, in list order. */
async function liveOfferRows(
  tx: DealerTx,
  today: string,
  where = '',
  params: unknown[] = [],
): Promise<OfferRow[]> {
  const r = await tx.query<OfferRow>(
    `SELECT ${OFFER_COLUMNS}
       FROM catalogue.offer o
       JOIN catalogue.brand b ON b.code = o.brand_code
      WHERE o.id IN (SELECT offer_id FROM (${coverSql('$1::date')}) c) ${where}
      ORDER BY ${OFFER_ORDER}`,
    [today, ...params],
  );
  return r.rows;
}

export interface OffersList {
  offers: OfferCard[];
  brands: { slug: string; name: string; count: number }[];
  categories: { code: OfferCategory; count: number }[];
}

const CATEGORY_ORDER: readonly OfferCategory[] = ['IT', 'CE', 'SDA'];

/**
 * The Offers page: live offers in the filter (at most 200), the brands with live offers in the
 * category filter (with counts) and the categories with live offers whatever the filter.
 */
export async function offersList(
  tx: DealerTx,
  today: string,
  f: { category?: OfferCategory | undefined; brand?: string | undefined },
  /** Owner 08-12-2026: a brand login's brand codes (only their offers exist for it); null: all. */
  scope: readonly string[] | null = null,
): Promise<OffersList> {
  const all =
    scope === null
      ? await liveOfferRows(tx, today)
      : await liveOfferRows(tx, today, 'AND o.brand_code = ANY($2::text[])', [[...scope]]);
  const inCategory = all.filter((o) => f.category === undefined || o.category === f.category);
  const shown = inCategory
    .filter((o) => f.brand === undefined || o.brand_slug === f.brand)
    .slice(0, OFFER_LIMITS.list);
  const brands = new Map<string, { slug: string; name: string; count: number }>();
  for (const o of inCategory) {
    const b = brands.get(o.brand_slug) ?? { slug: o.brand_slug, name: o.brand_name, count: 0 };
    b.count++;
    brands.set(o.brand_slug, b);
  }
  return {
    offers: await cards(tx, shown, today),
    brands: [...brands.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug),
    ),
    categories: CATEGORY_ORDER.map((code) => ({
      code,
      count: all.filter((o) => o.category === code).length,
    })).filter((c) => c.count > 0),
  };
}

/** The Home rail: the first 12 live offers. */
export async function offersRail(tx: DealerTx, today: string): Promise<OfferCard[]> {
  return cards(tx, (await liveOfferRows(tx, today)).slice(0, OFFER_LIMITS.rail), today);
}

/** The live offers covering one product (at most 20). */
export async function productOffers(
  tx: DealerTx,
  itemId: string,
  today: string,
): Promise<(OfferCard & { lines: OfferBenefit[] })[]> {
  const rows = await liveOfferRows(
    tx,
    today,
    `AND o.id IN (SELECT offer_id FROM (${coverSql('$1::date')}) c2 WHERE c2.item_id = $2::uuid)`,
    [itemId],
  );
  const shown = rows.slice(0, OFFER_LIMITS.product);
  // Ruling 344: the lines covering this product, for the product page's offer cards.
  const lines = await liveLines(
    tx,
    shown.map((o) => o.id),
    today,
    itemId,
  );
  return shown.map((o) => {
    const own = lines.get(o.id) ?? [];
    return { ...card(o, own), lines: own.map(benefit) };
  });
}

export interface OfferDetail extends OfferCard {
  note: string | null;
  lines: OfferBenefit[];
  productCount: number;
}

/** One live offer, or null when it is unknown, not live or covers nothing today. */
export async function offerDetail(
  tx: DealerTx,
  id: string,
  today: string,
  /** Owner 08-12-2026: a brand login's brand codes; another brand's offer is null. */
  scope: readonly string[] | null = null,
): Promise<OfferDetail | null> {
  const [row] = await liveOfferRows(
    tx,
    today,
    'AND o.id = $2::uuid AND ($3::text[] IS NULL OR o.brand_code = ANY($3::text[]))',
    [id, scope === null ? null : [...scope]],
  );
  if (row === undefined) return null;
  const lines = (await liveLines(tx, [row.id], today)).get(row.id) ?? [];
  const n = await tx.query<{ n: number }>(
    `SELECT count(DISTINCT c.item_id)::int AS n
       FROM (${coverSql('$1::date')}) c WHERE c.offer_id = $2::uuid`,
    [today, id],
  );
  return {
    ...card(row, lines),
    note: row.partner_note,
    lines: lines.map(benefit),
    productCount: n.rows[0]?.n ?? 0,
  };
}

/** The products list filter of plan 7: by one offer, or products with a bundle / an offer. */
export interface OfferFilter {
  /** false = offers data is stale or missing: every such filter matches nothing. */
  live: boolean;
  offer?: string | undefined;
  has?: 'bundle' | 'offer' | undefined;
  /** Ruling 445: bundles are on (BUNDLES_ENABLED); otherwise `has: 'bundle'` matches nothing. */
  bundles?: boolean | undefined;
}

/**
 * The WHERE fragment for `productsPage` (`todayParam` and `add` from its Params; today is bound
 * only when a fragment reads it, as an unused parameter would be refused).
 */
export function offerFilterSql(
  f: OfferFilter,
  todayParam: () => string,
  add: (value: unknown, type: string) => string,
): string {
  if (f.offer === undefined && f.has === undefined) return '';
  if (!f.live) return 'AND false';
  if (f.has === 'bundle' && f.bundles !== true) return 'AND false';
  const today = todayParam();
  const parts: string[] = [];
  if (f.offer !== undefined)
    parts.push(
      `AND i.id IN (SELECT c.item_id FROM (${coverSql(today)}) c
                     WHERE c.offer_id = ${add(f.offer, 'uuid')})`,
    );
  if (f.has === 'offer') parts.push(`AND i.id IN (SELECT c.item_id FROM (${coverSql(today)}) c)`);
  if (f.has === 'bundle')
    parts.push(`AND i.code IN (SELECT lb.main_item_code FROM (${liveBundleSql(today)}) lb)`);
  return parts.join(' ');
}
