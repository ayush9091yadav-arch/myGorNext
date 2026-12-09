import { z } from 'zod';
import { Money, isoDate } from './account.js';
import { withAsOf } from './asof.js';
import { CategoryCode } from './catalogue.js';
import { fromPaise, toPaise } from './money.js';
import { ProductBundle } from './offers.js';
import { Role } from './roles.js';
import { cleanIssueText } from './team.js';
import { SAVED_MAX } from './wishlist.js';
import {
  Fulfilment,
  PickupBranchCode,
  PickupChoice,
  PickupSlotCode,
  PickupState,
  PickupView,
  PICKUP_ERROR_TEXT,
} from './pickup.js';

/**
 * Ordering (plan 13, rulings 239-268; wire rules in docs/order-request-contract.md).
 *
 * A partner's order is an ORDER REQUEST: it lands in Sales Connect's Sales Order Approval, goes
 * through the normal per-category and credit approval, and is punched into SAP by people. The
 * portal never writes to SAP. Partners never see stock or availability: no shape here has a
 * stock-like key (the order count is `units`, as a bundle add-on's, so the no-stock-fields test
 * holds), a declined line reads "Declined by GroNext" and no reason is ever carried.
 */

// ---------------------------------------------------------------- limits (Rulings 243, 252)

/** Lines in one cart (Ruling 243). */
export const CART_MAX_LINES = 40;
/** Units on one line (Ruling 243): a static cap, never a stock figure. */
export const LINE_MAX_UNITS = 50;
/** Remarks: plain text, at most this many characters after cleaning (Ruling 249). */
export const REMARKS_MAX = 300;
/** The partner's own reference (their PO number), optional (Ruling 249). */
export const PARTNER_REF_RE = /^[A-Za-z0-9][A-Za-z0-9 /._-]{0,29}$/;
/** Orders one person may send in an IST day (Ruling 252). */
export const ORDERS_PER_PERSON_PER_DAY = 20;
/** Change or cancel requests on one order (Ruling 257). */
export const CHANGE_REQUESTS_PER_ORDER = 3;
/** Orders listed for the partner: the newest 50 of 180 days (Ruling 255). */
export const ORDER_LIST_MAX = 50;
export const ORDER_LIST_DAYS = 180;

/**
 * Value limits the API is configured with (rupees). Placing an order never asks for a code
 * (the owner's ruling of 23-11-2026 undid Ruling 250).
 */
export interface OrderLimits {
  /** One order may not be worth more (Ruling 252). */
  maxOrderInr: number;
  /** A firm's orders of one IST day may not be worth more together (Ruling 252). */
  maxDayInr: number;
}
export const DEFAULT_ORDER_LIMITS: OrderLimits = {
  maxOrderInr: 1_000_000,
  maxDayInr: 2_000_000,
};

// ---------------------------------------------------------------- the cart (Rulings 242-246)

const Units = z.number().int().min(1).max(LINE_MAX_UNITS);

/** Why a cart line cannot be sent as it is. */
export const CartLineProblem = z.enum([
  /** The product left the catalogue or is no longer shown (Ruling 280); never a stock word. */
  'not_listed',
  /** NLC 0: the partner calls for a price (Ruling 244). */
  'price_on_request',
  /** The catalogue is over 24 hours old (Ruling 110): prices are being updated. */
  'price_held',
]);
export type CartLineProblem = z.infer<typeof CartLineProblem>;

export const CartProduct = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  brand: z.string(),
  model: z.string().nullable(),
  category: CategoryCode,
  photo: z.strictObject({ id: z.uuid() }).nullable(),
});
export type CartProduct = z.infer<typeof CartProduct>;

export const CartLine = z.strictObject({
  id: z.uuid(),
  product: CartProduct,
  units: Units,
  /** GST-inclusive unit price now (the main item's NLC; a bundle's price is the same). */
  unitPriceInclGst: Money.nullable(),
  lineTotalInclGst: Money.nullable(),
  /** The unit price when it was added, when it differs from today's (Ruling 245). */
  priceWas: Money.nullable(),
  /**
   * The product's live bundle: the line goes as the bundle (Ruling 246). Ruling 445: absent
   * while bundles are off; the line then goes as its plain item.
   */
  bundle: ProductBundle.nullable().optional(),
  problem: CartLineProblem.nullable(),
});
export type CartLine = z.infer<typeof CartLine>;

