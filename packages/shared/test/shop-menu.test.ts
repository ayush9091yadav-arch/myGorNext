import { describe, expect, test } from 'vitest';
import {
  BANNED_CATALOGUE_WORDS,
  MENU_RAIL,
  brandTiles,
  categoryTiles,
  menuEntries,
  offerBlocks,
  paneWidth,
  pickSection,
  railCardWidth,
  tileGrid,
  topPicks,
  type CatalogueHome,
  type ProductCard,
} from '../src/index.js';

const uuid = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: uuid(n),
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
const ph = (n: number) => ({ id: uuid(900 + n) });

const home = (over: Partial<CatalogueHome['data']> = {}): CatalogueHome['data'] => ({
  categories: [
    {
      code: 'IT',
      name: 'IT',
      groups: [
        { slug: 'laptop', name: 'Laptop', count: 40, photo: ph(1) },
        { slug: 'aio', name: 'Aio', count: 5, photo: null },
        { slug: 'empty', name: 'Empty', count: 0, photo: null },
      ],
    },
    {
      code: 'CE',
      name: 'Consumer electronics',
      groups: [
        { slug: 'tv', name: 'TV', count: 12, photo: null },
        { slug: 'soundbar', name: 'Soundbar', count: 3, photo: ph(2) },
      ],
    },
  ],
  newLaunches: [],
  boughtBefore: [],
  offers: [],
  bundles: [],
  ...over,
});

describe('layout maths (Ruling 394)', () => {
  test('three tiles a row beside the 96 px rail at 390 px, photo kept to 72–84', () => {
    expect(MENU_RAIL).toBe(96);
    expect(paneWidth(390)).toBe(270);
    const g = tileGrid(paneWidth(390));
    expect(g).toEqual({ columns: 3, tile: 83, photo: 83 });
    expect(g.tile * 3 + 10 * 2).toBeLessThanOrEqual(270);
    // full width (390 less 32): wider tiles, the photo stays 84
    expect(tileGrid(358)).toEqual({ columns: 3, tile: 112, photo: 84 });
    // a small phone (320): the photo takes the tile's width
    expect(tileGrid(paneWidth(320)).photo).toBe(60);
    expect(tileGrid(0).tile).toBe(0);
    expect(tileGrid(300, 0).columns).toBe(1);
  });

  test('a product rail shows about 2.5 cards', () => {
    const w = railCardWidth(390);
    expect(w).toBe(141);
    const shown = (390 - 16) / (w + 10);
    expect(shown).toBeGreaterThan(2.3);
    expect(shown).toBeLessThan(2.7);
    expect(railCardWidth(200)).toBe(112);
  });
});

describe('the menu rail (Ruling 394)', () => {
  test('categories show a group photo; Top picks, Brands and Customer offers their own icon', () => {
    const h = home({ newLaunches: [card(1), card(2, { photo: ph(5) })] });
    const e = menuEntries(h, {
      all: [card(3, { photo: ph(6) })],
      brands: 4,
      offered: [card(4), card(5, { photo: ph(7) })],
    });
    expect(e.map((x) => [x.id, x.label, x.photo])).toEqual([
      ['top', 'Top picks', null],
      ['IT', 'IT', ph(1).id],
      ['CE', 'Consumer electronics', ph(2).id],
      // owner 24-11: one product (a geyser) never stands for every brand
      ['brands', 'Brands', null],
      ['offers', 'Customer offers', null],
    ]);
  });

  test('no brands and no offers: no such entries', () => {
    const e = menuEntries(home(), { brands: 0 });
    expect(e.map((x) => x.id)).toEqual(['top', 'IT', 'CE']);
    expect(e[0]?.photo).toBeNull();
    const bare = menuEntries(home({ categories: [] }), { brands: 0, offered: [] });
    expect(bare).toEqual([]);
  });

  test('the selection: the asked section when the rail has it, else the first', () => {
    const e = menuEntries(home(), { brands: 2 });
    expect(pickSection(e, 'CE')).toBe('CE');
    expect(pickSection(e, 'offers')).toBe('top');
    expect(pickSection(e, undefined)).toBe('top');
    expect(pickSection([], 'IT')).toBeUndefined();
  });
});

