import { describe, expect, test } from 'vitest';
import * as shared from '../src/index.js';
import {
  BANNED_CATALOGUE_WORDS,
  catalogueBannedWords,
  CATALOGUE_PAGE,
  CatalogueFeed,
  CatalogueHome,
  NEW_LAUNCH_DAYS,
  Product,
  ProductCard,
  ProductPrice,
  ProductResponse,
  ProductsQuery,
  ProductsResponse,
  STOCK_KEY,
  stockKeysIn,
} from '../src/index.js';

const asOf = '2026-11-22T10:00:00.000Z';
const id = '00000000-0000-4000-8000-000000000001';

const feed = () => ({
  v: 1,
  generatedAt: '2026-11-22T10:00:00Z',
  photoHost: 'photos.example.test',
  brands: [{ code: 'B1', name: 'Brand One', listed: true }],
  groups: [{ code: 'G1', name: 'Laptops', listed: true, category: 'IT' }],
  items: [
    {
      code: 'ITEM-1',
      name: 'Laptop i5 16GB 512GB',
      model: 'LX-15',
      partNo: 'P-1',
      warranty: '1 year',
      brand: 'B1',
      group: 'G1',
      displayStatus: 'Enabled',
      createdOn: '2026-11-01',
      nlc: 52000,
      nlcFrom: '2026-11-01',
      photos: ['https://photos.example.test/a.jpg'],
    },
  ],
});

const card = {
  id,
  name: 'Laptop',
  brand: 'Brand One',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
};