export const Cart = z.strictObject({
  lines: z.array(CartLine).max(CART_MAX_LINES),
  /** Units over every line (the badge). */
  units: z.number().int().nonnegative(),
  /** The GST-inclusive total of the lines that have a price. */
  totalInclGst: Money,
  /** True when no line has a problem and there is at least one line. */
  ready: z.boolean(),
  /**
   * Ruling 400: "Saved for later", under the cart; never part of an order, its units or its
   * total. A line keeps its units; one whose product left the catalogue is `not_listed`.
   */
  saved: z.array(CartLine).max(SAVED_MAX),
});
export type Cart = z.infer<typeof Cart>;
export const CartResponse = withAsOf(Cart);
export type CartResponse = z.infer<typeof CartResponse>;

/** `POST /v1/cart/lines`: adds the product, or raises its line by `units` (capped). */
/**
 * `opId` (deep review 09-12-2026, F4): the app's own id for this add. The API applies an add
 * with an id it has already applied (same person, within 48 hours) once only, so an add sent
 * again after its answer was lost does not double the units. Optional: older apps send none.
 */
export const CartAdd = z.strictObject({
  productId: z.uuid(),
  units: Units.default(1),
  opId: z.uuid().optional(),
});
export type CartAdd = z.infer<typeof CartAdd>;
/** `PATCH /v1/cart/lines/:id`. */
export const CartSetUnits = z.strictObject({ units: Units });
export type CartSetUnits = z.infer<typeof CartSetUnits>;
/**
 * `POST /v1/cart/buy-again`: the lines of one of the firm's earlier orders (Ruling 258), one
 * line of it (`lineNo`), or the lines of one of its invoices (Ruling 406).
 */
export const BuyAgain = z.union([
  z.strictObject({
    orderId: z.uuid(),
    lineNo: z.number().int().min(1).max(CART_MAX_LINES).optional(),
  }),
  z.strictObject({ documentId: z.uuid() }),
]);
export type BuyAgain = z.infer<typeof BuyAgain>;
export const BuyAgainResponse = withAsOf(
  Cart.extend({ added: z.number().int().nonnegative(), skipped: z.number().int().nonnegative() }),
);
export type BuyAgainResponse = z.infer<typeof BuyAgainResponse>;

// ---------------------------------------------------------------- ship-to (Ruling 247)

/**
 * Lines of one ship-to address (Ruling 341): Address2, Address3, Street, Block, Building,
 * "City – PIN", state; the sync drops empty ones.
 */
export const SHIP_TO_MAX_LINES = 7;

/**
 * The address's name as a partner reads it (Ruling 341). Display only: an order still names
 * the address by its exact SAP name. "Ship To-VIP Road," reads "VIP Road"; the plain
 * "Ship To" reads "Main address".
 */
export function shipToLabel(name: string): string {
  const rest = name
    .trim()
    .replace(/^ship\s*to\b[\s:-]*/iu, '')
    .replace(/[\s,;:-]+$/u, '');
  return rest === '' ? 'Main address' : rest;
}

/** One SAP ship-to address of the firm (OCRD/CRD1, AdresType 'S'), as SAP holds it. */
export const ShipTo = z.strictObject({
  id: z.uuid(),
  /** CRD1.Address, the address's name in SAP (what Sales Connect maps back to). */
  name: z.string().min(1).max(50),
  lines: z.array(z.string().min(1).max(100)).max(SHIP_TO_MAX_LINES),
  isDefault: z.boolean(),
});
export type ShipTo = z.infer<typeof ShipTo>;
export const ShipToResponse = withAsOf(z.strictObject({ items: z.array(ShipTo).max(50) }));
export type ShipToResponse = z.infer<typeof ShipToResponse>;

// ---------------------------------------------------------------- review and submit (248-253)

const Remarks = z.string().max(REMARKS_MAX * 4);
const PartnerRef = z.string().max(60);

/** `POST /v1/orders/review`: what the partner is about to send. */
export const OrderReviewBody = z.strictObject({
  /** Delivery (the default, as before Ruling 402): the firm's ship-to address. */
  shipToId: z.uuid().optional(),
  remarks: Remarks.optional(),
  partnerRef: PartnerRef.optional(),
  /** Ruling 402: "delivery" (default) or "pickup" with `pickup`. */
  fulfilment: Fulfilment.optional(),
  pickup: PickupChoice.optional(),
});
export type OrderReviewBody = z.infer<typeof OrderReviewBody>;

