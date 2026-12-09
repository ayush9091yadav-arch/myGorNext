/**
 * Ordering on the phone (plan 13, Rulings 239-268), worked out without React so it can be tested
 * in node: who sees it, the ordering screens' own stack, which screen is screenshot-protected,
 * the order chip's tone and the small rules the screens share with the web. An order is
 * a REQUEST that the salesperson approves: no stock, availability, credit limit, payment terms
 * or "Pay now" anywhere (the words come from @mygronext/shared only).
 */
import {
  LINE_MAX_UNITS,
  ORDER_STATE_TONE,
  can,
  type CaptureScreen,
  type Me,
  type NotificationLink,
  type OrderState,
  type OrderTone,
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
export function orderCaptureScreen(r: OrderRoute): CaptureScreen {
  switch (r.name) {
    case 'cart':
      return 'cart';
    case 'review':
      return 'order_review';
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

/**
 * Review P1 point 9: a number typed into the stepper. Empty keeps the units; with `min` 0 (a
 * card's line already in the cart) a typed 0 is 0, which the caller takes as "remove the line";
 * else it is held to 1..50 as the buttons are. Only the leading whole number counts.
 */
export function typedUnits(raw: string, current: number, min: 0 | 1 = 1): number {
  // Deep review F8: the whole units before any "." or ","; "2.5" is 2, never 25.
  const digits = /^\s*(\d*)/.exec(raw)?.[1] ?? '';
  if (digits === '') return current;
  const n = Number(digits);
  return min === 0 && n === 0 ? 0 : clampUnits(n);
}

/** The cart badge: the units, "99+" past 99, nothing at 0. */
export const cartBadge = (units: number): string | null =>
  units <= 0 ? null : units > 99 ? '99+' : String(units);

/** The chip tone of a state (Ruling 397, shared with the web). */
export const stateTone = (s: OrderState): OrderTone => ORDER_STATE_TONE[s];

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
