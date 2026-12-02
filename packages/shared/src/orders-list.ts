/**
 * "Your orders" as Amazon's (owner 27-11-2026, "ours looks empty and amazon look nice"): tabs,
 * a search box, a period, pages of orders, and full-width product carousels under the list.
 * Pure helpers shared by the web and the app; every figure comes from the orders list and the
 * catalogue the partner already sees (final prices incl. GST, no stock, no NLC, no credit).
 */
import type { ProductCard } from './catalogue.js';
import { ORDER_LIST_DAYS, type OrderState, type OrderSummary } from './orders.js';

/** The list's tabs. "Buy again" shows products, not orders. */
export const ORDER_TABS = ['orders', 'buy_again', 'not_confirmed', 'cancelled'] as const;
export type OrderTab = (typeof ORDER_TABS)[number];
export const ORDER_TAB_LABELS: Readonly<Record<OrderTab, string>> = {
  orders: 'Orders',
  buy_again: 'Buy again',
  not_confirmed: 'Not yet confirmed',
  cancelled: 'Cancelled orders',
};

/** Sent, but the salesperson has not confirmed it yet (or holds it). */
export const NOT_CONFIRMED_STATES: readonly OrderState[] = [
  'received',
  'part_approved',
  'approved',
  'on_hold',
];
/** Cancelled, declined, or never received by GroNext. */
export const CANCELLED_STATES: readonly OrderState[] = ['cancelled', 'declined', 'not_sent'];

/** The period box, as Amazon's "past 3 months". The list itself holds ORDER_LIST_DAYS. */
export const ORDER_PERIODS = ['30d', '3m', '6m'] as const;
export type OrderPeriod = (typeof ORDER_PERIODS)[number];
export const ORDER_PERIOD_DAYS: Readonly<Record<OrderPeriod, number>> = {
  '30d': 30,
  '3m': 90,
  '6m': ORDER_LIST_DAYS,
};
export const ORDER_PERIOD_LABELS: Readonly<Record<OrderPeriod, string>> = {
  '30d': 'last 30 days',
  '3m': 'past 3 months',
  '6m': 'past 6 months',
};
export const DEFAULT_ORDER_PERIOD: OrderPeriod = '6m';

/** Orders per page (Amazon shows 10). */
export const ORDERS_PAGE_SIZE = 10;

/** Lower-case words of a search, at most 8, empty when blank. */
export function searchWords(q: string): string[] {
  return q
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** The words an order is found by: its reference, who sent it, its products and brands. */
export function orderSearchText(o: OrderSummary): string {
  return [o.ref, o.placedBy, ...(o.preview ?? []).flatMap((l) => [l.name, l.brand])]
    .join(' ')
    .toLowerCase();
}

export interface OrderFilter {
  tab: OrderTab;
  q: string;
  period: OrderPeriod;
}

/** The orders a tab, search and period show, newest first as the list sends them. */
export function filterOrders(
  items: readonly OrderSummary[],
  f: OrderFilter,
  now: Date = new Date(),
): OrderSummary[] {
  const from = now.getTime() - ORDER_PERIOD_DAYS[f.period] * 86_400_000;
  const words = searchWords(f.q);
  return items.filter((o) => {
    if (Date.parse(o.createdAt) < from) return false;
    if (f.tab === 'not_confirmed' && !NOT_CONFIRMED_STATES.includes(o.state)) return false;
    if (f.tab === 'cancelled' && !CANCELLED_STATES.includes(o.state)) return false;
    if (words.length === 0) return true;
    const text = orderSearchText(o);
    return words.every((w) => text.includes(w));
  });
}

/** How many orders each order tab holds (the period and search applied). */
export function orderTabCounts(
  items: readonly OrderSummary[],
  f: Omit<OrderFilter, 'tab'>,
  now: Date = new Date(),
): Record<Exclude<OrderTab, 'buy_again'>, number> {
  return {
    orders: filterOrders(items, { ...f, tab: 'orders' }, now).length,
    not_confirmed: filterOrders(items, { ...f, tab: 'not_confirmed' }, now).length,
    cancelled: filterOrders(items, { ...f, tab: 'cancelled' }, now).length,
  };
}

export interface Paged<T> {
  items: T[];
  /** 1-based, clamped to the pages there are. */
  page: number;
  pages: number;
}

/** One page of a list; page 1 when the list is empty. */
export function pageOf<T>(all: readonly T[], page: number, size = ORDERS_PAGE_SIZE): Paged<T> {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { items: all.slice((p - 1) * size, p * size), page: p, pages };
}

/**
 * The page numbers to show between Previous and Next: all of them up to 7, else the first, the
 * last and the two either side of the current one, with `null` for a gap ("…").
 */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const out: (number | null)[] = [];
  let last = 0;
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (n - last > 1) out.push(null);
    out.push(n);
    last = n;
  }
  return out;
}

/** The most a carousel under the orders holds. */
export const ORDERS_RAIL_MAX = 24;

/**
 * Products from several real sources merged in turn (one from each, then the next), each
 * product once, leaving out `exclude` (what is already shown or was just viewed) and, when
 * asked, cards without a photo. "Related to items you viewed" and "Recommended for you".
 */
export function mergePicks(
  sources: readonly (readonly ProductCard[])[],
  exclude: Iterable<string> = [],
  max = ORDERS_RAIL_MAX,
  needPhoto = true,
): ProductCard[] {
  const seen = new Set(exclude);
  const out: ProductCard[] = [];
  const at = sources.map(() => 0);
  let more = true;
  while (out.length < max && more) {
    more = false;
    sources.forEach((s, i) => {
      while ((at[i] ?? 0) < s.length) {
        const p = s[at[i]!]!;
        at[i] = (at[i] ?? 0) + 1;
        if (seen.has(p.id) || (needPhoto && p.photo === null)) continue;
        seen.add(p.id);
        if (out.length < max) out.push(p);
        more = true;
        return;
      }
    });
  }
  return out;
}

/** The brands of the latest orders' named products, most recent first, each once (at most 3). */
export function orderedBrands(items: readonly OrderSummary[], max = 3): string[] {
  const out: string[] = [];
  for (const o of items)
    for (const l of o.preview ?? []) {
      const b = l.brand.trim();
      if (b && !out.some((x) => x.toLowerCase() === b.toLowerCase())) out.push(b);
      if (out.length >= max) return out;
    }
  return out;
}

/** The products named in the latest orders (ids), for "Related to" seeds; most recent first. */
export function orderedProductIds(items: readonly OrderSummary[], max = 3): string[] {
  const out: string[] = [];
  for (const o of items)
    for (const l of o.preview ?? []) {
      if (l.productId && !out.includes(l.productId)) out.push(l.productId);
      if (out.length >= max) return out;
    }
  return out;
}
