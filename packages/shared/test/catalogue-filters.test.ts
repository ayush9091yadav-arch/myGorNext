import { describe, expect, test } from 'vitest';
import {
  BANNED_CATALOGUE_WORDS,
  PRICE_BANDS,
  ProductsQuery,
  ProductsResponse,
  filterChips,
  filterCount,
  forRole,
  joinValues,
  listQueryString,
  listValues,
  parseListParams,
  priceRangeLabel,
  stockKeysIn,
  toggleValue,
  withPriceRange,
  withoutFilters,
} from '../src/index.js';

const params = (qs: string) => {
  const p = new URLSearchParams(qs);
  return (k: string) => p.get(k);
};

describe('Ruling 342: the list filters', () => {
  test('the query takes comma lists of brands and groups, a price range and new=1', () => {
    expect(ProductsQuery.safeParse({ brand: 'hp,asus', group: 'laptop,aio' }).success).toBe(true);
    expect(
      ProductsQuery.safeParse({ minPrice: '10000', maxPrice: '25000', new: '1' }).success,
    ).toBe(true);
    for (const bad of [
      { brand: 'hp,' },
      { brand: ',hp' },
      { brand: 'HP' },
      { brand: Array.from({ length: 11 }, (_, n) => `b${n}`).join(',') },
      { group: 'a,,b' },
      { minPrice: '0' },
      { minPrice: '-1' },
      { minPrice: '9.5' },
      { maxPrice: '1000000000' },
      { new: '0' },
      { stock: '1' },
      { available: 'true' },
      { inStock: '1' },
    ])
      expect(ProductsQuery.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  test('facets: categories and groups default to empty for an older API, and carry no stock key', () => {
    const old = {
      data: { items: [], nextCursor: null, total: 0, facets: { brands: [] } },
      asOf: '2026-11-23T08:00:00.000Z',
    };
    const r = ProductsResponse.parse(old);
    expect(r.data.facets).toEqual({ brands: [], categories: [], groups: [] });
    expect(stockKeysIn(r)).toEqual([]);
  });

  test('comma lists keep one order, no repeats, at most 10', () => {
    expect(listValues(undefined)).toEqual([]);
    expect(listValues('hp,asus,hp')).toEqual(['hp', 'asus']);
    expect(joinValues(['hp', 'asus', 'hp'])).toBe('asus,hp');
    expect(joinValues([])).toBeUndefined();
    expect(toggleValue('asus,hp', 'hp')).toBe('asus');
    expect(toggleValue('asus', 'asus')).toBeUndefined();
    expect(toggleValue(undefined, 'lg')).toBe('lg');
    expect(toggleValue('hp', 'asus')).toBe('asus,hp');
  });

  test('the path has the filters in a fixed order', () => {
    expect(
      listQueryString({
        sort: 'price_asc',
        maxPrice: '25000',
        minPrice: '10000',
        new: '1',
        has: 'offer',
        brand: 'asus,hp',
        category: 'IT',
      }),
    ).toBe(
      'category=IT&brand=asus%2Chp&has=offer&new=1&minPrice=10000&maxPrice=25000&sort=price_asc',
    );
  });

  test('price words: bands and a custom range', () => {
    expect(PRICE_BANDS.map((b) => priceRangeLabel(b.min, b.max))).toEqual([
      'Under ₹10,000',
      '₹10,000 to ₹25,000',
      '₹25,000 to ₹50,000',
      '₹50,000 to ₹1,00,000',
      '₹1,00,000 and above',
    ]);
    expect(withPriceRange({ q: 'x' }, 30000, 20000)).toEqual({
      q: 'x',
      minPrice: '20000',
      maxPrice: '30000',
    });
    expect(withPriceRange({ minPrice: '5', maxPrice: '9' })).toEqual({});
    expect(withPriceRange({}, 0, 1.5)).toEqual({});
  });

  test('roles without prices never ask for a price range or a price order', () => {
    const q = { brand: 'hp', minPrice: '1000', maxPrice: '5000', sort: 'price_desc' as const };
    for (const role of ['accounts', 'viewer'] as const)
      expect(forRole(q, role)).toEqual({ brand: 'hp' });
    for (const role of ['owner', 'purchaser'] as const) expect(forRole(q, role)).toEqual(q);
    expect(forRole({ minPrice: '9000', maxPrice: '100' }, 'owner')).toEqual({
      minPrice: '100',
      maxPrice: '9000',
    });
  });

  test('a link is read back; anything the API would refuse is dropped', () => {
    expect(
      parseListParams(
        params(
          'q=%20i5%20%2016gb&category=IT&brand=hp,asus,hp&group=laptop&has=offer&new=1&minPrice=10000&maxPrice=25000&sort=price_asc&stock=1',
        ),
        'owner',
      ),
    ).toEqual({
      q: 'i5 16gb',
      category: 'IT',
      brand: 'asus,hp',
      group: 'laptop',
      has: 'offer',
      new: '1',
      minPrice: '10000',
      maxPrice: '25000',
      sort: 'price_asc',
    });
    expect(
      parseListParams(params('brand=HP&minPrice=10000&sort=price_asc&new=yes&has=stock'), 'viewer'),
    ).toEqual({});
  });

  test('applied filters as chips, each with the list without it', () => {
    const q = {
      q: 'laptop',
      category: 'IT' as const,
      group: 'aio,laptop',
      brand: 'hp',
      minPrice: '10000',
      has: 'offer' as const,
      new: '1' as const,
    };
    expect(filterCount(q)).toBe(7);
    const chips = filterChips(q, {
      brands: [{ slug: 'hp', name: 'HP' }],
      groups: [{ slug: 'laptop', name: 'Laptop' }],
    });
    expect(chips.map((c) => c.label)).toEqual([
      'IT',
      'Aio',
      'Laptop',
      'HP',
      '₹10,000 and above',
      'With customer offer',
      'New launches',
    ]);
    expect(chips[3]?.without).toEqual({
      q: 'laptop',
      category: 'IT',
      group: 'aio,laptop',
      minPrice: '10000',
      has: 'offer',
      new: '1',
    });
    expect(withoutFilters({ ...q, sort: 'newest', offer: 'x' })).toEqual({
      q: 'laptop',
      sort: 'newest',
      offer: 'x',
    });
    // No chip says stock, availability or a scheme.
    for (const c of chips) expect(c.label).not.toMatch(BANNED_CATALOGUE_WORDS);
  });
});
