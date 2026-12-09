import {
  DELIVERED_BEFORE,
  FINAL_ORDER_STATES,
  lineTotal,
  type LineOutcome,
  type OrderDetail,
  type OrderState,
  ORDER_PREVIEW_LINES,
  type OrderPreviewLine,
  type OrderSummary,
  type PickupState,
  type ScOrderState,
  CHANGE_REQUESTS_PER_ORDER,
  ORDER_LIST_DAYS,
  ORDER_LIST_MAX,
  fromPaise,
  orderRef,
  toPaise,
} from '@mygronext/shared';
import type pg from 'pg';
import type { DealerTx } from '../scope/dealer-db.service.js';

/*
 * Order reads (plan 13, Rulings 254-256). Firm-wide for Owner and Purchaser (Ruling 255), under
 * RLS. The partner sees the state, the line outcome and the invoices only: there is no column
 * for a reason, and nothing here reads stock. `not_sent` = Sales Connect refused the request
 * (the partner is told to call). Dispatched and delivered come from the linked invoices'
 * existing delivery facts, only while deliveries are on.
 */

export interface OrderRow {
  id: string;
  person_id: string;
  units: number;
  line_count: number;
  total_incl_gst: string;
  ship_to_address: string | null;
  ship_to_lines: string[];
  remarks: string | null;
  partner_ref: string | null;
  created_at: Date;
  state: ScOrderState;
  state_at: Date;
  push_state: 'pending' | 'sent' | 'refused';
  fulfilment: 'delivery' | 'pickup';
  pickup_branch: string | null;
  pickup_branch_name: string | null;
  pickup_date: string | null;
  pickup_slot: string | null;
  pickup_slot_label: string | null;
  collector_name: string | null;
  collector_phone: string | null;
  collector_vehicle: string | null;
  pickup_state: PickupState | null;
  pickup_state_at: Date | null;
}

// Owner 09-12-2026: once Sales Connect decided a line (changed / declined), the order's total and units are the
// approved ones (changed: approved units x approved price; declined: 0; others as sent). Before that, as sent.
const DECIDED = `EXISTS (SELECT 1 FROM dealer.order_line d WHERE d.order_id = o.id AND d.outcome IN ('changed', 'declined'))`;
const ORDER_COLUMNS = `o.id, o.person_id,
  CASE WHEN ${DECIDED} THEN (SELECT COALESCE(sum(CASE l.outcome WHEN 'changed' THEN COALESCE(l.approved_units, l.units)
    WHEN 'declined' THEN 0 ELSE l.units END), 0)::int FROM dealer.order_line l WHERE l.order_id = o.id)
    ELSE o.units END AS units,
  o.line_count,
  (CASE WHEN ${DECIDED} THEN (SELECT COALESCE(sum(CASE l.outcome
      WHEN 'changed' THEN COALESCE(l.approved_units, l.units) * COALESCE(l.approved_unit_price, l.unit_price_incl_gst)
      WHEN 'declined' THEN 0 ELSE l.units * l.unit_price_incl_gst END), 0)
      FROM dealer.order_line l WHERE l.order_id = o.id)
    ELSE o.total_incl_gst END)::numeric(14,2)::text AS total_incl_gst,
  o.ship_to_address, o.ship_to_lines, o.remarks, o.partner_ref, o.created_at, o.state, o.state_at,
  o.push_state, o.fulfilment, o.pickup_branch, o.pickup_branch_name,
  to_char(o.pickup_date, 'YYYY-MM-DD') AS pickup_date, o.pickup_slot, o.pickup_slot_label,
  o.collector_name, o.collector_phone, o.collector_vehicle, o.pickup_state, o.pickup_state_at`;