describe('Top picks from data (Ruling 394)', () => {
  test('popular types (biggest groups), new arrivals, bought before, bundles; empty left out', () => {
    const h = home({
      newLaunches: Array.from({ length: 8 }, (_, i) => card(i + 1)),
      boughtBefore: [card(20, { photo: ph(3) })],
    });
    const b = topPicks(h);
    expect(b.map((x) => x.id)).toEqual(['popular', 'new', 'bought']);
    expect(b[0]?.tiles.map((t) => t.label)).toEqual(['Laptop', 'TV', 'Aio', 'Soundbar']);
    expect(b[0]?.tiles[0]).toMatchObject({
      photo: ph(1).id,
      open: { list: { category: 'IT', group: 'laptop' } },
      a11y: '40 products',
    });
    expect(b[1]?.tiles).toHaveLength(6);
    expect(b[1]?.more).toEqual({ list: { new: '1' } });
    expect(b[2]?.tiles[0]).toMatchObject({ open: { product: uuid(20) }, photo: ph(3).id });
    expect(b[2]?.more).toEqual({ bought: true });
    const words = b.flatMap((x) => [x.title, ...x.tiles.map((t) => t.label)]).join(' ');
    expect(words).not.toMatch(BANNED_CATALOGUE_WORDS);
    expect(words).not.toMatch(/stock|qty|warehouse|cost/i);
  });
});

describe('Top picks: one tile a type (owner 02-12-2026)', () => {
  test('a type in two categories is one tile with the summed count, opening the whole type', () => {
    const g = (count: number, n: number, name = 'Cooler') => ({
      slug: 'cooler',
      name,
      count,
      photo: ph(n),
    });
    const h = home({
      categories: [
        {
          code: 'CE',
          name: 'Consumer electronics',
          groups: [g(6, 1), { slug: 'tv', name: 'LED TV Smart (18%)', count: 4, photo: null }],
        },
        { code: 'SDA', name: 'Small domestic appliances', groups: [g(7, 2)] },
      ] as CatalogueHome['data']['categories'],
    });
    const tiles = topPicks(h)[0]?.tiles ?? [];
    expect(tiles.map((t) => t.label)).toEqual(['Cooler', 'LED TV Smart']);
    expect(tiles[0]).toMatchObject({
      photo: ph(2).id,
      open: { list: { group: 'cooler' } },
      a11y: '13 products',
    });
  });
});

describe('tile navigation (Ruling 394)', () => {
  test('a category tile opens its group list; zero-count groups are left out', () => {
    const t = categoryTiles(home().categories[0]!);
    expect(t.map((x) => x.open)).toEqual([
      { list: { category: 'IT', group: 'laptop' } },
      { list: { category: 'IT', group: 'aio' } },
    ]);
  });

  test('a brand tile opens the brand list inside its filter, with a product photo of the brand', () => {
    const t = brandTiles(
      [
        { slug: 'orbit', name: 'Orbit', count: 5 },
        { slug: 'nimbus', name: 'Nimbus', count: 20 },
      ],
      [card(1), card(2, { photo: ph(4) }), card(3, { brand: 'ORBIT' })],
      { category: 'IT' },
    );
    expect(t.map((x) => [x.label, x.photo, x.open])).toEqual([
      ['Nimbus', ph(4).id, { list: { category: 'IT', brand: 'nimbus' } }],
      ['Orbit', null, { list: { category: 'IT', brand: 'orbit' } }],
    ]);
  });

  test('review P0 21, 27: brand tiles are A to Z, never by product count', () => {
    const t = brandTiles(
      [
        { slug: 'hp', name: 'HP', count: 34 },
        { slug: 'asus', name: 'ASUS', count: 12 },
        { slug: 'dell', name: 'Dell', count: 2 },
        { slug: 'bpl-sda', name: 'BPL SDA', count: 1 },
        { slug: 'bpl', name: 'BPL', count: 9 },
      ],
      [],
    );
    expect(t.map((x) => x.label)).toEqual(['ASUS', 'BPL', 'BPL SDA', 'Dell', 'HP']);
  });

  test('Ruling 418: a brand tile with no filter opens the brand store', () => {
    const t = brandTiles([{ slug: 'orbit', name: 'Orbit', count: 5 }], []);
    expect(t.map((x) => x.open)).toEqual([{ brand: 'orbit' }]);
  });

  test('customer offers: by type (Home photos) and by brand, each within has=offer', () => {
    const b = offerBlocks(home(), {
      items: [card(1, { photo: ph(8), offerCount: 1 })],
      facets: {
        groups: [{ slug: 'laptop', name: 'Laptop', count: 4 }],
        brands: [{ slug: 'nimbus', name: 'Nimbus', count: 4 }],
      },
    });
    expect(b.map((x) => x.title)).toEqual(['By type', 'By brand']);
    expect(b[0]?.tiles[0]).toMatchObject({
      photo: ph(1).id,
      open: { list: { has: 'offer', group: 'laptop' } },
    });
    expect(b[1]?.tiles[0]).toMatchObject({
      photo: ph(8).id,
      open: { list: { has: 'offer', brand: 'nimbus' } },
    });
    expect(offerBlocks(home(), { items: [], facets: { groups: [], brands: [] } })).toEqual([]);
  });
});
