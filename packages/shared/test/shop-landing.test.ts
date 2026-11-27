import { describe, expect, test } from 'vitest';
import {
  BANNED_CATALOGUE_WORDS,
  bestPhoto,
  budgetPick,
  landingQuads,
  Role,
  can,
  landingBundleLinks,
  landingCounts,
  landingPriceBands,
  landingRails,
  freshFirst,
  moreRails,
  newArrivals,
  productsPath,
  uniqueCards,
  type ProductCard,
} from '../src/index.js';

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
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
const priced = (n: number, amount: string) =>
  card(n, { price: { amountInclGst: amount, from: '2026-11-01' } });

const g = (slug: string, count: number) => ({ slug, name: slug.toUpperCase(), count });

describe('shop landing (Ruling 373)', () => {
  test('rails: new, groups of 3+ biggest first, no offers rail (review P1 29), no bundles without any', () => {
    const rails = landingRails({
      category: 'CE',
      categoryName: 'Consumer electronics',
      groups: [g('tv', 12), g('fridge', 28), g('ac', 6), g('fryer', 1), g('washer', 19)],
      brands: [g('nova', 40), g('orbit', 39)],
      total: 79,
      bundles: false,
    });
    expect(rails.map((r) => r.id)).toEqual([
      'new',
      'group-fridge',
      'group-washer',
      'group-tv',
      'group-ac',
    ]);
    expect(rails[1]?.query).toEqual({ category: 'CE', group: 'fridge' });
    expect(rails[0]).toMatchObject({ source: 'first', query: { category: 'CE', new: '1' } });
    expect(rails.some((r) => r.query.has === 'offer')).toBe(false);
    expect(rails.some((r) => /offer/i.test(r.title))).toBe(false);
  });

  test('Fable 24-11: clean rail titles; two groups that differ by the GST rate are one rail', () => {
    const rails = landingRails({
      category: 'CE',
      categoryName: 'Consumer electronics',
      groups: [
        { slug: 'led-tv-smart-18', name: 'LED TV Smart (18%)', count: 9 },
        { slug: 'led-tv-smart', name: 'LED TV Smart', count: 4 },
        { slug: 'soundbar', name: 'Soundbar (18%)', count: 5 },
      ],
      brands: [],
      total: 18,
      bundles: false,
    });
    expect(rails.slice(1).map((r) => [r.title, r.query.group])).toEqual([
      ['LED TV Smart', 'led-tv-smart,led-tv-smart-18'],
      ['Soundbar', 'soundbar'],
    ]);
  });

  test('few big groups: brand rails fill in; a brand that is the whole category does not', () => {
    const rails = landingRails({
      category: 'IT',
      categoryName: 'IT',
      groups: [g('laptop', 46), g('aio', 5), g('tablet', 2)],
      brands: [g('hp', 50), g('asus', 4), g('lenovo', 2)],
      total: 56,
      bundles: true,
    });
    expect(rails.map((r) => r.id)).toEqual([
      'new',
      'group-laptop',
      'group-aio',
      // review P0 point 27: A to Z, never the biggest brand first
      'brand-asus',
      'brand-hp',
      'bundles',
    ]);
    expect(rails.find((r) => r.id === 'brand-hp')?.title).toBe('HP in IT');
    const one = landingRails({
      category: 'SDA',
      categoryName: 'Small domestic appliances',
      groups: [g('heater', 7)],
      brands: [g('solo', 7)],
      total: 7,
      bundles: false,
    });
    expect(one.map((r) => r.id)).toEqual(['new', 'group-heater']);
  });

  test('new arrivals come from the first page', () => {
    const items = [card(1, { isNew: true }), card(2, { isNew: true }), card(3)];
    expect(newArrivals(items).map((p) => p.id)).toEqual([card(1).id, card(2).id]);
  });

  test('price bands: price roles only, only bands holding a product, both ends count', () => {
    const seen = [priced(1, '9999.00'), priced(2, '25000.00'), priced(3, '160000.00')];
    const bands = landingPriceBands('IT', seen, 'owner');
    expect(bands.map((b) => b.label)).toEqual([
      'Under ₹10,000',
      '₹10,000 to ₹25,000',
      '₹25,000 to ₹50,000',
      '₹1,00,000 and above',
    ]);
    expect(bands[3]?.query).toEqual({ category: 'IT', minPrice: '100000' });
    expect(productsPath(bands[0]!.query)).toBe('/catalogue/products?category=IT&maxPrice=10000');
    for (const role of Role.options)
      if (!can(role, 'catalogue.price')) expect(landingPriceBands('IT', seen, role)).toEqual([]);
    // price on request and withheld prices give no band
    expect(
      landingPriceBands(
        'IT',
        [
          card(4, { price: { amountInclGst: null, from: null } }),
          card(5, { priceWithheld: 'stale' }),
        ],
        'owner',
      ),
    ).toEqual([]);
  });

  test('counts line and unique cards', () => {
    expect(landingCounts(38, 7)).toBe('38 products · 7 brands');
    expect(landingCounts(1, 1)).toBe('1 product · 1 brand');
    expect(landingCounts(5, 2)).toBe('5 products · 2 brands');
    expect(landingCounts(5, 2)).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(landingCounts(5, 2)).not.toMatch(/offer/i);
    expect(
      uniqueCards([
        [card(1), card(2)],
        [card(2), card(3)],
      ]).map((p) => p.id),
    ).toHaveLength(3);
  });
});

