import { describe, expect, it } from 'vitest';
import {
  BrandStore,
  BrandStoreResponse,
  ClientUsageEvent,
  UsageQueue,
  brandFromHash,
  brandHash,
  brandSectionQuery,
  brandStorePath,
  brandStoreSections,
  BRAND_STORE_TITLE,
  brandCountLine,
  brandPageTitle,
  brandRails,
  brandSearchLabel,
  brandTabs,
  smallStore,
  storeBands,
  aboutRangeLabel,
  wordmark,
  brandCountLineShort,
  brandSearchHint,
  storeCardBadges,
  clientSubjectOk,
  productsPath,
  usagePropsOk,
  visitStoreLabel,
  productStoreLabel,
  type ClientUsageEvent as Ev,
  EMPTY_SHOWCASE,
  type ShowcaseSection,
} from '../src/index.js';

const card = (id: string) => ({
  id,
  name: 'HP 15s',
  brand: 'HP',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
});

const offer = {
  id: '00000000-0000-4000-8000-000000000009',
  brand: { slug: 'hp', name: 'HP' },
  category: 'IT' as const,
  title: 'Diwali',
  type: 'card_cashback' as const,
  audience: 'customers' as const,
  headline: 'Up to ₹5,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
};

const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'hp', name: 'HP', code: 'B0028' },
  categories: ['IT'],
  total: 34,
  groups: [
    { slug: 'laptops', name: 'Laptops', count: 20, photo: null },
    { slug: 'monitors', name: 'Monitors', count: 14, photo: null },
  ],
  banner: { photo: null },
  showcase: EMPTY_SHOWCASE,
  offers: [],
  bestsellers: [],
  newLaunches: [],
  bundles: [],
  ...over,
});

