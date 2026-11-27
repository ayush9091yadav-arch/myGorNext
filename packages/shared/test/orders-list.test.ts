import { describe, expect, it } from 'vitest';
import {
  ORDER_LIST_DAYS,
  ORDER_PERIOD_DAYS,
  ORDER_TAB_LABELS,
  filterOrders,
  mergePicks,
  orderTabCounts,
  orderedBrands,
  orderedProductIds,
  pageNumbers,
  pageOf,
  searchWords,
  type OrderSummary,
  type ProductCard,
} from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-11-27T06:00:00.000Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const order = (n: number, over: Partial<OrderSummary> = {}): OrderSummary => ({
  id: id(n),
  ref: `MG-0000000${n}`,
  state: 'received',
  stateAt: daysAgo(1),
  createdAt: daysAgo(1),
  units: 1,
  lineCount: 1,
  totalInclGst: '1000.00',
  placedBy: 'Asha',
  fulfilment: 'delivery',
  photos: [],
  ...over,
});
const card = (n: number, photo = true): ProductCard => ({
  id: id(100 + n),
  name: `P${n}`,
  brand: 'HP',
  model: null,
  photo: photo ? { id: id(500 + n) } : null,
  isNew: false,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
});

describe('Your orders as Amazon (owner 27-11)', () => {
  it('tabs: orders, buy again, not yet confirmed, cancelled', () => {
    expect(Object.values(ORDER_TAB_LABELS)).toEqual([
      'Orders',
      'Buy again',
      'Not yet confirmed',
      'Cancelled orders',
    ]);
    const items = [
      order(1, { state: 'received' }),
      order(2, { state: 'confirmed' }),
      order(3, { state: 'billed' }),
      order(4, { state: 'on_hold' }),
      order(5, { state: 'declined' }),
      order(6, { state: 'cancelled' }),
    ];
    const f = { q: '', period: '6m' as const };
    expect(filterOrders(items, { ...f, tab: 'orders' }, NOW)).toHaveLength(6);
    expect(filterOrders(items, { ...f, tab: 'not_confirmed' }, NOW).map((o) => o.id)).toEqual([
      id(1),
      id(4),
    ]);
    expect(filterOrders(items, { ...f, tab: 'cancelled' }, NOW).map((o) => o.id)).toEqual([
      id(5),
      id(6),
    ]);
    expect(orderTabCounts(items, f, NOW)).toEqual({ orders: 6, not_confirmed: 2, cancelled: 2 });
  });

  it('the period: 30 days, 3 months, the whole list (180 days)', () => {
    expect(ORDER_PERIOD_DAYS['6m']).toBe(ORDER_LIST_DAYS);
    const items = [
      order(1, { createdAt: daysAgo(10) }),
      order(2, { createdAt: daysAgo(60) }),
      order(3, { createdAt: daysAgo(150) }),
    ];
    const n = (period: '30d' | '3m' | '6m') =>
      filterOrders(items, { tab: 'orders', q: '', period }, NOW).length;
    expect([n('30d'), n('3m'), n('6m')]).toEqual([1, 2, 3]);
  });

  it('search: every word, in the reference, who sent it, product names and brands', () => {
    expect(searchWords('  Asus   LAPTOP ')).toEqual(['asus', 'laptop']);
    const items = [
      order(1, {
        preview: [
          { name: 'Laptop Asus FA506', brand: 'ASUS', productId: null, photoId: null, units: 1 },
        ],
      }),
      order(2, { placedBy: 'Ravi' }),
    ];
    const s = (q: string) =>
      filterOrders(items, { tab: 'orders', q, period: '6m' }, NOW).map((o) => o.id);
    expect(s('asus laptop')).toEqual([id(1)]);
    expect(s('ravi')).toEqual([id(2)]);
    expect(s('mg-00000001')).toEqual([id(1)]);
    expect(s('asus ravi')).toEqual([]);
  });

  it('pages of ten with Previous 1 2 … Next', () => {
    const all = Array.from({ length: 23 }, (_, i) => i);
    expect(pageOf(all, 1)).toMatchObject({ page: 1, pages: 3 });
    expect(pageOf(all, 3).items).toEqual([20, 21, 22]);
    expect(pageOf(all, 9).page).toBe(3);
    expect(pageOf([], 1)).toEqual({ items: [], page: 1, pages: 1 });
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
    expect(pageNumbers(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
  });

  it('carousels: merged in turn, each product once, none excluded, photos only', () => {
    const a = [card(1), card(2), card(3)];
    const b = [card(2), card(4), card(5, false), card(6)];
    expect(mergePicks([a, b], [id(103)]).map((p) => p.name)).toEqual(['P1', 'P2', 'P4', 'P6']);
    expect(mergePicks([a, b], [], 2)).toHaveLength(2);
  });

  it('seeds from the orders: brands and products, most recent first, each once', () => {
    const line = (name: string, brand: string, pid: string | null) => ({
      name,
      brand,
      productId: pid,
      photoId: null,
      units: 1,
    });
    const items = [
      order(1, { preview: [line('A', 'ASUS', id(9)), line('B', 'HP', null)] }),
      order(2, { preview: [line('C', 'asus', id(9)), line('D', 'Midea', id(8))] }),
    ];
    expect(orderedBrands(items)).toEqual(['ASUS', 'HP', 'Midea']);
    expect(orderedProductIds(items)).toEqual([id(9), id(8)]);
  });
});