/** Why the review asks for a code (Ruling 297). */
export const OrderReview = z.strictObject({
  lines: z.array(CartLine).max(CART_MAX_LINES),
  units: z.number().int().nonnegative(),
  totalInclGst: Money,
  /** Ruling 402: how the partner gets it. Delivery has `shipTo`, pickup has `pickup`. */
  fulfilment: Fulfilment.default('delivery'),
  shipTo: ShipTo.nullable(),
  pickup: PickupView.nullable().default(null),
  remarks: z.string().nullable(),
  partnerRef: z.string().nullable(),
  /** The server's hash of exactly this order; echoed back on the submit. */
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type OrderReview = z.infer<typeof OrderReview>;

export const OrderReviewResponse = withAsOf(OrderReview);
export type OrderReviewResponse = z.infer<typeof OrderReviewResponse>;

/** `POST /v1/orders`. */
export const OrderSubmit = OrderReviewBody.extend({
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
  /**
   * The store whose cart was reviewed (optional; older apps do not send it). When it is not the
   * session's store (switched in another tab or on another phone of the same login), the submit
   * answers 409 `store_changed` and nothing is stored.
   */
  firmId: z.uuid().optional(),
});
export type OrderSubmit = z.infer<typeof OrderSubmit>;

// ---------------------------------------------------------------- the order (Rulings 254-256)

/**
 * What the partner sees (Ruling 254). `dispatched` and `delivered` only while deliveries are on;
 * `not_sent` when Sales Connect never took it (the partner is told to call).
 */
export const OrderState = z.enum([
  'received',
  'part_approved',
  'approved',
  'confirmed',
  'on_hold',
  'part_billed',
  'billed',
  'dispatched',
  'delivered',
  'ready_for_pickup',
  'collected',
  'cancelled',
  'declined',
  'not_sent',
]);
export type OrderState = z.infer<typeof OrderState>;

export const ORDER_STATE_LABELS: Readonly<Record<OrderState, string>> = {
  received: 'Received',
  // UX review 09-12-2026, H4: "Partially approved" read as "some items approved"; the state is
  // the approval chain part-way (internal name part_approved is kept).
  part_approved: 'Being approved',
  approved: 'Approved',
  confirmed: 'Order confirmed',
  on_hold: 'On hold',
  part_billed: 'Billed in part',
  billed: 'Billed',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  ready_for_pickup: 'Ready for pickup',
  collected: 'Collected',
  cancelled: 'Cancelled',
  declined: 'Declined by GroNext',
  not_sent: 'Not received by GroNext',
};

/** One fixed line per state; never a reason (Ruling 254). */
export const ORDER_STATE_NOTES: Readonly<Record<OrderState, string>> = {
  received: 'GroNext has your order request. GroNext team will confirm it.',
  part_approved: "Some approvals are done. We'll update you soon.",
  approved: 'GroNext approved your order request.',
  confirmed: 'Your order is confirmed. Billing comes next.',
  on_hold: 'GroNext team will call you about this order.',
  part_billed: 'Part of this order is billed.',
  billed: 'This order is billed.',
  dispatched: 'This order is dispatched.',
  delivered: 'This order is delivered.',
  ready_for_pickup: 'Your order is ready. Collect it at the branch on the day you chose.',
  collected: 'You collected this order.',
  cancelled: 'This order request is cancelled.',
  declined: 'GroNext could not take this order request. GroNext team will call you.',
  not_sent: 'GroNext did not receive this order request. Please contact GroNext team.',
};

/** States after which nothing changes except deliveries. */
export const FINAL_ORDER_STATES: readonly OrderState[] = ['billed', 'cancelled', 'declined'];

/** Whether a shown state is the end of the road (no "updates can take minutes" line). */
const SHOWN_FINAL: readonly OrderState[] = [...FINAL_ORDER_STATES, 'delivered', 'collected'];

/**
 * Review P1 point 49: the states of an order once it is billed (wholly), and every state after
 * billing. Only then does the order page offer "Buy all again" (one white button at the foot).
 */
export const BILLED_ORDER_STATES: readonly OrderState[] = [
  'billed',
  'dispatched',
  'delivered',
  'ready_for_pickup',
  'collected',
];
export const orderBilled = (s: OrderState): boolean => BILLED_ORDER_STATES.includes(s);

/**
 * UX review 09-12-2026, H5: "Buy again" on an orders-list row only once the order is done with:
 * billed (and on: dispatched, delivered, ready, collected), cancelled, declined or never received.
 * An order still being approved, on hold or billed in part shows none (a second order of the same
 * goods is easy to place by mistake there).
 */
export const buyAgainOnRow = (s: OrderState): boolean =>
  orderBilled(s) || s === 'cancelled' || s === 'declined' || s === 'not_sent';

/** How often the worker asks Sales Connect where open orders stand (Rulings 256, 302). */
export const ORDER_STATUS_PULL_MINUTES = 5;

/**
 * Ruling 302: said under an open order's state, so a partner who hears "approved" on a call
 * knows the page follows within minutes. Not shown on a final or a not-received order.
 */
export const ORDER_STATUS_DELAY_NOTE = `Updates from GroNext can take up to ${ORDER_STATUS_PULL_MINUTES} minutes to show here.`;

/** Whether the status-delay line belongs under this state. */
export const orderStillMoving = (s: OrderState): boolean =>
  !SHOWN_FINAL.includes(s) && s !== 'not_sent';

/**
 * The chip colour of each state (Ruling 397): grey while it waits, amber for part-way or on
 * hold, green once approved, green with a check once billed, red when GroNext declined it.
 */
export type OrderTone = 'grey' | 'amber' | 'green' | 'billed' | 'red';
export const ORDER_STATE_TONE: Readonly<Record<OrderState, OrderTone>> = {
  received: 'grey',
  part_approved: 'amber',
  approved: 'green',
  confirmed: 'green',
  on_hold: 'amber',
  part_billed: 'billed',
  billed: 'billed',
  dispatched: 'billed',
  delivered: 'billed',
  ready_for_pickup: 'green',
  collected: 'billed',
  cancelled: 'grey',
  declined: 'red',
  not_sent: 'red',
};

/** The tracker's main steps, in order (Ruling 397); Delivered only while deliveries are on. */
export const ORDER_STEPS = ['received', 'approved', 'confirmed', 'billed', 'delivered'] as const;
/** Ruling 402: a self-pickup order ends Ready for pickup -> Collected instead of Delivered. */
export const PICKUP_ORDER_STEPS = [
  'received',
  'approved',
  'confirmed',
  'billed',
  'ready',
  'collected',
] as const;
export type OrderStepKey = (typeof ORDER_STEPS)[number] | (typeof PICKUP_ORDER_STEPS)[number];

const STEP_LABELS: Readonly<Record<OrderStepKey, string>> = {
  received: 'Received',
  approved: 'Approved',
  confirmed: 'Order confirmed',
  billed: 'Billed',
  delivered: 'Delivered',
  ready: 'Ready for pickup',
  collected: 'Collected',
};

/** One step of the tracker. `part`: under way (amber); `stop`: the order ended there. */
export interface OrderTrackerStep {
  key: OrderStepKey | 'ended';
  label: string;
  status: 'done' | 'part' | 'todo' | 'stop';
  /** When the step was reached (from the order's history), or null. */
  at: string | null;
}

/** Where each state stands on the steps: the step index and whether that step is done. */
const STATE_STEP: Readonly<
  Partial<Record<OrderState, { i: number; done: boolean; label?: string }>>
> = {
  received: { i: 0, done: true },
  part_approved: { i: 1, done: false, label: 'Being approved' },
  on_hold: { i: 1, done: false, label: 'On hold' },
  approved: { i: 1, done: true },
  confirmed: { i: 2, done: true },
  part_billed: { i: 3, done: false, label: 'Billed in part' },
  billed: { i: 3, done: true },
  dispatched: { i: 4, done: false, label: 'Dispatched' },
  delivered: { i: 4, done: true },
  ready_for_pickup: { i: 4, done: true },
  collected: { i: 5, done: true },
};

/** The history states that date each step (the latest one wins). */
const STEP_DATED_BY: Readonly<Record<OrderStepKey, readonly OrderState[]>> = {
  received: ['received'],
  approved: ['approved', 'part_approved', 'on_hold'],
  confirmed: ['confirmed'],
  billed: ['billed', 'part_billed'],
  delivered: ['delivered', 'dispatched'],
  ready: ['ready_for_pickup'],
  collected: ['collected'],
};

/**
 * The Amazon-like tracker of an order (Ruling 397): Received → Approved → Order confirmed →
 * Billed → Delivered, every step shown, done ones dated. A part-way state ("Partially
 * approved", "On hold", "Billed in part", "Dispatched") is the label of the step it is on, with
 * no detail under it: which approval is pending is never shown (owner, 23-11-2026). A declined
 * or cancelled order ends with that step after the ones it reached. A not-received order has no
 * tracker.
 */
export function orderTracker(
  o: {
    state: OrderState;
    createdAt: string;
    history: readonly { state: OrderState; at: string }[];
    /** Ruling 402: a pickup order's last steps are Ready for pickup and Collected. */
    fulfilment?: 'delivery' | 'pickup';
  },
  deliveries: boolean,
): OrderTrackerStep[] {
  if (o.state === 'not_sent') return [];
  const keys: readonly OrderStepKey[] =
    o.fulfilment === 'pickup'
      ? PICKUP_ORDER_STEPS
      : ORDER_STEPS.filter((k) => k !== 'delivered' || deliveries);
  const latest = (states: readonly OrderState[]): string | null => {
    let at: string | null = null;
    for (const h of o.history)
      if (states.includes(h.state) && (at === null || h.at > at)) at = h.at;
    return at;
  };
  const dateOf = (k: OrderStepKey): string | null =>
    latest(STEP_DATED_BY[k]) ?? (k === 'received' ? o.createdAt : null);
  if (o.state === 'declined' || o.state === 'cancelled') {
    // the steps it reached, then where it ended
    let reached = 0;
    for (const h of o.history) {
      const s = STATE_STEP[h.state];
      if (s?.done && s.i > reached) reached = s.i;
    }
    const steps: OrderTrackerStep[] = keys
      .slice(0, reached + 1)
      .map((k) => ({ key: k, label: STEP_LABELS[k], status: 'done', at: dateOf(k) }));
    steps.push({
      key: 'ended',
      label: ORDER_STATE_LABELS[o.state],
      status: 'stop',
      at: latest([o.state]),
    });
    return steps;
  }
  const where = STATE_STEP[o.state] ?? { i: 0, done: true };
  return keys.map((k, i): OrderTrackerStep => {
    if (i < where.i || (i === where.i && where.done))
      return { key: k, label: STEP_LABELS[k], status: 'done', at: dateOf(k) };
    if (i === where.i)
      return {
        key: k,
        label: where.label ?? STEP_LABELS[k],
        status: 'part',
        at: latest([o.state]),
      };
    return { key: k, label: STEP_LABELS[k], status: 'todo', at: null };
  });
}

export const LineOutcome = z.enum(['pending', 'accepted', 'changed', 'declined']);
export type LineOutcome = z.infer<typeof LineOutcome>;
export const LINE_OUTCOME_LABELS: Readonly<Record<LineOutcome, string | null>> = {
  pending: null,
  accepted: null,
  changed: 'Changed at approval',
  declined: 'Declined by GroNext',
};

export const OrderLine = z.strictObject({
  lineNo: z.number().int().min(1).max(CART_MAX_LINES),
  productId: z.uuid().nullable(),
  itemName: z.string(),
  brand: z.string(),
  units: Units,
  unitPriceInclGst: Money,
  lineTotalInclGst: Money,
  bundle: ProductBundle.nullable(),
  outcome: LineOutcome,
  approvedUnits: z.number().int().min(0).max(LINE_MAX_UNITS).nullable(),
  approvedUnitPriceInclGst: Money.nullable(),
});
export type OrderLine = z.infer<typeof OrderLine>;

export const OrderInvoice = z.strictObject({
  number: z.string(),
  date: isoDate,
  /** The document in Documents, once the account sync has it. */
  documentId: z.uuid().nullable(),
});

export const ChangeRequestType = z.enum(['cancel', 'change']);
export type ChangeRequestType = z.infer<typeof ChangeRequestType>;
export const ChangeRequestState = z.enum(['sent', 'done', 'declined']);
export type ChangeRequestState = z.infer<typeof ChangeRequestState>;
export const CHANGE_REQUEST_LABELS: Readonly<Record<ChangeRequestType, string>> = {
  cancel: 'Cancel requested',
  change: 'Change requested',
};

/** Owner 27-11: how many lines an order row in the list shows by name. */
export const ORDER_PREVIEW_LINES = 3;
export const OrderPreviewLine = z.strictObject({
  name: z.string(),
  brand: z.string(),
  productId: z.uuid().nullable(),
  photoId: z.uuid().nullable(),
  units: z.number().int().nonnegative(),
});
export type OrderPreviewLine = z.infer<typeof OrderPreviewLine>;

export const OrderSummary = z.strictObject({
  id: z.uuid(),
  ref: z.string().regex(/^MG-[0-9A-F]{8}$/),
  state: OrderState,
  stateAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  units: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  totalInclGst: Money,
  placedBy: z.string(),
  /** Ruling 402: delivery or self-pickup (an answer from before it: delivery). */
  fulfilment: Fulfilment.default('delivery'),
  /** Up to 4 photos for the list row. */
  photos: z.array(z.strictObject({ id: z.uuid() })).max(4),
  /**
   * Owner 27-11 ("looks empty"): the first lines as the list shows them, Amazon's "Your Orders"
   * (photo and name per item). Names and photos only, never a price. Optional: an older API
   * sends none and the row keeps its first photo.
   */
  preview: z.array(OrderPreviewLine).max(ORDER_PREVIEW_LINES).optional(),
});
export type OrderSummary = z.infer<typeof OrderSummary>;

export const OrderDetail = OrderSummary.extend({
  lines: z.array(OrderLine).max(CART_MAX_LINES),
  /** Delivery: where to. Null for a self-pickup order. */
  shipTo: z
    .strictObject({ name: z.string(), lines: z.array(z.string()).max(SHIP_TO_MAX_LINES) })
    .nullable(),
  /** Ruling 402: the pickup booking and where it stands (Sales Connect's), or null. */
  pickup: PickupView.extend({ state: PickupState, stateAt: z.iso.datetime().nullable() })
    .nullable()
    .default(null),
  remarks: z.string().nullable(),
  partnerRef: z.string().nullable(),
  invoices: z.array(OrderInvoice).max(20),
  requests: z
    .array(
      z.strictObject({
        id: z.uuid(),
        type: ChangeRequestType,
        state: ChangeRequestState,
        createdAt: z.iso.datetime(),
      }),
    )
    .max(CHANGE_REQUESTS_PER_ORDER),
  /** Cancel / change may still be asked (until billed, Ruling 257). */
  canRequest: z.boolean(),
  /** The past steps with their times (no future step is shown). */
  history: z.array(z.strictObject({ state: OrderState, at: z.iso.datetime() })).max(12),
});
export type OrderDetail = z.infer<typeof OrderDetail>;

export const OrderResponse = withAsOf(OrderDetail);
export type OrderResponse = z.infer<typeof OrderResponse>;
export const OrdersResponse = withAsOf(
  z.strictObject({ items: z.array(OrderSummary).max(ORDER_LIST_MAX) }),
);
export type OrdersResponse = z.infer<typeof OrdersResponse>;

/** `POST /v1/orders/:id/requests` (Ruling 257). */
export const ChangeRequestBody = z.strictObject({
  type: ChangeRequestType,
  text: z
    .string()
    .max(REMARKS_MAX * 4)
    .optional(),
});
export type ChangeRequestBody = z.infer<typeof ChangeRequestBody>;

/** "MG-1A2B3C4D": the reference a partner can quote on a call. */
export const orderRef = (id: string): string => `MG-${id.slice(0, 8).toUpperCase()}`;

// ---------------------------------------------------------------- text helpers

/** Remarks and change-request text: plain text, cleaned as a report's text (Ruling 249). */
export const cleanRemarks = (s: string): string => cleanIssueText(s);

export function remarksProblem(cleaned: string): 'too_long' | null {
  return [...cleaned].length > REMARKS_MAX ? 'too_long' : null;
}

/** The partner's reference: trimmed, spaces collapsed; null when empty. */
export function cleanPartnerRef(s: string | undefined): string | null {
  const v = (s ?? '').replace(/\s+/g, ' ').trim();
  return v === '' ? null : v;
}

/** Units × unit price, in money. */
export const lineTotal = (unit: Money, units: number): Money =>
  fromPaise(toPaise(unit) * BigInt(units));

/** The words of an order error code, shared by the web and the app. */
export function orderErrorText(code: string | undefined): string {
  switch (code) {
    case 'cart_changed':
      return 'Your cart changed. Please check it again before you send it.';
    case 'store_changed':
      return 'You switched to another store. Open the cart again to check what will be sent for this store.';
    case 'cart_not_ready':
      return 'Some lines cannot be sent. Remove them or contact GroNext team.';
    case 'cart_empty':
      return 'Your cart is empty.';
    case 'price_on_request':
      return 'This product is price on request. Please contact GroNext team.';
    case 'cart_full':
      return `A cart holds at most ${CART_MAX_LINES} products.`;
    case 'saved_full':
      return `Saved for later holds at most ${SAVED_MAX} products. Delete some to save more.`;
    case 'not_listed':
      return 'No longer offered by GroNext.';
    case 'order_value_limit':
      return 'This order is above the value one order can have. Please split it or contact GroNext team.';
    case 'order_day_limit':
      return "Today's orders for your store have reached the day's value limit. Please contact GroNext team.";
    case 'order_count_limit':
      return 'You have sent as many orders as we can take today. Please contact GroNext team.';
    case 'ship_to_unknown':
      return 'Choose a delivery address.';
    case 'pickup_needed':
    case 'pickup_branch':
    case 'pickup_date':
    case 'pickup_slot':
    case 'pickup_collector':
      return PICKUP_ERROR_TEXT[code];
    case 'remarks_too_long':
      return `Please keep remarks under ${REMARKS_MAX} characters.`;
    case 'partner_ref_invalid':
      return 'Your reference can use letters, numbers, spaces and / . _ - (up to 30).';
    case 'request_limit':
      return 'You cannot send more requests for this order. Please contact GroNext team.';
    case 'request_closed':
      return 'This order is billed. Please contact GroNext team.';
    case 'request_text':
      return 'Please say what to change (10 to 300 characters).';
    // Deep review 09-12-2026 (notes): their own words, not "That did not go through".
    case 'rate_limited':
      return 'Too many tries in a short time. Please wait a minute and try again.';
    case 'firm_switched':
      return 'You switched to another store. Open this again to see that store.';
    default:
      return 'That did not go through. Try again.';
  }
}

// ---------------------------------------------------------------- the wire (contract v1)

const CardCode = z.string().min(1).max(32);
const Person = z.strictObject({
  /** The Sales Connect Partner User name (provisioning `personRef`), or null. */
  ref: z.string().min(1).max(64).nullable(),
  name: z.string().min(1).max(200),
  role: Role,
});
const WireMoney = z.string().regex(/^\d{1,12}\.\d{2}$/);

const pushHead = {
  kind: z.literal('order_request'),
  id: z.uuid(),
  ref: z.string().regex(/^MG-[0-9A-F]{8}$/),
  channel: z.literal('myGroNext'),
  firm: CardCode,
  placedBy: Person,
  createdAt: z.iso.datetime(),
  confirmedByCode: z.boolean(),
};
const pushTail = {
  partnerRef: z.string().min(1).max(30).nullable(),
  remarks: z
    .string()
    .min(1)
    .max(REMARKS_MAX * 2)
    .nullable(),
  lines: z
    .array(
      z.strictObject({
        lineNo: z.number().int().min(1).max(CART_MAX_LINES),
        kind: z.enum(['item', 'bundle']),
        itemCode: z.string().min(1).max(64),
        itemName: z.string().min(1).max(200),
        category: CategoryCode,
        units: Units,
        unitPriceInclGst: WireMoney,
        bundle: z
          .strictObject({
            code: z.string().min(1).max(64),
            addOns: z
              .array(
                z.strictObject({
                  itemCode: z.string().min(1).max(64),
                  name: z.string().min(1).max(200),
                  units: z.number().int().min(1).max(20),
                }),
              )
              .min(1)
              .max(5),
          })
          .nullable(),
      }),
    )
    .min(1)
    .max(CART_MAX_LINES),
  totalInclGst: WireMoney,
};
const WireShipTo = z.strictObject({ sapAddress: z.string().min(1).max(50) });

/** The pickup booking on the wire (contract v2, Ruling 402). */
export const WirePickup = z.strictObject({
  branch: PickupBranchCode,
  date: isoDate,
  slot: PickupSlotCode,
  collector: z
    .strictObject({
      name: z.string().min(1).max(60).nullable(),
      phone: z
        .string()
        .regex(/^[6-9]\d{9}$/)
        .nullable(),
      vehicle: z
        .string()
        .regex(/^[A-Z0-9 -]{4,15}$/)
        .nullable(),
    })
    .refine((c) => c.name !== null || c.phone !== null || c.vehicle !== null)
    .nullable(),
});
export type WirePickup = z.infer<typeof WirePickup>;

/**
 * One order request, portal-core -> Sales Connect (contract section 3). A delivery order is v1,
 * byte for byte as before Ruling 402; a self-pickup order is v2: `fulfilment: "pickup"`,
 * `shipTo: null` and the `pickup` booking. Key order is the wire order (the golden vector).
 */
export const OrderRequestPushV1 = z.strictObject({
  v: z.literal(1),
  ...pushHead,
  fulfilment: z.literal('delivery'),
  shipTo: WireShipTo,
  ...pushTail,
});
export const OrderRequestPushV2 = z.strictObject({
  v: z.literal(2),
  ...pushHead,
  fulfilment: z.literal('pickup'),
  shipTo: z.null(),
  pickup: WirePickup,
  ...pushTail,
});
export const OrderRequestPush = z.discriminatedUnion('v', [OrderRequestPushV1, OrderRequestPushV2]);
export type OrderRequestPush = z.infer<typeof OrderRequestPush>;

/** A cancel or change request on an order, portal-core -> Sales Connect (contract 3). */
export const OrderChangePush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_change'),
  id: z.uuid(),
  orderId: z.uuid(),
  firm: CardCode,
  placedBy: Person,
  type: ChangeRequestType,
  text: z
    .string()
    .min(1)
    .max(REMARKS_MAX * 2)
    .nullable(),
  createdAt: z.iso.datetime(),
});
export type OrderChangePush = z.infer<typeof OrderChangePush>;