/** The delivery step of each order, from its invoices (all of them must have reached it). */
async function deliverySteps(
  tx: DealerTx,
  ids: readonly string[],
  today: string,
): Promise<Map<string, 'dispatched' | 'delivered'>> {
  const out = new Map<string, 'dispatched' | 'delivered'>();
  if (ids.length === 0) return out;
  const r = await tx.query<{ order_id: string; n: number; dispatched: number; delivered: number }>(
    `SELECT oi.order_id, count(*)::int AS n,
            count(*) FILTER (WHERE (s.state IS NOT NULL AND (s.state_on IS NULL OR s.state_on <= $2::date))
                                OR d.lr_number IS NOT NULL OR d.lr_date <= $2::date
                                OR (s.document_id IS NULL AND d.doc_date < '${DELIVERED_BEFORE}'::date))::int AS dispatched,
            count(*) FILTER (WHERE (s.state = 'delivered' AND s.state_on <= $2::date)
                                OR (s.document_id IS NULL AND d.doc_date < '${DELIVERED_BEFORE}'::date))::int AS delivered
       FROM dealer.order_invoice oi
       LEFT JOIN dealer.document d
         ON d.firm_id = oi.firm_id AND d.code = 'IN' AND d.number = oi.doc_num AND NOT d.cancelled
       LEFT JOIN dealer.delivery_state s ON s.document_id = d.id AND s.firm_id = d.firm_id
      WHERE oi.order_id = ANY($1::uuid[])
      GROUP BY oi.order_id`,
    [ids, today],
  );
  for (const x of r.rows) {
    if (x.n === 0) continue;
    if (x.delivered === x.n) out.set(x.order_id, 'delivered');
    else if (x.dispatched === x.n) out.set(x.order_id, 'dispatched');
  }
  return out;
}

/** The state the partner sees (Ruling 254). */
function shownState(
  o: OrderRow,
  step: 'dispatched' | 'delivered' | undefined,
  deliveries: boolean,
): OrderState {
  if (o.push_state === 'refused') return 'not_sent';
  // Ruling 402: a pickup is ready or collected once Sales Connect says so (it marks it only
  // after the order is punched); a cancelled or declined order stays so.
  if (o.fulfilment === 'pickup' && o.state !== 'cancelled' && o.state !== 'declined') {
    if (o.pickup_state === 'collected') return 'collected';
    if (o.pickup_state === 'ready') return 'ready_for_pickup';
    return o.state;
  }
  if (deliveries && o.state === 'billed' && step !== undefined) return step;
  return o.state;
}

export interface ReadOptions {
  deliveries: boolean;
  today: string;
  /** person id -> display name (read through the auth pool: portal_api has no auth.person). */
  names: (ids: string[]) => Promise<Map<string, string>>;
}

async function photosOf(tx: DealerTx, ids: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const r = await tx.query<{ order_id: string; photos: string[] }>(
    `SELECT l.order_id,
            (array_agg(p.id ORDER BY l.line_no) FILTER (WHERE p.id IS NOT NULL))[1:4] AS photos
       FROM dealer.order_line l
       LEFT JOIN catalogue.item i ON i.code = l.item_code
       LEFT JOIN LATERAL (SELECT ph.id FROM catalogue.photo ph WHERE ph.item_id = i.id
                           ORDER BY ph.ord LIMIT 1) p ON true
      WHERE l.order_id = ANY($1::uuid[])
      GROUP BY l.order_id`,
    [ids],
  );
  for (const x of r.rows) out.set(x.order_id, x.photos ?? []);
  return out;
}

/** Owner 27-11: each order's first lines by name, with the product's first photo. */
async function previewOf(
  tx: DealerTx,
  ids: readonly string[],
): Promise<Map<string, OrderPreviewLine[]>> {
  const out = new Map<string, OrderPreviewLine[]>();
  if (ids.length === 0) return out;
  const r = await tx.query<{
    order_id: string;
    item_name: string;
    brand: string;
    item_id: string | null;
    photo_id: string | null;
    units: number;
  }>(
    `SELECT l.order_id, l.item_name, l.brand, i.id AS item_id, p.id AS photo_id, l.units
       FROM dealer.order_line l
       LEFT JOIN catalogue.item i ON i.code = l.item_code
       LEFT JOIN LATERAL (SELECT ph.id FROM catalogue.photo ph WHERE ph.item_id = i.id
                           ORDER BY ph.ord LIMIT 1) p ON true
      WHERE l.order_id = ANY($1::uuid[]) AND l.line_no <= $2
      ORDER BY l.order_id, l.line_no`,
    [ids, ORDER_PREVIEW_LINES],
  );
  for (const x of r.rows) {
    const list = out.get(x.order_id) ?? [];
    if (list.length < ORDER_PREVIEW_LINES)
      list.push({
        name: x.item_name,
        brand: x.brand,
        productId: x.item_id,
        photoId: x.photo_id,
        units: x.units,
      });
    out.set(x.order_id, list);
  }
  return out;
}

