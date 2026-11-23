/**
 * Ordering on the phone (plan 13, Rulings 239-268), worked out without React so it can be tested
 * in node: who sees it, the ordering screens' own stack, which screen is screenshot-protected,
 * the order tracker's past steps and the small rules the screens share with the web. An order is
 * a REQUEST that the salesperson approves: no stock, availability, credit limit, payment terms
 * or "Pay now" anywhere (the words come from @mygronext/shared only).
 */
import {
  FINAL_ORDER_STATES,
  LINE_MAX_UNITS,
  ORDER_STATE_LABELS,
  can,
  type CaptureScreen,
  type Me,
  type NotificationLink,
  type OrderDetail,
  type OrderState,
} from '@mygronext/shared';

/** The cart and the orders show only while ordering is on and for Owner and Purchaser. */
export const mayOrder = (me: Pick<Me, 'role' | 'features'>): boolean =>
  me.features.ordering && can(me.role, 'orders.place');
export const mayViewOrders = (me: Pick<Me, 'role' | 'features'>): boolean =>
  me.features.ordering && can(me.role, 'orders.view');

/** The ordering screens, on their own stack over the open tab (as Notifications). */
export type OrderRoute =
  | { name: 'cart' }
  | { name: 'review' }
  | { name: 'sent'; id: string; ref: string }
  | { name: 'orders' }
  | { name: 'order'; id: string };

/** The review screen's step: the review itself, or the WhatsApp code. */
export type ReviewStep = 'review' | 'confirm';

/** Open a screen on top; the same screen again does nothing. Sent replaces the review. */
export function pushOrder(stack: readonly OrderRoute[], r: OrderRoute): OrderRoute[] {
  const top = stack[stack.length - 1];
  if (top && JSON.stringify(top) === JSON.stringify(r)) return [...stack];
  if (r.name === 'sent')
    return [...stack.filter((x) => x.name !== 'review' && x.name !== 'cart'), r];
  return [...stack, r].slice(-8);
}

/** One screen back; an empty stack closes the ordering screens. */
export const popOrder = (stack: readonly OrderRoute[]): OrderRoute[] => stack.slice(0, -1);

/** The protected screen's name for the open ordering screen (Ruling 264). */
export function orderCaptureScreen(r: OrderRoute, step: ReviewStep): CaptureScreen {
  switch (r.name) {
    case 'cart':
      return 'cart';
    case 'review':
      return step === 'confirm' ? 'order_confirm' : 'order_review';
    case 'sent':
      return 'order_sent';
    case 'orders':
      return 'orders';
    case 'order':
      return 'order';
  }
}

/** The order a notice opens (link `{ page: 'order', id }`), or null. */
export const orderIdOf = (l: NotificationLink): string | null => (l.page === 'order' ? l.id : null);

/** The ordering screen a notice opens, or null when it is not an order notice. */
export function noticeRoute(l: NotificationLink): OrderRoute[] | null {
  const id = orderIdOf(l);
  return id === null ? null : [{ name: 'order', id }];
}

/** One order, as the You page's rail opens it (Ruling 348). */
export const orderRouteOf = (id: string): OrderRoute => ({ name: 'order', id });

/** The cart, as the band's cart button opens it. */
export const CART_ROUTE: OrderRoute = { name: 'cart' };
/** The orders list, as the Shop menu opens it. */
export const ORDERS_ROUTE: OrderRoute = { name: 'orders' };

/** The "‹ label" of the screen under the open one. */
export function orderBackLabel(prev: OrderRoute | undefined, from: string): string {
  if (!prev) return from;
  switch (prev.name) {
    case 'cart':
      return 'Cart';
    case 'review':
      return 'Review';
    case 'sent':
    case 'orders':
      return 'Your orders';
    case 'order':
      return 'Order';
  }
}

/** A units stepper value, always 1..50 (Ruling 243). */
export const clampUnits = (n: number): number =>
  Math.min(LINE_MAX_UNITS, Math.max(1, Number.isFinite(n) ? Math.round(n) : 1));

/** The cart badge: the units, "99+" past 99, nothing at 0. */
export const cartBadge = (units: number): string | null =>
  units <= 0 ? null : units > 99 ? '99+' : String(units);

/** The tracker's steps: past steps only, with their times (Ruling 254). */
export function pastSteps(o: Pick<OrderDetail, 'history' | 'state'>): {
  state: OrderState;
  label: string;
  at: string;
}[] {
  const seen = new Set<OrderState>();
  return o.history
    .filter((h) => (seen.has(h.state) ? false : (seen.add(h.state), true)))
    .map((h) => ({ state: h.state, label: ORDER_STATE_LABELS[h.state], at: h.at }));
}

/** The badge tone of a state. */
export function stateTone(s: OrderState): 'ok' | 'wait' | 'stop' | 'done' {
  if (s === 'declined' || s === 'cancelled' || s === 'not_sent') return 'stop';
  if (s === 'on_hold' || s === 'received') return 'wait';
  if (FINAL_ORDER_STATES.includes(s) || s === 'dispatched' || s === 'delivered') return 'done';
  return 'ok';
}

/** The 6-digit code as typed: digits only, at most 6. */
export const cleanCode = (s: string): string => s.replace(/\D/g, '').slice(0, 6);

/** Seconds left before a new code may be asked. */
export const resendLeft = (sentAtMs: number, nowMs: number, after: number): number =>
  Math.max(0, Math.ceil(after - (nowMs - sentAtMs) / 1000));

/** "1 unit" / "3 units". */
export const unitsText = (n: number): string => `${n} ${n === 1 ? 'unit' : 'units'}`;

/**
 * " by Asha" for an order line, or "" when the person's name is empty or a bare role word
 * ("owner", "Purchaser" …): a role is never shown to a partner as if it were a name.
 */
export const byName = (name: string | null | undefined): string => {
  const n = (name ?? '').trim();
  return n === '' || /^(owner|accounts?|purchaser|viewer|partner)$/i.test(n) ? '' : ` by ${n}`;
};
