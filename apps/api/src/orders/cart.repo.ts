import { createHash } from 'node:crypto';
import {
  type Cart,
  type CartLine,
  type CartLineProblem,
  type CategoryCode,
  fromPaise,
  SAVED_MAX,
  istToday,
  lineTotal,
  OFFER_LIMITS,
  specValue,
  toPaise,
} from '@mygronext/shared';
import type { PickupView } from '@mygronext/shared';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { liveBundleSql, OFFERS_STALE_AFTER_MS } from '../catalogue/offers.repo.js';
import type { DealerTx } from '../scope/dealer-db.service.js';

/*
 * The server-side cart (plan 13, Rulings 242-246). One cart per person per firm, under RLS (the
 * firm is the session's, never the body's). A line holds the catalogue item CODE and the units;
 * every price is recomputed from catalogue.item at each read, never taken from the client or
 * the stored price_at_add (which only says the price changed, Ruling 245). Nothing here reads,
 * shows or filters on stock: the catalogue has no such column.
 */

/** A bundle as an order line sends it (Ruling 246): the code and its add-ons by item code. */
export interface WireBundle {
  code: string;
  addOns: { itemCode: string; name: string; units: number }[];
}

/** One cart line with everything the review, the hash and the order need. */
export interface PricedLine {
  view: CartLine;
  itemCode: string;
  category: CategoryCode;
  wireBundle: WireBundle | null;
}

export interface PricedCart {
  cartId: string | null;
  version: number;
  lines: PricedLine[];
  cart: Cart;
  /** The catalogue's as-of time (now when it never synced). */
  asOf: Date;
}

interface LineRow {
  id: string;
  item_code: string;
  units: number;
  price_at_add: string | null;
  item_id: string | null;
  name: string | null;
  brand: string | null;
  model: string | null;
  category: CategoryCode | null;
  photo_id: string | null;
  nlc: string | null;
  bundle_code: string | null;
  add_ons: { itemCode: string; name: string; units: number }[] | null;
  /** Saved for later only: the name when it was saved. */
  item_name?: string | null;
}

/** A cart or saved line joined to the catalogue now, its live bundle included (Ruling 246). */
const lineSql = (from: string, where: string, order: string, extra = '') => `
  WITH lb AS (${liveBundleSql('$2::date')})
  SELECT l.id, l.item_code, l.units, ${extra}
         i.id AS item_id, i.name, b.name AS brand, i.model,
         COALESCE(i.category, g.category) AS category,
         (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id
           ORDER BY p.ord LIMIT 1) AS photo_id,
         i.nlc_incl_gst::text AS nlc,
         CASE WHEN $3::boolean THEN bu.code END AS bundle_code,
         CASE WHEN $3::boolean AND bu.id IS NOT NULL THEN (
           SELECT json_agg(json_build_object('itemCode', a.item_code, 'name', a.name,
                                             'units', a.units) ORDER BY a.ord)
             FROM catalogue.bundle_add_on a WHERE a.bundle_id = bu.id) END AS add_ons
    FROM ${from} l
    LEFT JOIN catalogue.item i ON i.code = l.item_code
    LEFT JOIN catalogue.brand b ON b.id = i.brand_id
    LEFT JOIN catalogue.item_group g ON g.id = i.group_id
    LEFT JOIN lb ON lb.main_item_code = i.code
    LEFT JOIN catalogue.bundle bu ON bu.id = lb.id
   WHERE ${where}
   ORDER BY ${order}`;

/**
 * The catalogue state of this read: as-of time, stale prices, live offers and bundles (110,
 * 123). Ruling 445: `bundles` is BUNDLES_ENABLED; `bundlesLive` needs it on and the offers run
 * fresh.
 */
export async function catalogueState(
  tx: DealerTx,
  now: number,
  bundles: boolean,
): Promise<{
  asOf: Date;
  pricesStale: boolean;
  offersLive: boolean;
  bundles: boolean;
  bundlesLive: boolean;
  today: string;
}> {
  const r = await tx.query<{ cat: Date | null; off: Date | null }>(
    `SELECT (SELECT synced_at FROM catalogue.sync_state WHERE id) AS cat,
            (SELECT synced_at FROM catalogue.offer_sync_state WHERE id) AS off`,
  );
  const cat = r.rows[0]?.cat ?? null;
  const off = r.rows[0]?.off ?? null;
  const offersLive = off !== null && now - off.getTime() <= OFFERS_STALE_AFTER_MS;
  return {
    asOf: cat ?? new Date(now),
    pricesStale: cat === null || now - cat.getTime() > STALE_AFTER_MS,
    offersLive,
    bundles,
    bundlesLive: bundles && offersLive,
    today: istToday(new Date(now)),
  };
}

/**
 * The session person's cart in the session firm, priced now. Ruling 445: with `bundles` off
 * (BUNDLES_ENABLED) no line carries a bundle, in the answer or in what is sent: a line whose
 * product has a bundle in the catalogue goes as its plain item (as when the offers run is stale).
 */