function summary(
  o: OrderRow,
  state: OrderState,
  names: Map<string, string>,
  photos: Map<string, string[]>,
  preview?: Map<string, OrderPreviewLine[]>,
): OrderSummary {
  return {
    id: o.id,
    ref: orderRef(o.id),
    state,
    stateAt: (o.state_at > o.created_at ? o.state_at : o.created_at).toISOString(),
    createdAt: o.created_at.toISOString(),
    units: o.units,
    lineCount: o.line_count,
    totalInclGst: fromPaise(toPaise(o.total_incl_gst)),
    placedBy: names.get(o.person_id) ?? 'Partner',
    fulfilment: o.fulfilment,
    photos: (photos.get(o.id) ?? []).map((id) => ({ id })),
    ...(preview && { preview: preview.get(o.id) ?? [] }),
  };
}

/** The firm's newest orders (Ruling 255). */
export async function listOrders(tx: DealerTx, opt: ReadOptions): Promise<OrderSummary[]> {
  const r = await tx.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM dealer.order_request o
      WHERE o.created_at >= now() - make_interval(days => $1)
      ORDER BY o.created_at DESC, o.id LIMIT $2`,
    [ORDER_LIST_DAYS, ORDER_LIST_MAX],
  );
  const ids = r.rows.map((o) => o.id);
  const [steps, photos, names, preview] = await Promise.all([
    deliverySteps(tx, ids, opt.today),
    photosOf(tx, ids),
    opt.names([...new Set(r.rows.map((o) => o.person_id))]),
    previewOf(tx, ids),
  ]);
  return r.rows.map((o) =>
    summary(o, shownState(o, steps.get(o.id), opt.deliveries), names, photos, preview),
  );
}

/** One order of the session firm, or null (another firm's id is simply not found). */
export async function orderDetail(
  tx: DealerTx,
  id: string,
  opt: ReadOptions,
): Promise<OrderDetail | null> {
  const r = await tx.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM dealer.order_request o WHERE o.id = $1`,
    [id],
  );
  const o = r.rows[0];
  if (o === undefined) return null;
  const lines = await tx.query<{
    line_no: number;
    item_id: string | null;
    item_name: string;
    brand: string;
    units: number;
    unit: string;
    add_ons: { itemCode: string; name: string; units: number }[] | null;
    outcome: LineOutcome;
    approved_units: number | null;
    approved_unit_price: string | null;
  }>(
    `SELECT l.line_no, i.id AS item_id, l.item_name, l.brand, l.units,
            l.unit_price_incl_gst::text AS unit, l.add_ons, l.outcome, l.approved_units,
            l.approved_unit_price::text AS approved_unit_price
       FROM dealer.order_line l
       LEFT JOIN catalogue.item i ON i.code = l.item_code
      WHERE l.order_id = $1 ORDER BY l.line_no`,
    [id],
  );
  const invoices = await tx.query<{ number: string; date: string; document_id: string | null }>(
    `SELECT oi.doc_num AS number, to_char(oi.doc_date, 'YYYY-MM-DD') AS date,
            (SELECT d.id FROM dealer.document d
              WHERE d.firm_id = oi.firm_id AND d.code = 'IN' AND d.number = oi.doc_num
                AND NOT d.cancelled LIMIT 1) AS document_id
       FROM dealer.order_invoice oi WHERE oi.order_id = $1
      ORDER BY oi.doc_date, oi.doc_num LIMIT 20`,
    [id],
  );
  const requests = await tx.query<{
    id: string;
    type: 'cancel' | 'change';
    state: 'sent' | 'done' | 'declined';
    created_at: Date;
  }>(
    `SELECT id, type, state, created_at FROM dealer.order_change
      WHERE order_id = $1 ORDER BY created_at, id`,
    [id],
  );
  const history = await tx.query<{ state: ScOrderState; at: Date }>(
    `SELECT state, at FROM dealer.order_event WHERE order_id = $1 ORDER BY at, state LIMIT 12`,
    [id],
  );
  const [steps, photos, names] = await Promise.all([
    deliverySteps(tx, [id], opt.today),
    photosOf(tx, [id]),
    opt.names([o.person_id]),
  ]);
  const state = shownState(o, steps.get(id), opt.deliveries);
  const events = history.rows.map((h) => ({
    state: h.state as OrderState,
    at: h.at.toISOString(),
  }));
  if (!events.some((e) => e.state === 'received'))
    events.unshift({ state: 'received', at: o.created_at.toISOString() });
  return {
    ...summary(o, state, names, photos),
    lines: lines.rows.map((l) => ({
      lineNo: l.line_no,
      productId: l.item_id,
      itemName: l.item_name,
      brand: l.brand,
      units: l.units,
      unitPriceInclGst: fromPaise(toPaise(l.unit)),
      // Owner 09-12-2026: a changed line totals at its approved units and price; a declined one at nothing
      lineTotalInclGst:
        l.outcome === 'declined'
          ? lineTotal(fromPaise(toPaise(l.unit)), 0)
          : l.outcome === 'changed'
            ? // same rule as the order total (ORDER_COLUMNS): approved units x approved price, each falling
              // back to what was sent when Sales Connect left it empty (review 09-12 M1)
              lineTotal(
                fromPaise(toPaise(l.approved_unit_price ?? l.unit)),
                l.approved_units ?? l.units,
              )
            : lineTotal(fromPaise(toPaise(l.unit)), l.units),
      bundle:
        l.add_ons === null
          ? null
          : { addOns: l.add_ons.map((a) => ({ name: a.name, units: a.units })) },
      outcome: l.outcome,
      approvedUnits: l.approved_units,
      approvedUnitPriceInclGst:
        l.approved_unit_price === null ? null : fromPaise(toPaise(l.approved_unit_price)),
    })),
    shipTo: o.ship_to_address === null ? null : { name: o.ship_to_address, lines: o.ship_to_lines },
    pickup: pickupOf(o),
    remarks: o.remarks,
    partnerRef: o.partner_ref,
    invoices: invoices.rows.map((i) => ({
      number: i.number,
      date: i.date,
      documentId: i.document_id,
    })),
    requests: requests.rows.map((q) => ({
      id: q.id,
      type: q.type,
      state: q.state,
      createdAt: q.created_at.toISOString(),
    })),
    canRequest: canRequest(o, requests.rows.length),
    history: events.slice(0, 12),
  };
}

