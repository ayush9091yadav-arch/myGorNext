import { z } from 'zod';
import { Money, isoDate } from './account.js';
import { withAsOf } from './asof.js';
import { CategoryCode } from './catalogue.js';
import { formatInr, fromPaise, toPaise } from './money.js';
import { ProductBundle } from './offers.js';
import { Role } from './roles.js';
import { cleanIssueText } from './team.js';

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
/** The confirmation code (Ruling 250): 6 digits, 5 minutes, 3 tries, 5 a person a day. */
export const CONFIRM_CODE_RE = /^\d{6}$/;
export const CONFIRM_RESEND_SECONDS = 60;
/** Orders listed for the partner: the newest 50 of 180 days (Ruling 255). */
export const ORDER_LIST_MAX = 50;
export const ORDER_LIST_DAYS = 180;

/** Value limits and the confirmation threshold the API is configured with (rupees). */
export interface OrderLimits {
  /** A fresh WhatsApp code is asked for above this (Ruling 250). */
  confirmAboveInr: number;
  /** One order may not be worth more (Ruling 252). */
  maxOrderInr: number;
  /** A firm's orders of one IST day may not be worth more together (Ruling 252). */
  maxDayInr: number;
}
export const DEFAULT_ORDER_LIMITS: OrderLimits = {
  confirmAboveInr: 100_000,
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
  /** The product's live bundle: the line goes as the bundle (Ruling 246). */
  bundle: ProductBundle.nullable(),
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
});
export type Cart = z.infer<typeof Cart>;
export const CartResponse = withAsOf(Cart);
export type CartResponse = z.infer<typeof CartResponse>;

/** `POST /v1/cart/lines`: adds the product, or raises its line by `units` (capped). */
export const CartAdd = z.strictObject({ productId: z.uuid(), units: Units.default(1) });
export type CartAdd = z.infer<typeof CartAdd>;
/** `PATCH /v1/cart/lines/:id`. */
export const CartSetUnits = z.strictObject({ units: Units });
export type CartSetUnits = z.infer<typeof CartSetUnits>;
/** `POST /v1/cart/buy-again`: the lines of one of the firm's earlier orders (Ruling 258). */
export const BuyAgain = z.strictObject({ orderId: z.uuid() });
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
  shipToId: z.uuid(),
  remarks: Remarks.optional(),
  partnerRef: PartnerRef.optional(),
});
export type OrderReviewBody = z.infer<typeof OrderReviewBody>;

/** Why the review asks for a code (Ruling 297). */
export const ConfirmReason = z.enum(['order_value', 'day_total']);
export type ConfirmReason = z.infer<typeof ConfirmReason>;

export const OrderReview = z.strictObject({
  lines: z.array(CartLine).max(CART_MAX_LINES),
  units: z.number().int().nonnegative(),
  totalInclGst: Money,
  shipTo: ShipTo,
  remarks: z.string().nullable(),
  partnerRef: z.string().nullable(),
  /** The server's hash of exactly this order; echoed back on the code and the submit. */
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** A fresh WhatsApp code is needed to send it (Ruling 250). */
  confirmNeeded: z.boolean(),
  /**
   * Why the code is needed (Ruling 297): this order alone is above the threshold, or the
   * person's orders today pass it with this one. Null when no code is needed.
   */
  confirmReason: ConfirmReason.nullable(),
  /** The threshold the API is configured with (rupees, GST-inclusive), for the copy. */
  confirmAbove: Money,
});
export type OrderReview = z.infer<typeof OrderReview>;

/** The review's code copy (Ruling 297): says which reason applies. */
export function confirmReasonText(reason: ConfirmReason, above: string): string {
  const amount = formatInr(above).replace(/\.00$/, '');
  return reason === 'order_value'
    ? `This order is above ${amount}, so we send a fresh code on WhatsApp to your registered number, so only you can send it.`
    : `With this order, your orders today pass ${amount}, so we send a fresh code on WhatsApp to your registered number, so only you can send it.`;
}
export const OrderReviewResponse = withAsOf(OrderReview);
export type OrderReviewResponse = z.infer<typeof OrderReviewResponse>;

