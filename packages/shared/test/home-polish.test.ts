import { describe, expect, it } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  BuyAgain,
  HomeRecentResponse,
  INVALIDATES,
  KEEP_SHOPPING_THUMBS,
  RECENT_PATH,
  RECENT_VIEWS_MAX,
  SEARCHES_PATH,
  SEARCH_HISTORY_MAX,
  SERVER_EVENT_KINDS,
  SearchHistoryRemove,
  SearchHistoryResponse,
  TRENDING_MAX,
  USAGE_EVENT_KINDS,
  buyAgainSummary,
  forgetSearch,
  persistableOffline,
  rememberSearch,
  usagePropsOk,
} from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number) => ({
  id: id(n),
  name: `P${n}`,
  brand: 'HP',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
});
const asOf = '2026-11-23T10:00:00.000Z';

describe('Home recent rows (Ruling 406)', () => {
  it('recently viewed holds at most 20 cards; keep shopping 4 thumbnails a group', () => {
    expect(RECENT_VIEWS_MAX).toBe(20);
    expect(KEEP_SHOPPING_THUMBS).toBe(4);
    const ok = HomeRecentResponse.safeParse({
      data: {
        recentlyViewed: Array.from({ length: 20 }, (_, i) => card(i)),
        keepShopping: [
          {
            group: { slug: 'laptops', name: 'Laptops' },
            products: [1, 2, 3, 4].map((n) => ({ id: id(n), name: `P${n}`, photo: null })),
          },
        ],
      },
      asOf,
    });
    expect(ok.success).toBe(true);
    const tooMany = HomeRecentResponse.safeParse({
      data: { recentlyViewed: Array.from({ length: 21 }, (_, i) => card(i)), keepShopping: [] },
      asOf,
    });
    expect(tooMany.success).toBe(false);
  });

  it('a keep-shopping thumbnail never carries a price', () => {
    const r = HomeRecentResponse.safeParse({
      data: {
        recentlyViewed: [],
        keepShopping: [
          {
            group: { slug: 'tv', name: 'TV' },
            products: [{ id: id(1), name: 'TV', photo: null, price: { amountInclGst: '1.00' } }],
          },
        ],
      },
      asOf,
    });
    expect(r.success).toBe(false);
  });

  it('is kept offline on the phone and refreshed by a product view and an order', () => {
    expect(RECENT_PATH).toBe('/catalogue/home/recent');
    expect(persistableOffline(RECENT_PATH)).toBe(true);
    expect(INVALIDATES.productViewed).toEqual([RECENT_PATH]);
    // '/catalogue/home' already covers its sub-path: an order placed refreshes keep shopping.
    expect(INVALIDATES.orderPlaced).toContain('/catalogue/home');
  });
});

describe('search history (Ruling 406)', () => {
  it('last 10 searches and 8 trending; kept offline on the phone', () => {
    expect(SEARCH_HISTORY_MAX).toBe(10);
    expect(TRENDING_MAX).toBe(8);
    expect(SEARCHES_PATH).toBe('/catalogue/searches');
    expect(persistableOffline(SEARCHES_PATH)).toBe(true);
    expect(
      SearchHistoryResponse.safeParse({
        data: { recent: ['hp laptop'], trending: ['fridge'] },
        asOf,
      }).success,
    ).toBe(true);
    expect(
      SearchHistoryResponse.safeParse({
        data: { recent: Array.from({ length: 11 }, (_, i) => `q${i}`), trending: [] },
        asOf,
      }).success,
    ).toBe(false);
  });

  it('trending carries words only: no firm, count or person', () => {
    const r = SearchHistoryResponse.safeParse({
      data: { recent: [], trending: [{ q: 'fridge', firm: 'X' }] },
      asOf,
    });
    expect(r.success).toBe(false);
    expect(
      SearchHistoryResponse.safeParse({ data: { recent: [], trending: [], firms: 2 }, asOf })
        .success,
    ).toBe(false);
  });

  it('remove takes the words, at most 120 characters', () => {
    expect(SearchHistoryRemove.safeParse({ q: 'hp' }).success).toBe(true);
    expect(SearchHistoryRemove.safeParse({ q: '' }).success).toBe(false);
    expect(SearchHistoryRemove.safeParse({ q: 'x'.repeat(121) }).success).toBe(false);
    expect(SearchHistoryRemove.safeParse({ q: 'hp', firmId: id(1) }).success).toBe(false);
  });

  it('rememberSearch puts the newest first, once, at most 10', () => {
    expect(rememberSearch(['a', 'b'], 'B')).toEqual(['b', 'a']);
    expect(rememberSearch(['a'], '  Hp   Laptop ')).toEqual(['hp laptop', 'a']);
    expect(rememberSearch(['a'], '   ')).toEqual(['a']);
    const ten = Array.from({ length: 10 }, (_, i) => `q${i}`);
    const next = rememberSearch(ten, 'new');
    expect(next).toHaveLength(10);
    expect(next[0]).toBe('new');
    expect(next).not.toContain('q9');
  });

  it('forgetSearch removes one', () => {
    expect(forgetSearch(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });

  it('search_history_clear is a server event with no props', () => {
    expect(SERVER_EVENT_KINDS).toContain('search_history_clear');
    expect(USAGE_EVENT_KINDS).toContain('search_history_clear');
    expect(usagePropsOk('search_history_clear', {})).toBe(true);
    expect(usagePropsOk('search_history_clear', { q: 'x' })).toBe(false);
  });
});

describe('Buy again (Ruling 406)', () => {
  it('takes an order, one line of an order, or an invoice', () => {
    expect(BuyAgain.safeParse({ orderId: id(1) }).success).toBe(true);
    expect(BuyAgain.safeParse({ orderId: id(1), lineNo: 2 }).success).toBe(true);
    expect(BuyAgain.safeParse({ documentId: id(1) }).success).toBe(true);
    expect(BuyAgain.safeParse({}).success).toBe(false);
    expect(BuyAgain.safeParse({ orderId: id(1), documentId: id(2) }).success).toBe(false);
    expect(BuyAgain.safeParse({ orderId: id(1), lineNo: 0 }).success).toBe(false);
    expect(BuyAgain.safeParse({ orderId: id(1), firmId: id(2) }).success).toBe(false);
  });

  it('summary: "4 items added · 1 no longer listed", never a stock word', () => {
    expect(buyAgainSummary(4, 1)).toBe('4 items added · 1 no longer listed');
    expect(buyAgainSummary(1, 0)).toBe('1 item added');
    expect(buyAgainSummary(0, 2)).toBe('Nothing added · 2 no longer listed');
    expect(buyAgainSummary(0, 0)).toBe('Nothing added');
    for (const [a, s] of [
      [4, 1],
      [0, 3],
      [1, 0],
    ] as const)
      expect(buyAgainSummary(a, s)).not.toMatch(BANNED_ORDER_WORDS);
  });
});
