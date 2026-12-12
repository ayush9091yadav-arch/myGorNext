import { describe, expect, test } from 'vitest';
import {
  railBrandSlug,
  railGroupPath,
  aboutItem,
  brandSlugOf,
  productRailItems,
  productRails,
  productSpecs,
  specValue,
  type Product,
  type ProductCard,
} from '../src/index.js';

const id = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: id(n),
  name: `Nimbus Book ${n}`,
  brand: 'Nimbus',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const priced = (n: number, amount: string, over: Partial<ProductCard> = {}) =>
  card(n, { price: { amountInclGst: amount, from: '2026-11-01' }, ...over });

const product = (over: Partial<Product> = {}): Product => ({
  ...priced(1, '64000.00'),
  name: 'Laptop Nimbus 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)',
  partNo: null,
  warranty: null,
  category: 'IT',
  group: { slug: 'laptop', name: 'Laptop' },
  photos: [],
  offers: [],
  ...over,
});

describe('placeholder values (Ruling 387)', () => {
  test.each(['#', '-', '--', 'NA', 'na', 'N/A', '', '   ', '0', ' # '])('%j is missing', (v) => {
    expect(specValue(v)).toBeNull();
  });
  test('real values are kept, trimmed', () => {
    expect(specValue('1+10 Yrs')).toBe('1+10 Yrs');
    expect(specValue(' 3 Yrs ')).toBe('3 Yrs');
    expect(specValue('10')).toBe('10');
    expect(specValue(null)).toBeNull();
    expect(specValue(undefined)).toBeNull();
  });
  test('the Specifications table hides a "#" warranty and an empty part number', () => {
    const rows = productSpecs(product({ warranty: '#', partNo: '', model: '15-AB12' }), 'IT');
    // review P1 point 40: the whole name last, as the title is short
    expect(rows.map(([k]) => k)).toEqual([
      'Brand',
      'Category',
      'Product type',
      'Model',
      'Full name',
    ]);
    expect(rows.some(([, v]) => v === '#')).toBe(false);
  });
  test('a real warranty shows', () => {
    const rows = productSpecs(product({ warranty: '1+10 Yrs' }), 'IT');
    expect(rows).toContainEqual(['Warranty', '1+10 Yrs']);
  });
});

describe('About this item (Ruling 387)', () => {
  test('the name’s bracketed list, verbatim, one point per part', () => {
    expect(aboutItem(product().name)).toEqual([
      'Core 3 100U',
      '8Gb',
      '512Gb Ssd',
      '15.6" FHD',
      'W11+Office 2024',
      'Silver',
    ]);
  });
  test('nothing for a name without such a list', () => {
    expect(
      aboutItem('Air Conditioner BPL SAC 19K Inverter 1.5 Ton 3 Star (BAS-V193ABFG5)'),
    ).toEqual([]);
    expect(aboutItem('Refrigerator Toshiba GR-RS696WE-PMI(06) SBS-563L Morandi Grey')).toEqual([]);
    expect(aboutItem('Midea Air Fryer MF-CN40D2 Digital Black 5L')).toEqual([]);
  });
  test('placeholders and repeats are left out', () => {
    expect(aboutItem('X (8Gb/#/8Gb/-/W11)')).toEqual(['8Gb', 'W11']);
  });
});

describe('product rails (Ruling 387)', () => {
  test('similar, more from the brand (once its slug is known); no offers rail (review P1 38)', () => {
    const p = product();
    expect(productRails(p, null).map((r) => r.id)).toEqual(['similar']);
    const rails = productRails(p, 'nimbus');
    expect(rails.map((r) => [r.id, r.title, r.query])).toEqual([
      ['similar', 'Similar products', { group: 'laptop' }],
      ['brand', 'More from Nimbus', { brand: 'nimbus' }],
    ]);
  });
  test('the brand slug comes from the facet by name', () => {
    expect(brandSlugOf([{ slug: 'hp', name: 'HP' }], 'hp')).toBe('hp');
    expect(brandSlugOf([{ slug: 'hp', name: 'HP' }], 'Dell')).toBeNull();
  });
  test('similar (Ruling 415): the API spec order is kept, the product left out, why kept', () => {
    const p = product();
    const items = [
      { ...priced(2, '90000.00', { brand: 'Orbit' }), why: 'Core 3 · 8 GB · 512 GB · 15.6"' },
      { ...priced(1, '64000.00'), why: null },
      { ...priced(4, '66000.00'), why: 'Core 3 · 8 GB · 1 TB · 15.6"' },
      { ...card(5), why: null },
    ];
    const out = productRailItems(p, [{ id: 'similar', items }]);
    expect(out['similar']!.map((c) => c.id)).toEqual([2, 4, 5].map(id));
    expect(out['similar']![0]!.why).toBe('Core 3 · 8 GB · 512 GB · 15.6"');
  });
  test('never the product itself; fewer than 2 cards drops the rail; no repeats lead a rail', () => {
    const p = product();
    const out = productRailItems(p, [
      {
        id: 'similar',
        items: [priced(1, '64000.00'), priced(2, '65000.00'), priced(3, '70000.00')],
      },
      { id: 'brand', items: [priced(1, '64000.00'), priced(2, '65000.00'), priced(9, '9000.00')] },
      { id: 'group-offers', items: [priced(1, '64000.00'), priced(4, '1.00')] },
    ]);
    expect(out['similar']!.map((c) => c.id)).toEqual([2, 3].map(id));
    expect(out['brand']!.map((c) => c.id)).toEqual([9, 2].map(id));
    expect(out['group-offers']).toEqual([]);
    for (const r of Object.values(out)) expect(r.some((c) => c.id === p.id)).toBe(false);
  });
  test('a rail whose cards are all shown above is left out', () => {
    const out = productRailItems(product(), [
      { id: 'similar', items: [priced(2, '1.00'), priced(3, '2.00')] },
      { id: 'group-offers', items: [priced(2, '1.00'), priced(3, '2.00')] },
    ]);
    expect(out['group-offers']).toEqual([]);
  });
});

describe('product page rails without a waterfall (owner 12-12-2026)', () => {
  const brands = [{ slug: 'asus', name: 'ASUS' }];
  const group = { slug: 'laptops', name: 'Laptops' };
  test("the product's own brand slug: no group list read first", () => {
    expect(railBrandSlug({ brand: 'ASUS', brandSlug: 'asus' })).toBe('asus');
    expect(railGroupPath({ brandSlug: 'asus', group })).toBeNull();
  });
  test('an older API without the slug: the group list read, then its brand facet', () => {
    expect(railGroupPath({ group })).toBe('/catalogue/products?group=laptops');
    expect(railBrandSlug({ brand: 'ASUS' })).toBeNull();
    expect(railBrandSlug({ brand: ' asus ' }, brands)).toBe('asus');
  });
});