describe('brand store contract (Ruling 418)', () => {
  it('parses a store and keeps prices optional on cards', () => {
    const r = BrandStoreResponse.parse({
      data: store({ bestsellers: [card('00000000-0000-4000-8000-000000000001')] }),
      asOf: '2026-11-24T00:00:00.000Z',
    });
    expect(r.data.bestsellers[0]).not.toHaveProperty('price');
  });

  it('has no stock, quantity or rank key anywhere', () => {
    const keys = JSON.stringify(Object.keys(BrandStore.shape)).toLowerCase();
    for (const w of ['stock', 'qty', 'quantity', 'rank', 'units', 'warehouse'])
      expect(keys).not.toContain(w);
  });

  it('paths and addresses', () => {
    expect(brandStorePath('hp')).toBe('/catalogue/brands/hp');
    expect(brandHash('dell-commercial')).toBe('#brand/dell-commercial');
    expect(brandFromHash('#brand/hp')).toBe('hp');
    expect(brandFromHash('brand/bpl-sda')).toBe('bpl-sda');
    expect(brandFromHash('#brand/HP')).toBeNull();
    expect(brandFromHash('#brand/')).toBeNull();
    expect(brandFromHash('#brand/hp/x')).toBeNull();
    expect(brandFromHash('#brand/../x')).toBeNull();
    expect(visitStoreLabel('HP')).toBe('Visit the HP store');
    expect(productStoreLabel('HP')).toBe('Visit the GroNext HP store');
  });

  it('the count line: products, then the top 3 groups, then "+N more" (Ruling 421)', () => {
    expect(brandCountLine(store())).toBe('34 products · Laptops, Monitors');
    const g = (n: number) => ({ slug: `g${n}`, name: `G${n}`, count: 1, photo: null });
    expect(brandCountLine(store({ groups: [1, 2, 3, 4, 5].map(g) }))).toBe(
      '5 products · G1, G2, G3 +2 more',
    );
    expect(brandCountLine(store({ groups: [{ ...g(1), count: 1 }] }))).toBe('1 product · G1');
  });

  it('titles, the search label and the page title (Ruling 421)', () => {
    expect(BRAND_STORE_TITLE.groups).toBe('Shop by category');
    expect(brandSearchLabel('HP')).toBe('Search HP products');
    expect(brandPageTitle('HP')).toBe('HP | myGroNext');
  });

  it('tabs (review P1 33-35): All, the groups by count, "Customer offers" with live offers', () => {
    expect(brandTabs(store())).toEqual([
      { key: 'all', label: 'Home' },
      { key: 'laptops', label: 'Laptops', group: 'laptops' },
      { key: 'monitors', label: 'Monitors', group: 'monitors' },
    ]);
    expect(brandTabs(store({ offers: [offer] })).at(-1)).toEqual({
      key: 'offers',
      label: 'Customer offers',
    });
    // Fable 24-11: the bar is always there, with "All" at least (one header for every store)
    expect(brandTabs(store({ groups: [store().groups[0]!] }))).toEqual([
      { key: 'all', label: 'Home' },
    ]);
    // one group with offers: the offers keep their tab (their only place in the store)
    expect(brandTabs(store({ groups: [store().groups[0]!], offers: [offer] }))).toEqual([
      { key: 'all', label: 'Home' },
      { key: 'offers', label: 'Customer offers' },
    ]);
    // a store of fewer than 8 products: no group tabs
    const sized = (a: number, b: number) =>
      store({
        total: a + b,
        groups: [
          { slug: 'laptops', name: 'Laptops', count: a, photo: null },
          { slug: 'monitors', name: 'Monitors', count: b, photo: null },
        ],
      });
    expect(smallStore(sized(4, 3))).toBe(true);
    expect(smallStore(sized(5, 3))).toBe(false);
    // the whole brand counts, not a picked group's narrowed total
    expect(smallStore({ ...sized(5, 3), total: 3 })).toBe(false);
    expect(smallStore(store({ total: 5, groups: [] }))).toBe(true);
    // v3 (owner 27-11, "like amazon"): a small store keeps its group tabs too
    expect(brandTabs(sized(4, 3)).map((t) => t.key)).toEqual(['all', 'laptops', 'monitors']);
    expect(brandTabs({ ...sized(2, 1), offers: [offer] }).map((t) => t.key)).toEqual([
      'all',
      'laptops',
      'monitors',
      'offers',
    ]);
  });

  it('rails: a product shows in one rail only; a rail under 3 folds into All products', () => {
    const c = (n: number) => card(`00000000-0000-4000-8000-00000000000${n}`);
    const r = brandRails(
      store({
        bestsellers: [c(1), c(2), c(3)],
        newLaunches: [c(1), c(4), c(5), c(6)],
        bundles: [c(2), c(7)],
      }),
    );
    expect(r.bestsellers.map((p) => p.id.at(-1))).toEqual(['1', '2', '3']);
    expect(r.newLaunches.map((p) => p.id.at(-1))).toEqual(['4', '5', '6']);
    expect(r.bundles).toEqual([]);
    expect(brandRails(store({ bestsellers: [c(1), c(2)] })).bestsellers).toEqual([]);
  });

  it("Ruling 440: Amazon's store order: Shop by category, Bestsellers, New launches, the grid", () => {
    const ids = (a: number[]) => a.map((n) => card(`00000000-0000-4000-8000-00000000000${n}`));
    const full = store({
      offers: [offer],
      bestsellers: ids([1, 2, 3]),
      newLaunches: ids([4, 5, 6]),
      bundles: ids([7, 8, 9]),
    });
    expect(brandStoreSections(full, 2)).toEqual(['groups', 'bestsellers', 'new', 'all', 'letters']);
    // a picked group: no tiles; its own rails (the read is narrowed) and its grid
    expect(brandStoreSections(full, null, 'laptops')).toEqual(['bestsellers', 'new', 'all']);
    // a rail under 3 (after a product shows once only) folds into the grid
    expect(brandStoreSections(store({ bestsellers: ids([1, 2]) }), null)).toEqual([
      'groups',
      'all',
    ]);
    // one group: no tiles
    expect(
      brandStoreSections(store({ groups: [store().groups[0]!], bestsellers: ids([1, 2, 3]) })),
    ).toEqual(['bestsellers', 'all']);
    expect(brandStoreSections(store({ total: 0, groups: [] }))).toEqual([]);
    expect(brandStoreSections(full, 0)).not.toContain('letters');
    expect(brandStoreSections(full, null)).not.toContain('letters');
    // the Customer offers tab: the offers only
    expect(brandStoreSections(full, 2, undefined, 'offers')).toEqual(['offers']);
    expect(brandStoreSections(store(), 2, undefined, 'offers')).toEqual([]);

    const sec = { ...EMPTY_SHOWCASE, kit: 'hp' };
    const banner = (key: string, groups: string[], total: number): ShowcaseSection => ({
      key,
      kind: 'category',
      title: 'Laptops',
      tagline: null,
      line: null,
      color: '#024AD8',
      image: null,
      photos: [],
      groups,
      products: [],
      total,
      target: { type: 'all' },
    });
    const shown = store({
      ...full,
      showcase: {
        ...sec,
        sections: [banner('cat-laptop', ['laptops'], 20), banner('cat-monitor', ['monitors'], 3)],
      },
    });
    // Ruling 441: a range shows as "Shop by range" only with a real product or photo (never art)
    expect(storeBands(shown).map((b) => b.key)).toEqual(['cat-laptop']);
    expect(brandStoreSections(shown, 2)).not.toContain('showcase');
    const withPhoto = store({
      ...shown,
      showcase: {
        ...sec,
        sections: [
          {
            ...banner('cat-laptop', ['laptops'], 20),
            photos: [{ id: card('00000000-0000-4000-8000-000000000001').id }],
          },
        ],
      },
    });
    expect(brandStoreSections(withPhoto, 2)).toContain('showcase');
    // a picked group: its category range is the grid itself
    expect(brandStoreSections(withPhoto, 2, 'laptops')).not.toContain('showcase');
    // a store under 8 products: its category tiles (v3, owner 27-11), the grid and its letters
    const small = {
      ...full,
      total: 6,
      groups: [
        { slug: 'laptops', name: 'Laptops', count: 4, photo: null },
        { slug: 'monitors', name: 'Monitors', count: 2, photo: null },
      ],
    };
    expect(brandStoreSections(small, 2)).toEqual(['groups', 'all', 'letters']);
    expect(aboutRangeLabel('HP')).toBe("About HP's range");
  });

  it('the wordmark tile: a wide box like Amazon’s logo slot, the name fitted, 2 lines or initials', () => {
    expect(wordmark('HP', 128, 72)).toEqual({ lines: ['HP'], size: 30 });
    expect(wordmark('Midea', 96, 56).lines).toEqual(['Midea']);
    expect(wordmark('Carrier', 96, 56).size).toBeGreaterThanOrEqual(14);
    expect(wordmark('Kelvinator', 96, 56)).toEqual({ lines: ['Kelvinator'], size: 13 });
    expect(wordmark('BPL SDA', 96, 56).lines).toEqual(['BPL SDA']);
    expect(wordmark('Dell Commercial', 96, 56).lines).toEqual(['Dell', 'Commercial']);
    expect(wordmark('Bajaj Electricals Consumer Durables', 96, 56).lines).toEqual(['BECD']);
    for (const n of ['HP', 'Carrier', 'BPL SDA', 'Toshiba', 'Dell Commercial', 'Kelvinator'])
      expect(wordmark(n, 96, 56).size).toBeGreaterThanOrEqual(12);
  });

  it('the short count line and the search hint (Ruling 421)', () => {
    expect(brandCountLineShort(store())).toBe('34 products · 2 categories');
    expect(brandCountLineShort(store({ groups: [store().groups[0]!] }))).toBe(
      '20 products · Laptops',
    );
    expect(brandSearchHint('HP')).toBe('Search HP');
    expect(brandSearchHint('Kelvinator')).toBe('Search this brand');
  });

  it('"See all" opens the brand list with the section filter', () => {
    expect(productsPath(brandSectionQuery('hp', 'bestsellers')!)).toContain('best=1');
    expect(brandSectionQuery('hp', 'new')).toEqual({ brand: 'hp', new: '1' });
    expect(brandSectionQuery('hp', 'bundles')).toEqual({ brand: 'hp', has: 'bundle' });
    expect(brandSectionQuery('hp', 'groups', 'laptops')).toEqual({
      brand: 'hp',
      group: 'laptops',
    });
    expect(brandSectionQuery('hp', 'offers')).toBeNull();
  });
});