/** Sales Connect's signed answer to either push (200 or 409, same id). */
export const OrderPushAck = z.strictObject({
  v: z.literal(1),
  kind: z.enum(['order_ack', 'order_change_ack']),
  id: z.uuid(),
  name: z.string().min(1).max(64),
});
export type OrderPushAck = z.infer<typeof OrderPushAck>;

/** The status pull: portal-core asks for these orders (contract section 4). */
export const ORDER_STATUS_BATCH = 100;
export const OrderStatusRequest = z.strictObject({
  /** The highest answer version the portal reads (3 since Ruling 402); Sales Connect answers in it. */
  v: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  kind: z.literal('order_status_request'),
  ids: z.array(z.uuid()).min(1).max(ORDER_STATUS_BATCH),
});
export type OrderStatusRequest = z.infer<typeof OrderStatusRequest>;

/** The states of a contract v1 answer. */
export const ScOrderStateV1 = z.enum([
  'received',
  'approved',
  'on_hold',
  'part_billed',
  'billed',
  'cancelled',
  'declined',
]);
/**
 * The states Sales Connect reports (contract v2, Ruling 397: v1 plus `part_approved` and
 * `confirmed`, no detail); the portal adds dispatched, delivered and not_sent.
 */
export const ScOrderState = z.enum([...ScOrderStateV1.options, 'part_approved', 'confirmed']);
export type ScOrderState = z.infer<typeof ScOrderState>;

