import { describe, expect, it } from 'vitest';
import { SearchHistory, type BrandStore, type ProductCard } from '@mygronext/shared';
import {
  BRAND_SLIDES_MAX,
  brandNames,
  brandPriceBands,
  brandQuads,
  brandSearchPanel,
  brandSlides,
  brandSwitch,
  categoryRails,
  countOf,
  groupsOf,
  lastValidTo,
  offerHighlights,
  loginNote,
  rangeCards,
  rangeTitle,
  scopeBrands,
  scoped,
  validScope,
} from '../src/brand/brandHomeModel';

// Synthetic brands. The brand home is made from each brand's own (server-scoped) reads.
const card = (id: string, over: Partial<ProductCard> = {}): ProductCard =>
  ({
    id,
    name: `Product ${id}`,
    model: `M-${id}`,
    photo: { id: `ph-${id}` },
    price: { amountInclGst: '17930.00', from: '2026-11-20' },
    ...over,
  }) as unknown as ProductCard;
const offer = (id: string, headline: string, validTo = '2026-12-31') => ({
  id,
  headline,
  title: 'Internal title Dec 2026',
  validTo,
});
const store = (slug: string, name: string, over: Partial<BrandStore> = {}): BrandStore =>
  ({
    brand: { slug, name, code: slug.toUpperCase() },
    categories: ['CE'],
    total: 12,
    groups: [
      { slug: 'televisions', name: 'Televisions', count: 8, photo: { id: 'p1' } },
      { slug: `${slug}-only`, name: 'Only here', count: 4, photo: null },
    ],
    banner: { photo: { id: 'b1' } },
    offers: [],
    newLaunches: [],
    bestsellers: [],
    ...over,
  }) as unknown as BrandStore;
const BRANDS = [
  { slug: 'lumen', name: 'Lumen' },
  { slug: 'vexa', name: 'Vexa' },
];

describe('brand home: the scope', () => {
  it('the switch shows only with 2 or more brands; a picked brand limits Home to it', () => {
    expect(brandSwitch({ brands: [BRANDS[0]!], prices: true } as never, null)).toEqual([]);
    const sw = brandSwitch({ brands: BRANDS, prices: true } as never, 'vexa');
    expect(sw.map((c) => [c.label, c.on])).toEqual([
      ['All brands', false],
      ['Lumen', false],
      ['Vexa', true],
    ]);
    expect(scopeBrands(BRANDS, 'vexa')).toEqual([BRANDS[1]]);
    expect(scopeBrands(BRANDS, null)).toEqual(BRANDS);
  });

  it('a brand that is not the login’s is never a scope: it falls back to all', () => {
    expect(validScope(BRANDS, 'orbo')).toBeNull();
    expect(scopeBrands(BRANDS, 'orbo')).toEqual(BRANDS);
    expect(validScope([BRANDS[0]!], 'lumen')).toBeNull();
    expect(brandSwitch({ brands: BRANDS, prices: true } as never, 'orbo')[0]).toMatchObject({
      label: 'All brands',
      on: true,
    });
  });

  it('every list a scoped Home opens carries the brand; all brands carries none', () => {
    expect(scoped({ new: '1' }, 'vexa')).toEqual({ new: '1', brand: 'vexa' });
    expect(scoped({ new: '1' }, null)).toEqual({ new: '1' });
  });

  it('brand names read as words', () => {
    expect(brandNames([BRANDS[0]!])).toBe('Lumen');
    expect(brandNames(BRANDS)).toBe('Lumen and Vexa');
    expect(brandNames([...BRANDS, { slug: 'orbo', name: 'Orbo' }])).toBe('Lumen, Vexa and Orbo');
  });
});