describe('brand store usage section (Ruling 418)', () => {
  it('a section rides on brand_view only', () => {
    const ok = ClientUsageEvent.parse({ kind: 'brand_view', subjectId: 'hp', section: 'offers' });
    expect(clientSubjectOk(ok)).toBe(true);
    const bad: Ev = { kind: 'product_view', subjectId: 'hp', section: 'offers' };
    expect(clientSubjectOk(bad)).toBe(false);
    expect(
      ClientUsageEvent.safeParse({ kind: 'brand_view', subjectId: 'hp', section: 'x' }).success,
    ).toBe(false);
  });

  it('props: none or the section, nothing else', () => {
    expect(usagePropsOk('brand_view', {})).toBe(true);
    expect(usagePropsOk('brand_view', { section: 'bestsellers' })).toBe(true);
    expect(usagePropsOk('brand_view', { section: 'bestsellers', price: 1 })).toBe(false);
    expect(usagePropsOk('brand_view', { section: 'nope' })).toBe(false);
  });

  it('the queue sends the section and keeps two sections apart', async () => {
    const sent: Ev[][] = [];
    const q = new UsageQueue({
      send: (e) => {
        sent.push(e);
        return Promise.resolve('sent');
      },
      now: () => 1000,
    });
    q.record('brand_view', 'hp');
    q.record('brand_view', 'hp', 'offers');
    q.record('brand_view', 'hp', 'offers'); // a re-render: same view
    q.record('brand_view', 'hp', 'new');
    q.record('product_view', '00000000-0000-4000-8000-000000000001', 'offers'); // dropped
    await q.flush();
    expect(sent[0]!.map((e) => e.section ?? null)).toEqual([null, 'offers', 'new']);
  });
});

