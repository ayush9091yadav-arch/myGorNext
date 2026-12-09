import { describe, expect, it } from 'vitest';
import {
  HomeBanner,
  SearchHistory,
  suggestWords,
  type BrandStore,
  type ProductCard,
} from '@mygronext/shared';
import {
  BRAND_SLIDES_MAX,
  brandCatalogueHome,
  brandCategories,
  brandNames,
  brandSearchPanel,
  brandSlides,
  loginNote,
  NO_BRANDS,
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
    expect(s[1]!.route).toEqual({ name: 'brand', slug: 'lumen' });
    expect(s[1]!.banner.target).toEqual({ type: 'brand', slug: 'lumen' });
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

  it('every slide is a banner the store Home’s own slider takes', () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const d = store('lumen', 'Lumen', {
      banner: { photo: { id: id(1) } } as never,
      offers: [offer(id(2), 'x')] as never,
      newLaunches: [card(id(3), { photo: { id: id(4) } } as never)] as never,
    });
    const s = brandSlides([d]);
    expect(s).toHaveLength(3);
    for (const x of s) expect(HomeBanner.safeParse(x.banner).success).toBe(true);
  });
});

describe('brand login: the Shop menu and Home rails data', () => {
  it('categories carry the server’s own type counts and the stores’ photos; never "bought before"', () => {
    const d = brandCatalogueHome({
      stores: [store('lumen', 'Lumen'), store('vexa', 'Vexa')],
      byCategory: {
        CE: [
          { slug: 'televisions', name: 'Televisions', count: 16 },
          { slug: 'lumen-only', name: 'Only here', count: 4 },
          { slug: 'gone', name: 'Gone', count: 0 },
        ],
      },
      fresh: [card('n1'), card('n2')],
      offers: [],
    });
    expect(d.categories).toEqual([
      {
        code: 'CE',
        name: 'Consumer electronics',
        groups: [
          { slug: 'televisions', name: 'Televisions', count: 16, photo: { id: 'p1' } },
          { slug: 'lumen-only', name: 'Only here', count: 4, photo: null },
        ],
      },
    ]);
    expect(d.boughtBefore).toEqual([]);
    expect(d.newLaunches.map((p) => p.id)).toEqual(['n1', 'n2']);
    expect(d.bundles).toBeUndefined();
  });

  it('only the categories a brand is in are asked, in the menu’s order', () => {
    expect(brandCategories([store('lumen', 'Lumen')])).toEqual(['CE']);
    expect(
      brandCategories([
        store('lumen', 'Lumen', { categories: ['SDA'] as never }),
        store('vexa', 'Vexa', { categories: ['IT', 'OTHER'] as never }),
      ]),
    ).toEqual(['IT', 'SDA']);
    expect(brandCategories([])).toEqual([]);
  });

  it('brand names read as words', () => {
    expect(brandNames([BRANDS[0]!])).toBe('Lumen');
    expect(brandNames(BRANDS)).toBe('Lumen and Vexa');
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

  it('typing completes from the login\u2019s own brands and types (no blank panel)', () => {
    const p = brandSearchPanel(BRANDS, [store('lumen', 'Lumen'), store('vexa', 'Vexa')]);
    const q = p.phrases.map((x) => x.q);
    expect(q).toContain('lumen');
    expect(q).toContain('televisions');
    expect(q).toContain('lumen televisions');
    // a type both brands have counts both; its line opens that type's list
    expect(p.phrases.find((x) => x.q === 'televisions')).toEqual({
      q: 'televisions',
      n: 16,
      g: ['televisions'],
    });
    const s = suggestWords('tel', p);
    expect(s.words[0]).toBe('televisions');
    expect(s.recent).toEqual([]);
    expect(s.trending).toEqual([]);
    expect(SearchHistory.safeParse(p).success).toBe(true);
    // nothing from a brand the login does not have
    expect(JSON.stringify(p)).not.toMatch(/other|store name/i);
  });

  it('a login with no brand yet says so, and whom to ask', () => {
    const note = loginNote([], true).join(' ');
    expect(note).toContain(NO_BRANDS.title);
    expect(note).toContain('GroNext team');
    expect(note).not.toMatch(/for :|firm|portal/);
    expect(brandSearchPanel([], []).phrases).toEqual([]);
  });

  it('the note says what the login shows, in store words, with prices only when on', () => {
    const on = loginNote(BRANDS, true).join(' ');
    expect(on).toContain('Lumen and Vexa');
    expect(on).toContain('the prices stores see');
    expect(loginNote(BRANDS, false).join(' ')).not.toMatch(/price/i);
    expect(on).not.toMatch(/firm|portal|stock/i);
  });
});