describe('more under a short list (Ruling 373)', () => {
  test('a short refined list of one category gets "More in" and its offers', () => {
    const rails = moreRails({ category: 'IT', group: 'aio' }, 5, false, 'IT');
    expect(rails.map((r) => [r.title, productsPath(r.query)])).toEqual([
      ['More in IT', '/catalogue/products?category=IT'],
      ['Customer offers in IT', '/catalogue/products?category=IT&has=offer'],
    ]);
    expect(moreRails({ category: 'IT', has: 'offer' }, 5, false, 'IT').map((r) => r.id)).toEqual([
      'more',
    ]);
  });

  test('nothing for long lists, searches, offers, no category or the whole category', () => {
    expect(moreRails({ category: 'IT', group: 'aio' }, 11, false, 'IT')).toEqual([]);
    expect(moreRails({ category: 'IT', group: 'aio' }, 5, true, 'IT')).toEqual([]);
    expect(moreRails({ category: 'IT', q: 'aio' }, 5, false, 'IT')).toEqual([]);
    expect(moreRails({ group: 'aio' }, 5, false, 'IT')).toEqual([]);
    expect(moreRails({ category: 'IT', sort: 'name' }, 5, false, 'IT')).toEqual([]);
    expect(
      moreRails(
        { category: 'IT', offer: '0b000000-0000-4000-8000-000000000001', group: 'aio' },
        5,
        false,
        'IT',
      ),
    ).toEqual([]);
  });
});

describe('fresh first (Ruling 373)', () => {
  test('a later rail opens on products not shown higher up; nothing is dropped', () => {
    const a = [1, 2, 3, 4, 5, 6].map((n) => card(n));
    const b = [1, 2, 7, 3, 8].map((n) => card(n));
    const out = freshFirst(
      [
        { id: 'a', items: a },
        { id: 'b', items: b },
      ],
      5,
    );
    expect(out['a']?.map((p) => p.name)).toEqual(a.map((p) => p.name));
    expect(out['b']?.map((p) => p.name)).toEqual([
      'Nimbus Book 7',
      'Nimbus Book 8',
      'Nimbus Book 1',
      'Nimbus Book 2',
      'Nimbus Book 3',
    ]);
    // a rail whose products are all shown higher up is left out
    const again = freshFirst([
      { id: 'a', items: a },
      { id: 'c', items: [card(2), card(4)] },
    ]);
    expect(again['c']).toEqual([]);
  });
});

describe('category bundle links (Ruling 403)', () => {
  const laptop = { slug: 'laptop', name: 'Laptop', count: 30 };
  test('none without bundles in the category', () => {
    expect(
      landingBundleLinks({ category: 'CE', categoryName: 'Consumer electronics', groups: [] }),
    ).toEqual([]);
    expect(
      landingBundleLinks({
        category: 'CE',
        categoryName: 'Consumer electronics',
        groups: [g('tv', 0)],
      }),
    ).toEqual([]);
  });
  test('one type with bundles: "<Type> bundles", opening that type\'s bundles', () => {
    expect(landingBundleLinks({ category: 'IT', categoryName: 'IT', groups: [laptop] })).toEqual([
      {
        id: 'bundles-laptop',
        title: 'Laptop bundles',
        count: 30,
        query: { category: 'IT', group: 'laptop', has: 'bundle' },
      },
    ]);
  });
  test('several types: "<Category> bundles" first, then each type, biggest first', () => {
    const links = landingBundleLinks({
      category: 'IT',
      categoryName: 'IT',
      groups: [
        { slug: 'aio', name: 'Aio', count: 2 },
        laptop,
        { slug: 'desktop', name: 'Desktop', count: 0 },
      ],
    });
    expect(links.map((x) => [x.title, x.count])).toEqual([
      ['IT bundles', 32],
      ['Laptop bundles', 30],
      ['Aio bundles', 2],
    ]);
    expect(links[0]!.query).toEqual({ category: 'IT', has: 'bundle' });
    expect(links[2]!.query).toEqual({ category: 'IT', group: 'aio', has: 'bundle' });
  });
  test('never a price, a saving or a stock word in a title (Rulings 104, 122)', () => {
    const links = landingBundleLinks({
      category: 'IT',
      categoryName: 'IT',
      groups: [laptop, g('aio', 3)],
    });
    for (const x of links) {
      expect(x.title).not.toMatch(/₹|save|saving|stock|free/i);
      expect(x.title).not.toMatch(BANNED_CATALOGUE_WORDS);
    }
  });
});