/** Ruling 402: the booking, who collects and where it stands; null for a delivery order. */
function pickupOf(o: OrderRow): OrderDetail['pickup'] {
  if (
    o.fulfilment !== 'pickup' ||
    o.pickup_branch === null ||
    o.pickup_date === null ||
    o.pickup_slot === null
  )
    return null;
  const anyone =
    o.collector_name !== null || o.collector_phone !== null || o.collector_vehicle !== null;
  return {
    branch: o.pickup_branch,
    branchName: o.pickup_branch_name ?? o.pickup_branch,
    date: o.pickup_date,
    slot: o.pickup_slot,
    slotLabel: o.pickup_slot_label ?? o.pickup_slot,
    collector: anyone
      ? { name: o.collector_name, phone: o.collector_phone, vehicle: o.collector_vehicle }
      : null,
    state: o.pickup_state ?? 'booked',
    stateAt: o.pickup_state_at?.toISOString() ?? null,
  };
}

/**
 * Cancel / change may be asked until fully billed (Ruling 257: a part-billed order's rest may
 * still change), at most 3 times, while GroNext has the order.
 */
export function canRequest(
  o: Pick<OrderRow, 'state' | 'push_state'>,
  requestCount: number,
): boolean {
  return (
    !(FINAL_ORDER_STATES as readonly string[]).includes(o.state) &&
    o.push_state !== 'refused' &&
    requestCount < CHANGE_REQUESTS_PER_ORDER
  );
}

/** Display names by person id, through the auth pool (ids only in, names only out). */
export async function displayNames(pool: pg.Pool, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const r = await pool.query<{ id: string; display_name: string }>(
    'SELECT id, display_name FROM auth.person WHERE id = ANY($1::uuid[])',
    [ids],
  );
  return new Map(r.rows.map((x) => [x.id, x.display_name]));
}
