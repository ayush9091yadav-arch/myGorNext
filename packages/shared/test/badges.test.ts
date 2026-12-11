import { describe, expect, test } from 'vitest';
import {
  BADGE_A11Y,
  BADGE_LABEL,
  BADGE_ORDER,
  BESTSELLER,
  ProductCard,
  ProductsQuery,
  CARD_BADGES_MAX,
  cardBadges,
  filterChips,
  filterCount,
  listQueryString,
  parseListParams,
  productBadges,
  rankBestsellers,
} from '../src/index.js';

const none = { offerCount: 0, isNew: false, bundle: null };
const all = {
  offerCount: 2,
  isBestseller: true,
  isNew: true,
  isBack: true,
  bundle: { addOns: [] },
};

describe('Ruling 408: badge priority and cap', () => {
  test('order is Bestseller > New > Back in stock > Bundle > Customer offer (review P0 5)', () => {
    expect(BADGE_ORDER).toEqual(['bestseller', 'new', 'back', 'bundle', 'offer']);
    // owner 11-12-2026: no Customer offer badge anywhere
    expect(productBadges(all)).toEqual(['bestseller', 'new', 'back', 'bundle']);
  });
  test('Ruling 441: a card shows one tag, the highest by priority', () => {
    expect(CARD_BADGES_MAX).toBe(1);
    expect(cardBadges(all)).toEqual(['bestseller']);
    expect(cardBadges({ ...none, offerCount: 1, isNew: true })).toEqual(['new']);
    expect(cardBadges({ ...none, offerCount: 1, bundle: {} })).toEqual(['bundle']);
    expect(cardBadges({ ...none, isBack: true, bundle: {} })).toEqual(['back']);
    expect(cardBadges({ ...none, offerCount: 2 })).toEqual([]); // owner 27-11: no Customer offer badge on cards
    expect(cardBadges(none)).toEqual([]);
  });
  test('each badge on its own', () => {
    expect(productBadges({ ...none, offerCount: 1 })).toEqual([]);
    expect(productBadges({ ...none, isBestseller: true })).toEqual(['bestseller']);
    expect(productBadges({ ...none, isNew: true })).toEqual(['new']);
    expect(productBadges({ ...none, isBack: true })).toEqual(['back']);
    expect(productBadges({ ...none, bundle: {} })).toEqual(['bundle']);
  });
  test('labels and screen-reader names; never a price or a figure', () => {
    expect(BADGE_LABEL).toEqual({
      offer: 'Customer offer',
      bestseller: 'Bestseller',
      new: 'New',
      back: 'Back in stock',
      bundle: 'Bundle',
    });
    for (const b of BADGE_ORDER) {
      expect(BADGE_A11Y[b].length).toBeGreaterThan(3);
      expect(`${BADGE_LABEL[b]} ${BADGE_A11Y[b]}`).not.toMatch(/\d|₹|price|%/i);
    }
  });
  test('an older API without the new card fields reads as no bestseller, not back', () => {
    const card = ProductCard.parse({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'X',
      brand: 'B',
      model: null,
      photo: null,
      isNew: false,
      bundle: null,
      offerCount: 0,
    });
    expect(card.isBestseller).toBe(false);
    expect(card.isBack).toBe(false);
    expect(productBadges(card)).toEqual([]);
  });
});

describe('Ruling 408: the bestseller rule', () => {
  const groupOf = (n: number, group = 'g1', prefix = 'I'): Map<string, string> =>
    new Map(Array.from({ length: n }, (_, i) => [`${prefix}${String(i).padStart(3, '0')}`, group]));

  test('the rule constants', () => {
    expect(BESTSELLER).toEqual({ days: 30, share: 0.1, minBuyers: 3, staleDays: 2 });
  });

  test('top 10% of the group by units (20 listed -> 2 slots)', () => {
    const g = groupOf(20);
    const sales = [...g.keys()].map((code, i) => ({ code, units: 100 - i, buyers: 5 }));
    expect([...rankBestsellers(sales, g)]).toEqual([
      ['I000', 1],
      ['I001', 2],
    ]);
  });

  test('rounded up, at least one slot in a small group', () => {
    const g = groupOf(3);
    const sales = [...g.keys()].map((code, i) => ({ code, units: 10 + i, buyers: 4 }));
    expect([...rankBestsellers(sales, g)]).toEqual([['I002', 1]]);
    const g11 = groupOf(11);
    const s11 = [...g11.keys()].map((code, i) => ({ code, units: 50 - i, buyers: 3 }));
    expect(rankBestsellers(s11, g11).size).toBe(2);
  });

  test('one big order is not a bestseller: under 3 firms is left out', () => {
    const g = groupOf(10);
    const ranked = rankBestsellers(
      [
        { code: 'I000', units: 500, buyers: 1 },
        { code: 'I001', units: 400, buyers: 2 },
        { code: 'I002', units: 5, buyers: 3 },
      ],
      g,
    );
    expect([...ranked]).toEqual([['I002', 1]]);
  });

  test('ranked within each item group, not across groups', () => {
    const g = new Map([...groupOf(10, 'laptops', 'L'), ...groupOf(10, 'mice', 'M')]);
    const ranked = rankBestsellers(
      [
        { code: 'L000', units: 900, buyers: 9 },
        { code: 'L001', units: 800, buyers: 9 },
        { code: 'M000', units: 7, buyers: 3 },
      ],
      g,
    );
    expect([...ranked]).toEqual([
      ['L000', 1],
      ['M000', 1],
    ]);
  });

  test('items not listed, zero or negative units are ignored; ties by firms then code', () => {
    const g = groupOf(20);
    const ranked = rankBestsellers(
      [
        { code: 'X999', units: 1000, buyers: 50 },
        { code: 'I005', units: 0, buyers: 9 },
        { code: 'I006', units: -3, buyers: 9 },
        { code: 'I003', units: 10, buyers: 4 },
        { code: 'I002', units: 10, buyers: 4 },
        { code: 'I001', units: 10, buyers: 3 },
      ],
      g,
    );
    expect([...ranked]).toEqual([
      ['I002', 1],
      ['I003', 2],
    ]);
  });

  test('no sales, no bestsellers', () => {
    expect(rankBestsellers([], groupOf(5)).size).toBe(0);
  });
});

describe('Ruling 408: the Bestsellers filter', () => {
  const get = (qs: string) => {
    const p = new URLSearchParams(qs);
    return (k: string) => p.get(k);
  };
  test('best=1 is a list filter with its chip', () => {
    expect(ProductsQuery.safeParse({ best: '1' }).success).toBe(true);
    expect(ProductsQuery.safeParse({ best: '0' }).success).toBe(false);
    expect(parseListParams(get('best=1&new=1'), 'viewer')).toEqual({ best: '1', new: '1' });
    expect(listQueryString({ new: '1', best: '1' })).toBe('new=1&best=1');
    expect(filterCount({ best: '1' })).toBe(1);
    const chips = filterChips({ best: '1', q: 'mouse' });
    expect(chips).toEqual([{ key: 'best', label: 'Bestsellers', without: { q: 'mouse' } }]);
  });
});