const statusFields = <S extends z.ZodType<ScOrderState>>(state: S) => ({
  id: z.uuid(),
  firm: CardCode,
  state,
  stateAt: z.iso.datetime(),
  lines: z
    .array(
      z.strictObject({
        lineNo: z.number().int().min(1).max(CART_MAX_LINES),
        outcome: LineOutcome,
        approvedUnits: z.number().int().min(0).max(LINE_MAX_UNITS).nullable(),
        approvedUnitPriceInclGst: WireMoney.nullable(),
      }),
    )
    .max(CART_MAX_LINES),
  invoices: z
    .array(z.strictObject({ docNum: z.string().regex(/^[0-9]{1,12}$/), docDate: isoDate }))
    .max(20),
  changes: z
    .array(z.strictObject({ id: z.uuid(), state: z.enum(['open', 'done', 'declined']) }))
    .max(CHANGE_REQUESTS_PER_ORDER),
});
const statusEntry = <S extends z.ZodType<ScOrderState>>(state: S) =>
  z.strictObject(statusFields(state));

/**
 * v3 (Ruling 402): where a self-pickup stands, as Sales Connect holds it now (the branch may
 * move the booking); null for a delivery order. No person, no reason.
 */
export const WirePickupStatus = z.strictObject({
  state: PickupState,
  at: z.iso.datetime().nullable(),
  branch: PickupBranchCode,
  date: isoDate,
  slot: PickupSlotCode,
});
export type WirePickupStatus = z.infer<typeof WirePickupStatus>;