/** `POST /v1/orders/confirm-code`: sends a 6-digit code for this exact order. */
export const ConfirmCodeBody = z.strictObject({
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ConfirmCodeBody = z.infer<typeof ConfirmCodeBody>;
export const ConfirmCodeResponse = z.strictObject({
  data: z.strictObject({
    /** "+91 ••••• •1234". */
    sentTo: z.string(),
    expiresAt: z.iso.datetime(),
    resendAfterSeconds: z.number().int().nonnegative(),
  }),
});
export type ConfirmCodeResponse = z.infer<typeof ConfirmCodeResponse>;

/** `POST /v1/orders`. */
export const OrderSubmit = OrderReviewBody.extend({
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
  code: z.string().max(12).optional(),
});
export type OrderSubmit = z.infer<typeof OrderSubmit>;

// ---------------------------------------------------------------- the order (Rulings 254-256)

/**
 * What the partner sees (Ruling 254). `dispatched` and `delivered` only while deliveries are on;
 * `not_sent` when Sales Connect never took it (the partner is told to call).
 */
export const OrderState = z.enum([
  'received',
  'approved',
  'on_hold',
  'part_billed',
  'billed',
  'dispatched',
  'delivered',
  'cancelled',
  'declined',
  'not_sent',
]);
export type OrderState = z.infer<typeof OrderState>;

export const ORDER_STATE_LABELS: Readonly<Record<OrderState, string>> = {
  received: 'Received',
  approved: 'Approved',
  on_hold: 'On hold',
  part_billed: 'Billed in part',
  billed: 'Billed',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  declined: 'Declined by GroNext',
  not_sent: 'Not received by GroNext',
};

/** One fixed line per state; never a reason (Ruling 254). */
export const ORDER_STATE_NOTES: Readonly<Record<OrderState, string>> = {
  received: 'GroNext has your order request. Your salesperson will confirm it.',
  approved: 'GroNext approved your order request.',
  on_hold: 'Your GroNext team will call you about this order.',
  part_billed: 'Part of this order is billed.',
  billed: 'This order is billed.',
  dispatched: 'This order is dispatched.',
  delivered: 'This order is delivered.',
  cancelled: 'This order request is cancelled.',
  declined: 'GroNext could not take this order request. Your GroNext team will call you.',
  not_sent: 'GroNext did not receive this order request. Please call your GroNext team.',
};

/** States after which nothing changes except deliveries. */
export const FINAL_ORDER_STATES: readonly OrderState[] = ['billed', 'cancelled', 'declined'];

/** How often the worker asks Sales Connect where open orders stand (Rulings 256, 302). */
export const ORDER_STATUS_PULL_MINUTES = 5;

/**
 * Ruling 302: said under an open order's state, so a partner who hears "approved" on a call
 * knows the page follows within minutes. Not shown on a final or a not-received order.
 */
export const ORDER_STATUS_DELAY_NOTE = `Updates from GroNext can take up to ${ORDER_STATUS_PULL_MINUTES} minutes to show here.`;

/** Whether the status-delay line belongs under this state. */
export const orderStillMoving = (s: OrderState): boolean =>
  !FINAL_ORDER_STATES.includes(s) && s !== 'not_sent';

/** "Received → Approved / On hold → Billed" steps for the tracker (past steps only). */
export const ORDER_STEPS = ['received', 'approved', 'billed', 'dispatched', 'delivered'] as const;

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
  /** Up to 4 photos for the list row. */
  photos: z.array(z.strictObject({ id: z.uuid() })).max(4),
});
export type OrderSummary = z.infer<typeof OrderSummary>;

