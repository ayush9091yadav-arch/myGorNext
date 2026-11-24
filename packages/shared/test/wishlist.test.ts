import { describe, expect, it } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  Cart,
  FULL_PRIVACY_NOTICE_MD,
  INVALIDATES,
  SAVED_MAX,
  SERVER_EVENT_KINDS,
  STOCK_KEY,
  WISHLIST_MAX,
  WISHLIST_UNLISTED_TEXT,
  WishItem,
  WishlistAdd,
  WishlistResponse,
  orderErrorText,
  persistableOffline,
  usagePropsOk,
  wishedIds,
  wishlistErrorText,
  wishRowOf,
  type Wishlist,
} from '../src/index.js';

const P = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';

const item = (over: Partial<WishItem> = {}): WishItem => ({
  id: R,
  product: {
    id: P,
    name: 'Nova Book 14',
    brand: 'Nova',
    model: null,
    category: 'IT',
    photo: null,
    specLine: null,
  },
  listed: true,
  badges: [],
  addedAt: '2026-11-23T05:00:00.000Z',
  ...over,
});

describe('Wish List contract (Ruling 400)', () => {
  it('caps: 200 on the Wish List and 200 saved for later', () => {
    expect(WISHLIST_MAX).toBe(200);
    expect(SAVED_MAX).toBe(200);
    const many = Array.from({ length: WISHLIST_MAX + 1 }, () => item());
    expect(
      WishlistResponse.safeParse({ data: { items: many }, asOf: '2026-11-23T05:00:00.000Z' })
        .success,
    ).toBe(false);
    expect(
      Cart.safeParse({ lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [] })
        .success,
    ).toBe(true);
  });

  it('an item without a price key is valid (roles without a price); a stock key never is', () => {
    expect(WishItem.safeParse(item()).success).toBe(true);
    expect(
      WishItem.safeParse(item({ price: { amountInclGst: '999.00', from: null } })).success,
    ).toBe(true);
    expect(WishItem.safeParse({ ...item(), inStock: true }).success).toBe(false);
    for (const k of Object.keys(WishItem.shape)) expect(STOCK_KEY.test(k), k).toBe(false);
    expect(WishlistAdd.safeParse({ productId: P, firmId: P }).success).toBe(false);
  });

  it('an unlisted product has no id and reads "Currently unavailable"', () => {
    expect(WISHLIST_UNLISTED_TEXT).toBe('Currently unavailable');
    const gone = item({ listed: false, product: { ...item().product, id: null } });
    expect(WishItem.safeParse(gone).success).toBe(true);
    const list: Wishlist = { items: [item(), gone] };
    expect([...wishedIds(list)]).toEqual([P]);
    expect(wishRowOf(list, P)?.id).toBe(R);
    expect(wishRowOf(null, P)).toBeNull();
  });

  it('words: the caps, and the saved line errors never use a stock word', () => {
    expect(wishlistErrorText('wishlist_full')).toContain('200');
    expect(orderErrorText('saved_full')).toContain('200');
    expect(orderErrorText('not_listed')).not.toMatch(BANNED_ORDER_WORDS);
    expect(orderErrorText('saved_full')).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('events: four new server kinds; a move keeps its units, never a price', () => {
    for (const k of ['wishlist_add', 'wishlist_remove', 'save_for_later', 'move_to_cart'] as const)
      expect(SERVER_EVENT_KINDS).toContain(k);
    expect(usagePropsOk('wishlist_add', {})).toBe(true);
    expect(usagePropsOk('wishlist_add', { price: 1 })).toBe(false);
    expect(usagePropsOk('save_for_later', { units: 3 })).toBe(true);
    expect(usagePropsOk('move_to_cart', { units: 3 })).toBe(true);
    expect(usagePropsOk('move_to_cart', { units: 3, total: '1.00' })).toBe(false);
  });

  it('cache: the list is kept for offline and a change makes it stale', () => {
    expect(persistableOffline('/wishlist')).toBe(true);
    expect(INVALIDATES.wishlist).toEqual(['/wishlist']);
  });

  it('privacy notice names the wish list', () => {
    expect(FULL_PRIVACY_NOTICE_MD).toContain(
      'items you add to or remove from your cart or wish list',
    );
  });
});