describe('brand home: the slider', () => {
  it('one brand: its offer, its new launches, its store; never a price or the internal title', () => {
    const d = store('lumen', 'Lumen', {
      offers: [offer('o1', 'Up to ₹4,500 cashback'), offer('o2', 'No-cost EMI')] as never,
      newLaunches: [card('n1'), card('n2')] as never,
    });
    const s = brandSlides([d], { lumen: 4 });
    expect(s.map((x) => x.banner.id)).toEqual(['offer-lumen', 'type-new-lumen', 'type-lumen']);
    expect(s[0]!.banner).toMatchObject({
      headline: 'Up to ₹4,500 cashback',
      sub: '4 offers live, to 31 Dec',
      cta: 'See offers',
      stage: 'offers',
    });
    expect(s[0]!.route).toEqual({ name: 'offers', filter: { brand: 'lumen' } });
    expect(s[1]!.banner).toMatchObject({ headline: 'New from Lumen', sub: '2 models added' });
    // no small label over a headline: the words carry the brand
    expect(s.every((x) => x.banner.eyebrow === undefined)).toBe(true);
    expect(s[1]!.route).toEqual({ name: 'products', query: { brand: 'lumen', new: '1' } });
    expect(s[2]!.banner).toMatchObject({
      headline: 'The Lumen store',
      sub: '12 products in 2 categories',
      cta: 'Visit the store',
    });
    expect(s[2]!.route).toMatchObject({ name: 'brand', slug: 'lumen' });
    expect(JSON.stringify(s)).not.toMatch(/Internal title|price|17930/i);
  });

  it('a single offer opens the offer itself; a single new launch its product', () => {
    const d = store('lumen', 'Lumen', {
      offers: [offer('o1', 'No-cost EMI')] as never,
      newLaunches: [card('n1')] as never,
    });
    const s = brandSlides([d]);
    expect(s[0]!.banner).toMatchObject({ sub: 'Valid to 31 Dec', cta: 'See offer' });
    expect(s[0]!.route).toEqual({ name: 'offer', id: 'o1' });
    expect(s[1]!.route).toEqual({ name: 'product', id: 'n1' });
  });

  it('several brands: every brand leads once before any second slide; a brand with no offer shows its store', () => {
    const s = brandSlides([
      store('lumen', 'Lumen', {
        offers: [offer('o1', 'Cashback')] as never,
        newLaunches: [card('n1'), card('n2')] as never,
      }),
      store('vexa', 'Vexa'),
    ]);
    expect(s.map((x) => x.banner.id)).toEqual([
      'offer-lumen',
      'type-vexa',
      'type-new-lumen',
      'type-lumen',
    ]);
    const many = brandSlides(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => store(x, x.toUpperCase())),
    );
    expect(many).toHaveLength(BRAND_SLIDES_MAX);
    expect(new Set(s.map((x) => x.banner.id)).size).toBe(s.length);
    // several brands: the offer's words say whose it is
    expect(s[0]!.banner.sub).toBe('Lumen: Valid to 31 Dec');
  });

  it('every slide id is one the banner schema takes', () => {
    const s = brandSlides([
      store('lumen', 'Lumen', {
        offers: [offer('o1', 'x')] as never,
        newLaunches: [card('n1')] as never,
      }),
    ]);
    for (const x of s)
      expect(x.banner.id).toMatch(/^(offer-[a-z0-9-]{1,58}|type-[a-z0-9-]{1,58})$/);
  });
});

describe('brand home: the range summary', () => {
  const args = {
    scope: null,
    products: 45,
    categories: 4,
    offers: 8,
    offersTo: '2026-12-31',
    fresh: 7,
  };

  it('the server’s own counts, each opening its list', () => {
    const c = rangeCards(args);
    expect(c.map((x) => [x.title, x.big, x.note])).toEqual([
      ['Products', '45', 'In 4 categories'],
      ['Offers live', '8', 'To 31 Dec'],
      ['New launches', '7', 'Newly listed'],
    ]);
    expect(c[0]!.route).toEqual({ name: 'products', query: {} });
    expect(c[1]!.route).toEqual({ name: 'offers', filter: {} });
    expect(c[2]!.route).toEqual({ name: 'products', query: { new: '1' } });
  });

  it('scoped to a brand, every card opens that brand only', () => {
    const c = rangeCards({ ...args, scope: 'vexa' });
    expect(c[0]!.route).toEqual({ name: 'products', query: { brand: 'vexa' } });
    expect(c[1]!.route).toEqual({ name: 'offers', filter: { brand: 'vexa' } });
    expect(c[2]!.route).toEqual({ name: 'products', query: { new: '1', brand: 'vexa' } });
  });

  it('a read on its way has no figure; a real zero is 0, says so and opens nothing', () => {
    const wait = rangeCards({ ...args, products: null, offers: null, fresh: null });
    expect(wait.map((x) => x.big)).toEqual([null, null, null]);
    expect(wait.every((x) => x.route === null)).toBe(true);
    const zero = rangeCards({ ...args, offers: 0, offersTo: null, fresh: 0 });
    expect(zero[1]).toMatchObject({ big: '0', note: 'None live now', route: null });
    expect(zero[2]).toMatchObject({ big: '0', note: 'None right now', route: null });
    // a failed read is never shown as a zero
    const failed = rangeCards({ ...args, fresh: 'failed' });
    expect(failed[2]).toMatchObject({ big: '–', note: 'Not available now', route: null });
    expect(countOf('ok', 7)).toBe(7);
    expect(countOf('loading', undefined)).toBeNull();
    expect(countOf('error', undefined)).toBe('failed');
    expect(countOf('stale', undefined)).toBe('failed');
  });

  it('offer highlights take one per brand in turn, in the list’s order', () => {
    const o = (id: string, slug: string) => ({ id, brand: { slug, name: slug } });
    const list = [o('a1', 'lumen'), o('a2', 'lumen'), o('a3', 'lumen'), o('b1', 'vexa')];
    expect(offerHighlights(list, 2).map((x) => x.id)).toEqual(['a1', 'b1']);
    expect(offerHighlights(list, 4).map((x) => x.id)).toEqual(['a1', 'b1', 'a2', 'a3']);
    expect(offerHighlights([], 2)).toEqual([]);
  });

  it('the summary names whose range it is', () => {
    expect(rangeTitle(BRANDS)).toBe('Lumen and Vexa on myGroNext');
    expect(rangeTitle([BRANDS[0]!])).toBe('Lumen on myGroNext');
  });

  it('the summary’s end date is the latest of the live offers', () => {
    expect(lastValidTo([{ validTo: '2026-12-15' }, { validTo: '2026-12-31' }])).toBe('2026-12-31');
    expect(lastValidTo([])).toBeNull();
  });
});