describe('storeCardBadges (Ruling 421)', () => {
  const p = { offerCount: 1, isBestseller: true, isNew: true, isBack: false, bundle: null };
  it('one badge a card, never the rail’s own', () => {
    // review P0 point 5: the customer offer comes last
    expect(storeCardBadges(p, 'bestsellers')).toEqual(['new']);
    expect(storeCardBadges({ ...p, isNew: false }, 'bestsellers')).toEqual([]); // owner 27-11: no Customer offer badge on cards
    expect(storeCardBadges({ ...p, offerCount: 0 }, 'bestsellers')).toEqual(['new']);
    expect(storeCardBadges({ ...p, offerCount: 0, isNew: false }, 'bestsellers')).toEqual([]);
    expect(storeCardBadges({ ...p, offerCount: 0 }, 'all')).toEqual(['bestseller']);
  });
});

describe('rangeProducts (owner 27-11: at least 2 beside each banner)', () => {
  it('tops up from rail products when fewer than 2 are new', async () => {
    const { rangeProducts } = await import('../src/index.js');
    const ids = (xs: readonly { id: string }[]) => xs.map((p) => p.id);
    const ps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(ids(rangeProducts(ps, new Set(['a', 'b'])))).toEqual(['c', 'a']);
    expect(ids(rangeProducts(ps, new Set(['a'])))).toEqual(['b', 'c']);
    expect(ids(rangeProducts([{ id: 'x' }], new Set(['x'])))).toEqual(['x']);
  });
});