export const OrderDetail = OrderSummary.extend({
  lines: z.array(OrderLine).max(CART_MAX_LINES),
  shipTo: z.strictObject({ name: z.string(), lines: z.array(z.string()).max(SHIP_TO_MAX_LINES) }),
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
    case 'cart_not_ready':
      return 'Some lines cannot be sent. Remove them or call your GroNext team.';
    case 'cart_empty':
      return 'Your cart is empty.';
    case 'price_on_request':
      return 'This product is price on request. Please call your GroNext team.';
    case 'cart_full':
      return `A cart holds at most ${CART_MAX_LINES} products.`;
    case 'order_value_limit':
      return 'This order is above the value one order can have. Please split it or call your GroNext team.';
    case 'order_day_limit':
      return "Today's orders for your firm have reached the day's value limit. Please call your GroNext team.";
    case 'order_count_limit':
      return 'You have sent as many orders as we can take today. Please call your GroNext team.';
    case 'confirm_required':
      return 'Enter the code we sent on WhatsApp to send this order.';
    case 'confirm_wrong':
      return 'That code is not right. Check it and try again.';
    case 'confirm_expired':
      return 'That code has expired. Ask for a new code.';
    case 'confirm_limited':
      return 'Too many codes today. Please call your GroNext team.';
    case 'confirm_too_soon':
      return 'Wait a minute before asking for a new code.';
    case 'ship_to_unknown':
      return 'Choose a delivery address.';
    case 'remarks_too_long':
      return `Please keep remarks under ${REMARKS_MAX} characters.`;
    case 'partner_ref_invalid':
      return 'Your reference can use letters, numbers, spaces and / . _ - (up to 30).';
    case 'request_limit':
      return 'You cannot send more requests for this order. Please call your GroNext team.';
    case 'request_closed':
      return 'This order is billed. Please call your GroNext team.';
    case 'request_text':
      return 'Please say what to change (10 to 300 characters).';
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

/** One order request, portal-core -> Sales Connect (contract section 2). */
export const OrderRequestPush = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_request'),
  id: z.uuid(),
  ref: z.string().regex(/^MG-[0-9A-F]{8}$/),
  channel: z.literal('myGroNext'),
  firm: CardCode,
  placedBy: Person,
  createdAt: z.iso.datetime(),
  confirmedByCode: z.boolean(),
  fulfilment: z.literal('delivery'),
  shipTo: z.strictObject({ sapAddress: z.string().min(1).max(50) }),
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
});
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
  v: z.literal(1),
  kind: z.literal('order_status_request'),
  ids: z.array(z.uuid()).min(1).max(ORDER_STATUS_BATCH),
});
export type OrderStatusRequest = z.infer<typeof OrderStatusRequest>;

/** The states Sales Connect reports; the portal adds dispatched, delivered and not_sent. */
export const ScOrderState = z.enum([
  'received',
  'approved',
  'on_hold',
  'part_billed',
  'billed',
  'cancelled',
  'declined',
]);
export type ScOrderState = z.infer<typeof ScOrderState>;

export const OrderStatusEntry = z.strictObject({
  id: z.uuid(),
  firm: CardCode,
  state: ScOrderState,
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
export type OrderStatusEntry = z.infer<typeof OrderStatusEntry>;

export const OrderStatusAnswer = z.strictObject({
  v: z.literal(1),
  kind: z.literal('order_status'),
  generatedAt: z.iso.datetime(),
  orders: z.array(OrderStatusEntry).max(ORDER_STATUS_BATCH),
  /** Ids Sales Connect has no order request for. */
  unknown: z.array(z.uuid()).max(ORDER_STATUS_BATCH),
});
export type OrderStatusAnswer = z.infer<typeof OrderStatusAnswer>;

/** Words an order screen never shows while it shows a line or a state (Ruling 254). */
export const BANNED_ORDER_WORDS =
  /in stock|out of stock|stock|available|availability|back-to-back|warehouse|credit limit|coming soon/i;