describe('a full category page at every size (owner 27-11 "looks empty")', () => {
  const ph = (n: number) => ({ id: `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}` });
  test('bestPhoto: a bestseller first, else the first with a photo, else null', () => {
    expect(
      bestPhoto([
        card(1),
        card(2, { photo: ph(2) }),
        card(3, { photo: ph(3), isBestseller: true }),
      ]),
    ).toBe(ph(3).id);
    expect(bestPhoto([card(1), card(2, { photo: ph(2) })])).toBe(ph(2).id);
    expect(bestPhoto([card(1)])).toBeNull();
    expect(
      bestPhoto([
        card(2, { photo: { ...ph(2), weak: true }, isBestseller: true }),
        card(3, { photo: ph(3) }),
      ]),
    ).toBe(ph(3).id);
  });
  test('budgetPick: smallest step with 2+ products, never every product; price roles only', () => {
    const seen = [priced(1, '3000'), priced(2, '8000'), priced(3, '9000'), priced(4, '40000')];
    const b = budgetPick('SDA', seen, 'owner');
    expect(b?.title).toBe('Under ₹10,000');
    expect(b?.query).toEqual({ category: 'SDA', maxPrice: '10000' });
    expect(b?.items.map((p) => p.price?.amountInclGst)).toEqual(['3000', '8000', '9000']);
    expect(budgetPick('SDA', seen.slice(0, 3), 'owner')).toBeNull();
    expect(budgetPick('SDA', [priced(1, '3000'), priced(2, '4000')], 'owner')).toBeNull();
    const noPrice = Role.options.find((r) => !can(r, 'catalogue.price'));
    if (noPrice) expect(budgetPick('SDA', seen, noPrice)).toBeNull();
  });
  test('landingQuads: real photos only, 4/2/1 cells, fresh products first, at most 4 cards', () => {
    const p = (n: number, over: Partial<ProductCard> = {}) => card(n, { photo: ph(n), ...over });
    const quads = landingQuads({
      category: 'SDA',
      categoryName: 'Small domestic appliances',
      role: 'owner',
      fresh: [p(1, { isNew: true })],
      seen: [
        p(1),
        p(2, { isBestseller: true }),
        p(3, { isBestseller: true }),
        card(4, { isBestseller: true }),
      ],
      recent: [],
      groups: [
        { slug: 'cooler', name: 'Cooler', count: 6, items: [p(5), p(6), p(7), p(8), p(9)] },
        { slug: 'mixer', name: 'Mixer Grinder', count: 2, items: [card(10), card(11)] },
        { slug: 'heater', name: 'Instant Heater', count: 7, items: [p(12), p(13), p(14)] },
        { slug: 'heater-18', name: 'Instant Heater (18%)', count: 1, items: [p(15)] },
      ],
    });
    expect(quads.map((q) => q.title)).toEqual([
      'New arrivals',
      'Bestsellers in Small domestic appliances',
      'Instant Heater',
      'Cooler',
    ]);
    expect(quads.map((q) => q.items.length)).toEqual([1, 2, 4, 4]);
    expect(quads[2]!.query).toEqual({ category: 'SDA', group: 'heater,heater-18' });
    expect(quads.flatMap((q) => q.items).every((x) => x.photo)).toBe(true);
    for (const q of quads) expect(q.title).not.toMatch(BANNED_CATALOGUE_WORDS);
  });
  test('landingQuads: a card that would only repeat products shown before is left out', () => {
    const p = (n: number) => card(n, { photo: ph(n), isNew: true, isBestseller: true });
    const quads = landingQuads({
      category: 'IT',
      categoryName: 'IT',
      role: 'owner',
      fresh: [p(1), p(2)],
      seen: [p(1), p(2)],
      recent: [p(1)],
      groups: [],
    });
    expect(quads.map((q) => q.id)).toEqual(['new']);
  });
});
