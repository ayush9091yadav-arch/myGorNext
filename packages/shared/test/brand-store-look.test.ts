import { describe, expect, it } from 'vitest';
import {
  EMPTY_SHOWCASE,
  STORE_NEUTRAL,
  STORE_RANGES_MAX,
  brandStoreSections,
  contrast as contrastRatio,
  heroPhotos,
  inkOn,
  kitByKey,
  storeLook,
  storeBanners,
  storeRanges,
  tint,
  type BrandStore,
  type ShowcaseSection,
} from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, photo: number | null = null) => ({
  id: id(n),
  name: `HP ${n}`,
  brand: 'HP',
  model: null,
  photo: photo === null ? null : { id: id(photo) },
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
});
const featured = (n: number) => ({ ...card(n, n), title: `HP ${n}`, specLine: 'Core i5 · 16 GB' });

const section = (
  key: string,
  kind: ShowcaseSection['kind'],
  over: Partial<ShowcaseSection> = {},
): ShowcaseSection => ({
  key,
  kind,
  title: key,
  tagline: '5 models · 12 to 24 GB RAM',
  line: null,
  color: '#101010',
  image: null,
  photos: [{ id: id(900) }],
  groups: ['laptop'],
  products: [featured(101), featured(102)],
  total: 5,
  target: { type: 'all' },
  ...over,
});

const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'hp', name: 'HP', code: 'B0028' },
  categories: ['IT'],
  total: 34,
  groups: [
    { slug: 'laptop', name: 'Laptop', count: 27, photo: { id: id(501) } },
    { slug: 'aio', name: 'AIO', count: 5, photo: { id: id(502) } },
    { slug: 'tablet', name: 'Tablet', count: 2, photo: null },
  ],
  banner: { photo: { id: id(501) } },
  showcase: EMPTY_SHOWCASE,
  offers: [],
  bestsellers: [],
  newLaunches: [],
  bundles: [],
  ...over,
});

describe('Ruling 441: the store colours, from the brand kit only', () => {
  it('tints a colour toward white and picks readable ink', () => {
    expect(tint('#024AD8', 1).toUpperCase()).toBe('#FFFFFF');
    expect(tint('#024AD8', 0).toUpperCase()).toBe('#024AD8');
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 0);
    // HP blue, Toshiba red, the Victus black: white words; Midea's light blue, Acer's green: dark
    expect(inkOn('#024AD8')).toBe('#FFFFFF');
    expect(inkOn('#E61E1E')).toBe('#FFFFFF');
    expect(inkOn('#101010')).toBe('#FFFFFF');
    expect(inkOn('#00B0F0')).toBe('#0F1111');
    expect(inkOn('#83B81A')).toBe('#0F1111');
    for (const c of ['#024AD8', '#00B0F0', '#83B81A', '#ED0007', '#FFD814'])
      expect(contrastRatio(inkOn(c), c)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses the kit's own colours, and a neutral look for a brand without a kit", () => {
    const hp = storeLook(kitByKey('hp'));
    expect(hp.band).toBe('#024AD8');
    expect(hp.bandInk).toBe('#FFFFFF');
    expect(hp.soft).toBe(tint('#024AD8', 0.9));
    expect(hp.soft2).toBe(tint('#0096D6', 0.9));
    const none = storeLook(null);
    expect(none.band).toBe(STORE_NEUTRAL);
    expect(contrastRatio(none.bandInk, none.band)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Ruling 441: the hero shows real catalogue photos only', () => {
  it('takes one photo per group first, then the banner and the rails, never twice, at most 3', () => {
    const d = store({ bestsellers: [card(1, 503), card(2, 501), card(3, 504)] });
    expect(heroPhotos(d)).toEqual([id(501), id(502), id(503)]);
    expect(heroPhotos(d, 2)).toEqual([id(501), id(502)]);
    expect(heroPhotos(store({ groups: [], banner: { photo: null } }))).toEqual([]);
  });
});

describe('Ruling 441: "Shop by range", the showcase without any brand art', () => {
  const sections = [
    section('cat-laptop', 'category', { total: 27, color: '#024AD8' }),
    section('gaming', 'gaming', { total: 6, products: [], color: '#8F3FE8' }),
    section('hp-omen', 'line', { total: 1 }),
    section('hp-victus', 'line', { total: 5, products: [featured(103), featured(104)] }),
    section('cat-aio', 'category', { total: 5, groups: ['aio'] }),
  ];
  const d = store({ showcase: { ...EMPTY_SHOWCASE, kit: 'hp', sections } });

  it('lines and gaming first, then categories; 4 models or more; at most 3', () => {
    const r = storeRanges(d);
    expect(r.map((x) => x.key)).toEqual(['gaming', 'hp-victus', 'cat-laptop']);
    expect(r.length).toBeLessThanOrEqual(STORE_RANGES_MAX);
    // the brand's own art is never carried
    expect(r.every((x) => !('image' in x))).toBe(true);
    expect(r[1]?.query).toEqual({ brand: 'hp' });
  });

  it('puts products not in a rail first, topping up to 2 from the rail ones (owner 27-11); drops a range with no product and no photo', () => {
    const r = storeRanges(d, undefined, new Set([id(103)]));
    expect(r.find((x) => x.key === 'hp-victus')?.products.map((p) => p.id)).toEqual([
      id(104),
      id(103),
    ]);
    const bare = store({
      showcase: {
        ...EMPTY_SHOWCASE,
        sections: [section('gaming', 'gaming', { products: [], photos: [] })],
      },
    });
    expect(storeRanges(bare)).toEqual([]);
  });

  it('a picked group keeps its lines only; a small store has none', () => {
    expect(storeRanges(d, 'laptop').map((x) => x.key)).toEqual(['gaming', 'hp-victus']);
    expect(storeRanges(d, 'aio')).toEqual([]);
    const small = { ...d, groups: [{ slug: 'laptop', name: 'Laptop', count: 6, photo: null }] };
    expect(storeRanges(small)).toEqual([]);
  });

  it('Amazon-v2: every store gets its banners, small or large; a rail product may repeat', () => {
    const b = storeBanners(d);
    // a one-model line (HP OMEN) gets its banner too
    expect(b.map((x) => x.key)).toEqual([
      'gaming',
      'hp-omen',
      'hp-victus',
      'cat-laptop',
      'cat-aio',
    ]);
    expect(storeBanners(d, undefined).find((x) => x.key === 'hp-victus')?.products).toHaveLength(
      Math.min(3, d.showcase.sections.find((s) => s.key === 'hp-victus')!.products.length),
    );
    const small = { ...d, groups: [{ slug: 'laptop', name: 'Laptop', count: 6, photo: null }] };
    expect(storeBanners(small).length).toBeGreaterThan(0);
    expect(storeBanners(d, 'laptop').map((x) => x.key)).toEqual(['gaming', 'hp-omen', 'hp-victus']);
  });

  it('puts the ranges after Bestsellers in the store', () => {
    const rail = [card(1), card(2), card(3)];
    expect(brandStoreSections({ ...d, bestsellers: rail }, 1)).toEqual([
      'groups',
      'bestsellers',
      'showcase',
      'all',
      'letters',
    ]);
    expect(brandStoreSections(store(), null)).not.toContain('showcase');
  });
});
