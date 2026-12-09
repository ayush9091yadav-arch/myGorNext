import { describe, expect, it } from 'vitest';
import {
  EMPTY_SHOWCASE,
  SCHEME_TAG,
  STORE_MOSAIC_MAX,
  storeHeroSlide,
  storeHeroText,
  storeMosaic,
  storeSchemes,
  storeTabMenu,
  type ArtImage,
  type BrandStore,
  type LetterCard,
  type ShowcaseSection,
  type ShowcaseSlide,
} from '../src/index.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const image = (stem: string): ArtImage => ({
  wide: `/catalogue/brand-art/${stem}-1600.webp`,
  narrow: `/catalogue/brand-art/${stem}-800.webp`,
  wideJpg: `/catalogue/brand-art/${stem}-1600.jpg`,
  narrowJpg: `/catalogue/brand-art/${stem}-800.jpg`,
  w: 1600,
  h: 800,
  focal: 'center',
  fx: 50,
  fy: 50,
  hasText: false,
  textSide: null,
  alt: 'a laptop on a desk',
});

const slide = (sid: string, over: Partial<ShowcaseSlide> = {}): ShowcaseSlide => ({
  id: sid,
  headline: `${sid} headline`,
  sub: '27 models · 4 to 24 GB RAM',
  image: image(sid),
  photos: [],
  target: { type: 'groups', slugs: ['laptop'] },
  ...over,
});

const section = (
  key: string,
  kind: ShowcaseSection['kind'],
  total: number,
  over: Partial<ShowcaseSection> = {},
): ShowcaseSection => ({
  key,
  kind,
  title: key,
  tagline: null,
  line: null,
  color: '#101010',
  image: null,
  photos: [],
  groups: ['laptop'],
  products: [],
  total,
  target: { type: 'line', query: key },
  ...over,
});

const store = (over: Partial<BrandStore['showcase']> = {}) => ({
  brand: { slug: 'hp', name: 'HP', code: 'B0028' },
  groups: [
    { slug: 'laptop', name: 'Laptop', count: 27, photo: null },
    { slug: 'aio', name: 'AIO', count: 5, photo: null },
  ],
  showcase: { ...EMPTY_SHOWCASE, ...over },
});

const letter = (n: number, over: Partial<LetterCard> = {}): LetterCard => ({
  id: id(n),
  kind: 'gronext_scheme',
  brand: null,
  brandCode: null,
  title: `Scheme ${n}`,
  letterDate: `2026-11-${String(n).padStart(2, '0')}`,
  validTill: '2026-12-31',
  older: false,
  unread: false,
  ...over,
});

describe('brand store v3 (owner 27-11, "like amazon")', () => {
  it("the hero's words: the Shop slide's own, else Shop <Brand> and the count line", () => {
    const shop = slide('shop', {
      headline: 'Shop HP',
      sub: '34 products',
      target: { type: 'all' },
    });
    expect(storeHeroText(store({ slides: [slide('a'), shop] }))).toEqual({
      headline: 'Shop HP',
      sub: '34 products',
    });
    expect(storeHeroText(store())).toEqual({
      headline: 'Shop HP',
      sub: '32 products · 2 categories',
    });
  });

  it("the hero's picture: the Shop slide's art first, then any slide with art", () => {
    const shop = slide('shop', { target: { type: 'all' } });
    expect(storeHeroSlide(store({ slides: [slide('a'), shop] }))?.id).toBe('shop');
    expect(storeHeroSlide(store({ slides: [slide('a', { image: null }), slide('b')] }))?.id).toBe(
      'b',
    );
    expect(storeHeroSlide(store({ slides: [slide('a', { image: null })] }))).toBeNull();
  });

  it("a tab's drop-down: the group's whole list, then its lines and Gaming by size", () => {
    const d = store({
      sections: [
        section('cat-laptop', 'category', 27, { title: 'Laptops' }),
        section('omen', 'line', 1, { title: 'HP OMEN' }),
        section('gaming', 'gaming', 6, { title: 'Gaming', target: { type: 'gaming' } }),
        section('aio-line', 'line', 3, { groups: ['aio'] }),
      ],
    });
    expect(storeTabMenu(d, 'laptop')).toEqual([
      {
        key: 'all-laptop',
        label: 'All laptops',
        count: '27 products',
        query: { brand: 'hp', group: 'laptop' },
      },
      { key: 'gaming', label: 'Gaming', count: '6 models', query: { brand: 'hp', q: 'gaming' } },
      { key: 'omen', label: 'HP OMEN', count: '1 model', query: { brand: 'hp', q: 'omen' } },
    ]);
    // nothing inside but its own list: no drop-down
    expect(storeTabMenu(store({ sections: [section('cat-aio', 'category', 5)] }), 'aio')).toEqual(
      [],
    );
    expect(storeTabMenu(d, 'nope')).toEqual([]);
  });

  it("the mosaic: the art slides only, the hero's left out, at most 4", () => {
    const many = Array.from({ length: 5 }, (_, i) => slide(`s${i}`));
    expect(storeMosaic(store({ slides: many })).map((t) => t.key)).toHaveLength(STORE_MOSAIC_MAX);
    const m = storeMosaic(
      store({ slides: [slide('a'), slide('b', { image: null }), slide('c')] }),
      'a',
    );
    expect(m.map((t) => t.key)).toEqual(['c']);
    expect(m[0]?.query).toEqual({ brand: 'hp', group: 'laptop' });
  });

  it("the scheme spot: GroNext's own current scheme letters, for all or this brand, newest first", () => {
    const ls = [
      letter(1),
      letter(5, { brandCode: 'B0028', brand: 'HP' }),
      letter(6, { brandCode: 'B0048', brand: 'Midea' }),
      letter(7, { older: true }),
      letter(8, { kind: 'brand_scheme', brandCode: 'B0028', brand: 'HP' }),
    ];
    expect(storeSchemes(ls, 'B0028').map((l) => l.title)).toEqual(['Scheme 5', 'Scheme 1']);
    expect(storeSchemes(null, 'B0028')).toEqual([]);
    expect(SCHEME_TAG).toBe('GroNext scheme');
  });
});