export const OrderStatusEntry = z.strictObject({
  ...statusFields(ScOrderState),
  /** v3 only: a v1/v2 answer has no such key (read as undefined). */
  pickup: WirePickupStatus.nullable().optional(),
});
export type OrderStatusEntry = z.infer<typeof OrderStatusEntry>;
const OrderStatusEntryV2 = statusEntry(ScOrderState);
const OrderStatusEntryV3 = z.strictObject({
  ...statusFields(ScOrderState),
  pickup: WirePickupStatus.nullable(),
});

const statusAnswer = <V extends 1 | 2 | 3, E extends z.ZodType<OrderStatusEntry>>(v: V, entry: E) =>
  z.strictObject({
    v: z.literal(v),
    kind: z.literal('order_status'),
    generatedAt: z.iso.datetime(),
    orders: z.array(entry).max(ORDER_STATUS_BATCH),
    /** Ids Sales Connect has no order request for. */
    unknown: z.array(z.uuid()).max(ORDER_STATUS_BATCH),
  });

/**
 * The status answer: v1 (the seven v1 states only) or v2 (Ruling 397: adds `part_approved` and
 * `confirmed`). Nothing else changed in v2: still no approval detail, reason or approver.
 */
export const OrderStatusAnswer = z.discriminatedUnion('v', [
  statusAnswer(1, statusEntry(ScOrderStateV1)),
  statusAnswer(2, OrderStatusEntryV2),
  statusAnswer(3, OrderStatusEntryV3),
]);
export type OrderStatusAnswer = z.infer<typeof OrderStatusAnswer>;

/** Words an order screen never shows while it shows a line or a state (Ruling 254). */
export const BANNED_ORDER_WORDS =
  /in stock|out of stock|stock|available|availability|back-to-back|warehouse|credit limit|coming soon/i;