describe('catalogue contracts', () => {
  test('feed accepts a good v1 document', () => {
    expect(CatalogueFeed.safeParse(feed()).success).toBe(true);
  });

  test('an item category is optional and one of IT, CE, SDA or OTHER (Ruling 281)', () => {
    for (const category of ['IT', 'CE', 'SDA', 'OTHER']) {
      const f = feed();
      (f.items[0] as Record<string, unknown>).category = category;
      expect(CatalogueFeed.safeParse(f).success).toBe(true);
    }
    for (const category of ['it', 'COOLER', '', null]) {
      const f = feed();
      (f.items[0] as Record<string, unknown>).category = category;
      expect(CatalogueFeed.safeParse(f).success).toBe(false);
    }
  });

  test('feed rejects an extra key and a stock-like key', () => {
    const extraTop = { ...feed(), note: 'x' };
    expect(CatalogueFeed.safeParse(extraTop).success).toBe(false);
    for (const key of ['qty', 'stockQty', 'warehouse', 'onHand', 'open_box', 'available']) {
      const f = feed();
      (f.items[0] as Record<string, unknown>)[key] = 1;
      expect(CatalogueFeed.safeParse(f).success).toBe(false);
      expect(stockKeysIn(f)).toEqual([`items.0.${key}`]);
    }
    const g = feed();
    (g.brands[0] as Record<string, unknown>).extra = true;
    expect(CatalogueFeed.safeParse(g).success).toBe(false);
    expect(CatalogueFeed.safeParse({ ...feed(), v: 2 }).success).toBe(false);
  });

  test('stock keys are found anywhere in raw JSON, values are not keys', () => {
    expect(stockKeysIn({ a: [{ b: { Open_Box: 1 } }] })).toEqual(['a.0.b.Open_Box']);
    expect(stockKeysIn({ name: 'in stock', note: ['qty'] })).toEqual([]);
    expect(stockKeysIn(feed())).toEqual([]);
    for (const k of [
      'qty',
      'Quantity',
      'stock',
      'warehouseCode',
      'on_hand',
      'onhand',
      'openBox',
      'isAvailable',
    ]) {
      expect(STOCK_KEY.test(k)).toBe(true);
    }
  });

  test('feed bounds: at most 6 photos, whole non-negative NLC', () => {
    const f = feed();
    f.items[0]!.photos = Array.from(
      { length: 7 },
      (_, i) => `https://photos.example.test/${i}.jpg`,
    );
    expect(CatalogueFeed.safeParse(f).success).toBe(false);
    for (const nlc of [-1, 1.5]) {
      const h = feed();
      h.items[0]!.nlc = nlc;
      expect(CatalogueFeed.safeParse(h).success).toBe(false);
    }
  });

  test('price fields are GST-inclusive money or null', () => {
    expect(ProductPrice.safeParse({ amountInclGst: '52000.00', from: '2026-11-01' }).success).toBe(
      true,
    );
    expect(ProductPrice.safeParse({ amountInclGst: null, from: null }).success).toBe(true);
    for (const amountInclGst of [52000, '52000', '-1.00']) {
      expect(ProductPrice.safeParse({ amountInclGst, from: null }).success).toBe(false);
    }
    expect(ProductPrice.safeParse({ amountInclGst: '1.00', from: '01-11-2026' }).success).toBe(
      false,
    );
  });

  test('a card without price keys is valid (non-price roles); withheld only when stale', () => {
    const r = ProductCard.parse(card);
    expect('price' in r).toBe(false);
    expect('priceWithheld' in r).toBe(false);
    // owner 21-11-2026: no price-view limit, so 'limit' is gone (Ruling 114)
    expect(ProductCard.safeParse({ ...card, priceWithheld: 'limit' }).success).toBe(false);
    expect(ProductCard.safeParse({ ...card, priceWithheld: 'stale' }).success).toBe(true);
    expect(ProductCard.safeParse({ ...card, priceWithheld: 'other' }).success).toBe(false);
  });

  test('product carries specs and at most 6 photos', () => {
    const p = {
      ...card,
      partNo: null,
      warranty: '1 year',
      category: 'IT',
      group: { slug: 'laptops', name: 'Laptops' },
      photos: [{ id }],
      offers: [],
    };
    expect(ProductResponse.safeParse({ data: p, asOf }).success).toBe(true);
    expect(Product.safeParse({ ...p, category: 'TOYS' }).success).toBe(false);
    expect(
      Product.safeParse({ ...p, photos: Array.from({ length: 7 }, () => ({ id })) }).success,
    ).toBe(false);
  });

  test('list and home responses are capped', () => {
    const items = Array.from({ length: CATALOGUE_PAGE + 1 }, () => card);
    const list = (n: number) => ({
      data: { items: items.slice(0, n), nextCursor: null, total: n, facets: { brands: [] } },
      asOf,
    });
    expect(ProductsResponse.safeParse(list(CATALOGUE_PAGE)).success).toBe(true);
    expect(ProductsResponse.safeParse(list(CATALOGUE_PAGE + 1)).success).toBe(false);
    const home = (n: number) => ({
      data: {
        categories: [
          {
            code: 'IT',
            name: 'IT',
            groups: [{ slug: 'laptops', name: 'Laptops', count: 3, photo: null }],
          },
        ],
        newLaunches: Array.from({ length: n }, () => card),
        boughtBefore: [],
        offers: [],
        bundles: [],
      },
      asOf,
    });
    expect(CatalogueHome.safeParse(home(20)).success).toBe(true);
    expect(CatalogueHome.safeParse(home(21)).success).toBe(false);
  });

  test('products query refuses unknown keys and bad slugs', () => {
    expect(ProductsQuery.safeParse({}).success).toBe(true);
    expect(
      ProductsQuery.safeParse({
        q: 'i5 16gb 512',
        category: 'IT',
        group: 'laptops',
        brand: 'brand-one',
        sort: 'price_asc',
      }).success,
    ).toBe(true);
    expect(ProductsQuery.safeParse({ stock: 'in' }).success).toBe(false);
    expect(ProductsQuery.safeParse({ sort: 'popularity' }).success).toBe(false);
    expect(ProductsQuery.safeParse({ sort: 'availability' }).success).toBe(false);
    for (const slug of ['Laptops', '../x', 'a_b', '', 'x'.repeat(61)]) {
      expect(ProductsQuery.safeParse({ group: slug }).success).toBe(false);
      expect(ProductsQuery.safeParse({ brand: slug }).success).toBe(false);
    }
    expect(ProductsQuery.safeParse({ q: 'x'.repeat(121) }).success).toBe(false);
    expect(ProductsQuery.safeParse({ cursor: 'x'.repeat(201) }).success).toBe(false);
  });

  test('constants', () => {
    expect('PRICE_BUDGET' in shared).toBe(false);
    expect(CATALOGUE_PAGE).toBe(25);
    expect(NEW_LAUNCH_DAYS).toBe(60);
    for (const w of [
      'Add to cart',
      'Buy now',
      'In stock',
      'Coming soon',
      'Scheme',
      'MRP',
      '10% off',
      'Stay tuned',
    ]) {
      expect(BANNED_CATALOGUE_WORDS.test(w)).toBe(true);
    }
    expect(BANNED_CATALOGUE_WORDS.test('Indicative · invoice price is final')).toBe(false);
  });

  test('with ordering on only "Add to cart" is allowed (Ruling 263)', () => {
    expect(catalogueBannedWords(false)).toBe(BANNED_CATALOGUE_WORDS);
    const on = catalogueBannedWords(true);
    expect(on.test('Add to cart')).toBe(false);
    expect(on.test('Buy again')).toBe(false);
    for (const w of ['Buy now', 'Order now', 'In stock', 'Available', 'Delivery', 'Scheme', 'MRP'])
      expect(on.test(w), w).toBe(true);
  });
});
