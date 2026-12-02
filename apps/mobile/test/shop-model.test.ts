import { describe, expect, it } from 'vitest';
import type { CatalogueHome, OfferCard, ProductCard } from '@mygronext/shared';
import * as m from '../src/shop/model';

const card = (id: string): ProductCard => ({
  specLine: null,
  id,
  name: `Item ${id}`,
  brand: 'Nova',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
});
const offer = (id: string, brand = 'nova'): OfferCard => ({
  id,
  brand: { slug: brand, name: brand.toUpperCase() },
  category: 'IT',
  title: `Offer ${id}`,
  type: 'card_cashback',
  audience: 'customers',
  headline: '₹2,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
});
const home = (over: Partial<CatalogueHome['data']> = {}): CatalogueHome['data'] => ({
  categories: [
    {
      code: 'IT',
      name: 'IT',
      groups: [
        { slug: 'laptops', name: 'Laptops', count: 40, photo: null },
        { slug: 'bags', name: 'Bags', count: 0, photo: null },
      ],
    },
    {
      code: 'CE',
      name: 'Consumer electronics',
      groups: [{ slug: 'tvs', name: 'TVs', count: 12, photo: null }],
    },
  ],
  newLaunches: [card('n1')],
  boughtBefore: [card('b1')],
  offers: [offer('o1')],
  bundles: [card('x1')],
  ...over,
});

describe('shop route stack (Ruling 131)', () => {
  it('push, pop and back to the Shop menu', () => {
    let s = m.push([m.SHOP_ROOT], { name: 'products', query: { category: 'IT' } });
    s = m.push(s, { name: 'product', id: 'p1' });
    expect(s.map((r) => r.name)).toEqual(['shop', 'products', 'product']);
    expect(m.topOf(s)).toEqual({ name: 'product', id: 'p1' });
    expect(m.pop(s)?.map((r) => r.name)).toEqual(['shop', 'products']);
    expect(m.pop([m.SHOP_ROOT])).toBeNull();
    expect(m.push(s, { name: 'shop', code: 'CE' })).toEqual([{ name: 'shop', code: 'CE' }]);
  });

  it('the same screen twice is one entry; the stack is bounded', () => {
    const s = m.push(m.push([m.SHOP_ROOT], { name: 'bought' }), { name: 'bought' });
    expect(s).toHaveLength(2);
    let deep = [m.SHOP_ROOT];
    for (let i = 0; i < 40; i++) deep = m.push(deep, { name: 'product', id: `p${i}` });
    expect(deep).toHaveLength(m.MAX_DEPTH);
    expect(deep[0]).toEqual(m.SHOP_ROOT);
    expect(m.topOf(deep)).toEqual({ name: 'product', id: 'p39' });
  });
});

describe('list titles and search', () => {
  it('as on the web', () => {
    expect(m.listTitle({ q: 'i5 16gb' })).toBe('Results for “i5 16gb”');
    expect(m.listTitle({ has: 'bundle' })).toBe('Bundles');
    expect(m.listTitle({ offer: 'x' })).toBe('Products in this offer');
    expect(m.listTitle({ offer: 'x' }, { offer: 'Diwali cashback' })).toBe('Diwali cashback');
    expect(m.listTitle({ category: 'SDA' })).toBe('Small domestic appliances');
    expect(m.listTitle({ category: 'IT', group: 'air-conditioners' })).toBe('Air conditioners');
    expect(m.listTitle({ sort: 'newest' })).toBe('Newest products');
    expect(m.listTitle({})).toBe('All products');
  });

  it('search text is trimmed and capped; blank is nothing', () => {
    expect(m.cleanSearch('  i5   16gb ')).toBe('i5 16gb');
    expect(m.cleanSearch('   ')).toBeNull();
    expect(m.cleanSearch('x'.repeat(200))).toHaveLength(120);
  });
});

describe('home rails (Rulings 127, 137)', () => {
  it('review P1 points 7, 8: Buy again first, then categories, bundles, new launches; no brand offers', () => {
    const rails = m.homeRails(home());
    expect(rails.map((r) => r.id)).toEqual([
      'buy-again',
      'shop-by-category',
      'bundles',
      'new-launches',
    ]);
    expect(rails[0]?.title).toBe('Buy again');
    const tiles = rails[1];
    expect(tiles?.kind === 'tiles' && tiles.groups.map((g) => g.slug)).toEqual(['laptops', 'tvs']);
  });

  it('an empty rail is left out, never a placeholder', () => {
    const rails = m.homeRails(home({ offers: [], bundles: [], boughtBefore: [], categories: [] }));
    expect(rails.map((r) => r.id)).toEqual(['new-launches']);
    expect(
      m.homeRails(
        home({ offers: [], bundles: [], boughtBefore: [], newLaunches: [], categories: [] }),
      ),
    ).toEqual([]);
  });
});

describe('sort chips (Ruling 134)', () => {
  it('Ruling 413: Bestsellers and Offers first for every role, with short labels', () => {
    for (const r of ['owner', 'purchaser', 'accounts', 'viewer'] as const)
      expect(m.sortChips(r, {}, false).slice(0, 3)).toEqual(['newest', 'bestseller', 'offers']);
    expect(m.SORT_CHIP.bestseller).toBe('Bestsellers');
    expect(m.SORT_CHIP.offers).toBe('Offers first');
    expect(m.SORT_CHIP.newest).toBe('Newest');
  });

  it('price orders only for price roles', () => {
    expect(m.sortChips('owner', {}, false)).toEqual([
      'newest',
      'bestseller',
      'offers',
      'name',
      'price_asc',
      'price_desc',
    ]);
    expect(m.sortChips('purchaser', { q: 'tv' }, false)[0]).toBe('relevance');
    expect(m.sortChips('accounts', {}, false)).toEqual(['newest', 'bestseller', 'offers', 'name']);
    expect(m.sortChips('viewer', { q: 'tv' }, false)).toEqual([
      'relevance',
      'bestseller',
      'newest',
      'offers',
      'name',
    ]);
  });

  it('price orders hide once prices are withheld, except the open one', () => {
    expect(m.sortChips('owner', {}, true)).toEqual(['newest', 'bestseller', 'offers', 'name']);
    expect(m.sortChips('owner', { sort: 'price_asc' }, true)).toEqual([
      'newest',
      'bestseller',
      'offers',
      'name',
      'price_asc',
    ]);
  });
});

describe('offers by brand', () => {
  it('keeps the list order inside each brand', () => {
    const g = m.byBrand([offer('1', 'a'), offer('2', 'b'), offer('3', 'a')]);
    expect(g.map((x) => [x.slug, x.offers.map((o) => o.id)])).toEqual([
      ['a', ['1', '3']],
      ['b', ['2']],
    ]);
  });
});