export async function pricedCart(
  tx: DealerTx,
  personId: string,
  now: number,
  bundles: boolean,
): Promise<PricedCart> {
  const st = await catalogueState(tx, now, bundles);
  const c = await tx.query<{ id: string; version: number }>(
    'SELECT id, version FROM dealer.cart WHERE person_id = $1',
    [personId],
  );
  const head = c.rows[0];
  const rows =
    head === undefined
      ? []
      : (
          await tx.query<LineRow>(
            lineSql(
              'dealer.cart_line',
              'l.cart_id = $1',
              'l.added_at, l.id',
              'l.price_at_add::text AS price_at_add,',
            ),
            [head.id, st.today, st.bundlesLive],
          )
        ).rows;
  // Ruling 400: Saved for later, the session person's, newest first; never part of the order.
  const savedRows = (
    await tx.query<LineRow>(
      lineSql(
        'dealer.saved_line',
        'l.person_id = $1',
        `l.saved_at DESC, l.id LIMIT ${SAVED_MAX}`,
        'NULL::text AS price_at_add, l.item_name,',
      ),
      [personId, st.today, st.bundlesLive],
    )
  ).rows;
  const lines = rows.map((r) => priceLine(r, st.pricesStale, bundles));
  let total = 0n;
  let units = 0;
  for (const l of lines) {
    units += l.view.units;
    if (l.view.lineTotalInclGst !== null) total += toPaise(l.view.lineTotalInclGst);
  }
  return {
    cartId: head?.id ?? null,
    version: head?.version ?? 0,
    lines,
    asOf: st.asOf,
    cart: {
      lines: lines.map((l) => l.view),
      units,
      totalInclGst: fromPaise(total),
      ready: lines.length > 0 && lines.every((l) => l.view.problem === null),
      saved: savedRows.map((r) => priceLine(r, st.pricesStale, bundles).view),
    },
  };
}

function priceLine(r: LineRow, pricesStale: boolean, bundles: boolean): PricedLine {
  const listed = r.item_id !== null;
  const problem: CartLineProblem | null = !listed
    ? 'not_listed'
    : pricesStale
      ? 'price_held'
      : r.nlc === null || toPaise(r.nlc) === 0n
        ? 'price_on_request'
        : null;
  const unit = problem === null ? r.nlc : null;
  const addOns = (r.add_ons ?? []).slice(0, OFFER_LIMITS.addOns);
  const wireBundle =
    bundles && listed && r.bundle_code !== null && addOns.length > 0
      ? { code: r.bundle_code, addOns }
      : null;
  return {
    itemCode: r.item_code,
    category: r.category ?? 'OTHER',
    wireBundle,
    view: {
      id: r.id,
      // A line whose item left the catalogue keeps its place so the partner can remove it; it
      // carries no product page of its own (the line's id stands in for the product id).
      product: listed
        ? {
            id: r.item_id ?? r.id,
            name: r.name ?? '',
            brand: r.brand ?? '',
            model: specValue(r.model),
            category: r.category ?? 'OTHER',
            photo: r.photo_id === null ? null : { id: r.photo_id },
          }
        : {
            id: r.id,
            // A saved line keeps the name it had when it was saved (Ruling 400).
            name: r.item_name ?? 'No longer offered by GroNext',
            brand: '',
            model: null,
            category: 'OTHER',
            photo: null,
          },
      units: r.units,
      unitPriceInclGst: unit,
      lineTotalInclGst: unit === null ? null : lineTotal(unit, r.units),
      priceWas:
        unit !== null && r.price_at_add !== null && toPaise(r.price_at_add) !== toPaise(unit)
          ? fromPaise(toPaise(r.price_at_add))
          : null,
      // Ruling 445: no `bundle` key at all while bundles are off.
      ...(bundles
        ? {
            bundle:
              wireBundle === null
                ? null
                : { addOns: wireBundle.addOns.map((a) => ({ name: a.name, units: a.units })) },
          }
        : {}),
      problem,
    },
  };
}

/**
 * Ruling 248: the hash of exactly what would be sent, so a review, its code and its submit are
 * one order. Keys in a fixed order (canonical JSON); any change of the cart (its version), a
 * price, a bundle, the ship-to, the remarks or the reference gives a new hash.
 */
export function payloadHash(
  c: PricedCart,
  shipToId: string | null,
  remarks: string | null,
  partnerRef: string | null,
  /** Ruling 402: a pickup's booking and who collects; a delivery hashes exactly as before. */
  pickup: PickupView | null = null,
): string {
  const canonical = JSON.stringify({
    cartId: c.cartId,
    version: c.version,
    lines: c.lines.map((l) => ({
      itemCode: l.itemCode,
      units: l.view.units,
      unitPriceInclGst: l.view.unitPriceInclGst,
      bundleCode: l.wireBundle?.code ?? null,
      addOns:
        l.wireBundle?.addOns.map((a) => ({ itemCode: a.itemCode, name: a.name, units: a.units })) ??
        null,
    })),
    shipToId,
    remarks,
    partnerRef,
    ...(pickup === null ? {} : { pickup }),
  });
  return createHash('sha256').update(canonical).digest('hex');
}