describe('brand home: categories, cards, prices', () => {
  it('category tiles merge the brands’ item groups once, biggest first, six on a phone', () => {
    const g = groupsOf([store('lumen', 'Lumen'), store('vexa', 'Vexa')]);
    expect(g.map((x) => [x.slug, x.count])).toEqual([
      ['televisions', 16],
      ['lumen-only', 4],
      ['vexa-only', 4],
    ]);
    expect(new Set(g.map((x) => `${x.category}-${x.slug}`)).size).toBe(g.length);
    const many = store('lumen', 'Lumen', {
      groups: Array.from({ length: 9 }, (_, i) => ({
        slug: `g${i}`,
        name: `G${i}`,
        count: 9 - i,
        photo: null,
      })) as never,
    });
    expect(groupsOf([many])).toHaveLength(6);
    expect(groupsOf([many], 8)).toHaveLength(8);
  });

  it('a group’s category is the brand’s only one, never a guess for a brand in two', () => {
    const two = store('lumen', 'Lumen', { categories: ['IT', 'CE'] as never });
    expect(groupsOf([two])[0]!.category).toBe('OTHER');
    expect(groupsOf([store('vexa', 'Vexa')])[0]!.category).toBe('CE');
  });

  it('one rail per category with enough products, in the scope', () => {
    const g = groupsOf([
      store('lumen', 'Lumen'),
      store('vexa', 'Vexa', {
        groups: [{ slug: 'tiny', name: 'Tiny (18%)', count: 2, photo: null }] as never,
      }),
    ]);
    const rails = categoryRails(g, 'lumen');
    expect(rails.map((x) => [x.title, x.query])).toEqual([
      ['Televisions', { group: 'televisions', brand: 'lumen' }],
      ['Only here', { group: 'lumen-only', brand: 'lumen' }],
    ]);
    expect(categoryRails(g, null)[0]!.query).toEqual({ group: 'televisions' });
  });

  it('2 x 2 cards: real photos only, no product twice while there are others', () => {
    const q = brandQuads({
      scope: 'lumen',
      fresh: [card('a'), card('b'), card('c'), card('d')],
      best: [card('a'), card('e'), card('f')],
      offered: [card('z', { photo: null } as never)],
    });
    expect(q.map((x) => [x.id, x.items.map((p) => p.id)])).toEqual([
      ['new', ['a', 'b', 'c', 'd']],
      ['best', ['e', 'f']],
    ]);
    expect(q[0]!.query).toEqual({ new: '1', brand: 'lumen' });
  });

  it('price chips: only ranges that hold a read product, only while prices are on', () => {
    const seen = [
      card('a'),
      card('b', { price: { amountInclGst: '61000.00', from: '2026-11-20' } } as never),
    ];
    const b = brandPriceBands(seen, 'lumen', true);
    expect(b.map((x) => x.query)).toEqual([
      { minPrice: '10000', maxPrice: '25000', brand: 'lumen' },
      { minPrice: '50000', maxPrice: '100000', brand: 'lumen' },
    ]);
    expect(brandPriceBands(seen, null, false)).toEqual([]);
    expect(brandPriceBands([card('n', { price: undefined } as never)], null, true)).toEqual([]);
  });
});

describe('brand home: search panel and the note', () => {
  it('the search panel is the login’s brands and categories: no history, no trending', () => {
    const p = brandSearchPanel(BRANDS, [store('lumen', 'Lumen'), store('vexa', 'Vexa')]);
    expect(p.recent).toEqual([]);
    expect(p.trending).toEqual([]);
    expect(p.brands).toEqual(BRANDS);
    expect(p.groups[0]).toEqual({ slug: 'televisions', name: 'Televisions', n: 16 });
    expect(SearchHistory.safeParse(p).success).toBe(true);
  });

  it('the note says what the login shows, in store words, with prices only when on', () => {
    const on = loginNote(BRANDS, true).join(' ');
    expect(on).toContain('Lumen and Vexa');
    expect(on).toContain('the prices stores see');
    expect(loginNote(BRANDS, false).join(' ')).not.toMatch(/price/i);
    expect(on).not.toMatch(/firm|portal|stock/i);
  });
});
