import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  EMPTY_SHOWCASE,
  type BrandStore,
  type LetterCard,
  type OfferCard,
  type ProductCard,
} from '@mygronext/shared';
import { rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
  Modal: 'Modal',
  Share: { share: vi.fn(async () => ({ action: 'sharedAction' })) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { apiBaseUrl: 'https://my.gronext.in' } } },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

/* Ruling 418: the phone's brand store. Synthetic brands, products and figures. */

// The PDF control (expo-file-system, expo-sharing) is tested in pdf.test.ts; here it is a plain
// host element, so the Letters row this screen uses loads in node.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const ui = await import('../src/shop/ui');
const bs = await import('../src/shop/BrandStoreScreen');
const sm = await import('../src/shop/model');
const { persistableOffline: isCacheable } = await import('@mygronext/shared');

const LEAVES = new Set<unknown>([
  ui.Photo,
  ui.ClampedName,
  ui.ProductRail,
  ui.UpdatedLine,
  ui.BackRow,
  bs.ArtOr,
  bs.GroupBanner,
  ui.ProductGrid,
]);

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function' && !LEAVES.has(el.type))
    return expand((el.type as (p: object) => unknown)(el.props));
  return { ...el, props: { ...el.props, children: expand(el.props.children) } };
}
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => all(n, out));
  else if (node && typeof node === 'object' && 'props' in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const textOf = (node: unknown): string => {
  const parts: string[] = [];
  const go = (n: unknown) => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(go);
    else if (n && typeof n === 'object' && 'props' in n) go((n as El).props.children);
  };
  go(node);
  return parts.join(' ');
};

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: `7b000000-0000-4000-8000-00000000000${n}`,
  name: `Nova Book ${n}`,
  brand: 'Nova',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const offer: OfferCard = {
  id: '0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
  brand: { slug: 'nova', name: 'Nova' },
  category: 'IT',
  title: 'Festive card offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: '₹2,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
};
const letter = (n: number): LetterCard => ({
  id: `6d000000-0000-4000-8000-00000000000${n}`,
  kind: 'price_change',
  brand: 'Nova',
  brandCode: 'NOV',
  title: `Nova letter ${n}`,
  letterDate: '2026-11-20',
  validTill: null,
  older: false,
  unread: false,
});
const store = (over: Partial<BrandStore> = {}): BrandStore => ({
  brand: { slug: 'nova', name: 'Nova', code: 'NOV' },
  categories: ['IT', 'SDA'],
  total: 12,
  groups: [
    { slug: 'laptops', name: 'Laptops', count: 9, photo: null },
    { slug: 'monitors', name: 'Monitors', count: 3, photo: null },
  ],
  banner: { photo: null },
  showcase: EMPTY_SHOWCASE,
  offers: [offer],
  bestsellers: [1, 2, 3].map((n) => card(n, { isBestseller: true })),
  // Ruling 421: a product shows in one rail only (card 3 stays a Bestseller)
  newLaunches: [3, 4, 5, 6].map((n) => card(n, { isNew: true })),
  bundles: [7, 8, 9].map((n) => card(n)),
  ...over,
});

function view(
  over: Partial<BrandStore> = {},
  opts: {
    role?: 'owner' | 'viewer';
    letters?: LetterCard[] | null;
    group?: string;
    searching?: boolean;
    words?: string;
    offers?: boolean;
    /** The ☰ sections sheet is open. */
    menu?: boolean;
  } = {},
) {
  const setMenu = vi.fn();
  const nav = {
    open: vi.fn(),
    back: vi.fn(),
    backLabel: 'Shop',
    openLetter: vi.fn(),
    openLetters: vi.fn(),
  };
  const onGroup = vi.fn();
  const mark = vi.fn();
  const search = {
    open: opts.searching ?? false,
    words: opts.words ?? '',
    setOpen: vi.fn(),
    setWords: vi.fn(),
  };
  const onOffers = vi.fn();
  const tree = expand(
    createElement(bs.BrandStoreView, {
      d: store(over),
      role: opts.role ?? 'owner',
      nav,
      group: opts.group,
      onGroup,
      letters: opts.letters === undefined ? null : opts.letters,
      mark,
      search,
      offers: opts.offers ?? false,
      onOffers,
      menu: opts.menu ?? false,
      setMenu,
      all: (total: number) => createElement('AllProducts', { total }),
    }) as ReactElement,
  );
  return { tree, nav, onGroup, mark, search, onOffers, setMenu };
}
const press = (tree: unknown, label: string) => {
  const el = all(tree).find(
    (e) =>
      e.props['onPress'] &&
      (e.props['accessibilityLabel'] === label ||
        // a letter row is read as "<title>, <kind>, <brand>, <date>"
        String(e.props['accessibilityLabel'] ?? '').startsWith(`${label}, `) ||
        textOf(e).trim() === label),
  );
  if (!el) throw new Error(`no ${label}`);
  (el.props['onPress'] as () => void)();
};

describe('the brand store on the phone (Ruling 418)', () => {
  it('owner 27-11: Welcome, the bar, the hero, 2-up Bestsellers, a banner per category, New launches, the grid', () => {
    const { tree } = view(
      {},
      { letters: [letter(1), letter(2), letter(3), letter(4)], menu: true },
    );
    const text = textOf(tree);
    expect(text).toContain('Welcome to Nova');
    expect(text).toContain('12 products · 2 categories');
    expect(text).not.toContain('Brand store');
    expect(text).not.toContain('Bundles');
    expect(text).not.toMatch(/About Nova|Follow/);
    // the pinned bar, then the hero, the bestsellers, one banner per category, the row, the grid
    const scroll = all(tree).find((e) => e.type === 'ScrollView' && e.props['stickyHeaderIndices']);
    const kids = (scroll?.props.children as unknown[]).flat().filter(Boolean) as El[];
    const at = (scroll?.props['stickyHeaderIndices'] as number[])[0]!;
    expect(
      all(kids[at]).some((e) => e.props['accessibilityLabel'] === 'Search Nova products'),
    ).toBe(true);
    expect(textOf(kids[at + 1])).toContain('See products');
    expect(textOf(kids[at + 2])).toContain('Bestsellers');
    expect(all(kids[at + 2]).find((e) => e.type === ui.ProductGrid)?.props['items']).toHaveLength(
      3,
    );
    expect(kids[at + 3]?.type).toBe(bs.GroupBanner);
    expect((kids[at + 4]?.props['g'] as { name: string }).name).toBe('Monitors');
    expect(textOf(kids[at + 5])).toContain('New launches');
    expect(kids[at + 6]?.type).toBe('AllProducts');
    expect(kids[at + 6]?.props['total']).toBe(12);
    expect(text.indexOf('Letters')).toBeGreaterThan(-1);
    // the one row left is New launches (a product in one place only)
    const rails = all(tree).filter((e) => e.type === ui.ProductRail);
    expect(rails).toHaveLength(1);
    expect((rails[0]?.props['items'] as ProductCard[]).map((p) => p.name)).toEqual([
      'Nova Book 4',
      'Nova Book 5',
      'Nova Book 6',
    ]);
    // ☰: All, the groups, then Customer offers
    const tabs = all(tree).filter((e) => e.props['accessibilityRole'] === 'menuitem');
    expect(tabs.map((e) => e.props['accessibilityLabel'])).toEqual([
      'All',
      'Laptops',
      'Monitors',
      'Customer offers',
    ]);
    expect(tabs[0]?.props['accessibilityState']).toEqual({ selected: true });
    expect(tabs[3]?.props['accessibilityState']).toEqual({ selected: false });
    // closed, the sheet is not drawn
    expect(all(view().tree).some((e) => e.props['accessibilityRole'] === 'menuitem')).toBe(false);
    // the latest three letters only
    expect(text).toContain('Nova letter 3');
    expect(text).not.toContain('Nova letter 4');
  });

  it('owner 27-11: a category banner: its picture or real photo, the huge name, the count, Shop Now, its rows', () => {
    const { tree, onGroup, mark } = view({
      groups: [
        {
          slug: 'laptops',
          name: 'Laptops',
          count: 9,
          photo: { id: '7b000000-0000-4000-8000-0000000000aa' },
        },
        { slug: 'monitors', name: 'Monitors', count: 3, photo: null },
      ],
    });
    const banners = all(tree).filter((e) => e.type === bs.GroupBanner);
    expect(banners.map((e) => (e.props['g'] as { name: string }).name)).toEqual([
      'Laptops',
      'Monitors',
    ]);
    // no demo art in a test: no picture
    expect(banners.map((e) => e.props['art'])).toEqual([null, null]);
    expect(banners[0]?.props['glyph']).toBe('laptop');
    (banners[1]!.props['onShop'] as () => void)();
    expect(onGroup).toHaveBeenCalledWith('monitors');
    expect(mark).toHaveBeenCalledWith('groups');
    // the banner itself (hook-free)
    const look = { band: '#024AD8', bandInk: '#FFFFFF', soft: '#E6EDFB', soft2: '#E6EDFB' };
    const one = expand(
      createElement(bs.CategoryBanner, {
        g: banners[0]!.props['g'] as never,
        look,
        art: null,
        glyph: 'laptop',
        items: [card(1), card(2), card(3), card(4)],
        onShop: vi.fn(),
        onProduct: vi.fn(),
      }) as ReactElement,
    );
    const btn = all(one).find(
      (e) => e.props['accessibilityLabel'] === 'Laptops, 9 products. Shop now',
    );
    expect(btn).toBeDefined();
    expect(textOf(btn)).toContain('Laptops 9 products Shop Now');
    expect(all(btn).find((e) => e.type === ui.Photo)?.props['id']).toBe(
      '7b000000-0000-4000-8000-0000000000aa',
    );
    // three rows, the name and the price at left
    expect(
      all(one)
        .filter((e) => e.props['accessibilityRole'] === 'link')
        .map((e) => e.props['accessibilityLabel']),
    ).toEqual(['Nova Book 1', 'Nova Book 2', 'Nova Book 3']);
    // a picked group: no banners
    expect(all(view({}, { group: 'laptops' }).tree).some((e) => e.type === bs.GroupBanner)).toBe(
      false,
    );
  });

  it('owner 27-11: the hero is the real photos without demo art; See products opens the list', () => {
    const withPhotos = {
      groups: [
        {
          slug: 'laptops',
          name: 'Laptops',
          count: 9,
          photo: { id: '7b000000-0000-4000-8000-0000000000aa' },
        },
        {
          slug: 'monitors',
          name: 'Monitors',
          count: 3,
          photo: { id: '7b000000-0000-4000-8000-0000000000bb' },
        },
      ],
    };
    const { tree, nav, mark } = view(withPhotos);
    // the shelf: one real photo per group, hidden from screen readers
    const shelf = all(tree).find((e) => e.props['accessibilityElementsHidden'] === true);
    expect(
      all(shelf)
        .filter((e) => e.type === ui.Photo)
        .map((e) => e.props['id']),
    ).toEqual(['7b000000-0000-4000-8000-0000000000aa', '7b000000-0000-4000-8000-0000000000bb']);
    press(tree, 'See products, 12 products');
    expect(nav.open).toHaveBeenLastCalledWith({ name: 'products', query: { brand: 'nova' } });
    expect(mark).toHaveBeenCalledWith('all');
    // a picked group has no hero
    expect(textOf(view(withPhotos, { group: 'laptops' }).tree)).not.toContain('See products');
  });

  it('Ruling 441: Shop by range: a colour block with real counts, its products, its list', () => {
    const range = {
      key: 'nova-pro',
      kind: 'line' as const,
      title: 'Nova Pro',
      tagline: '5 models · 16 to 32 GB RAM',
      line: 'nova-pro',
      color: '#101010',
      image: null,
      photos: [],
      groups: ['laptops'],
      products: [7, 8].map((n) => ({ ...card(n), title: `Nova Book ${n}`, specLine: null })),
      total: 5,
      target: { type: 'line' as const, query: 'pro' },
    };
    const { tree, nav } = view({ showcase: { ...EMPTY_SHOWCASE, sections: [range] } });
    const text = textOf(tree);
    expect(text).toContain('Shop by range');
    expect(text).toContain('5 models · 16 to 32 GB RAM');
    const rails = all(tree).filter((e) => e.type === ui.ProductRail);
    expect(rails.some((r) => (r.props['items'] as ProductCard[])[0]?.name === 'Nova Book 7')).toBe(
      true,
    );
    press(tree, 'Shop Nova Pro');
    expect(nav.open).toHaveBeenLastCalledWith({
      name: 'products',
      query: { brand: 'nova', q: 'pro' },
    });
    // never with a range under 4 models
    const few = view({ showcase: { ...EMPTY_SHOWCASE, sections: [{ ...range, total: 3 }] } });
    expect(textOf(few.tree)).not.toContain('Shop by range');
  });

  it('review P1 point 35: customer offers only on their tab, never on the grid view', () => {
    const grid = view({}, { menu: true });
    expect(textOf(grid.tree)).not.toContain('Festive card offer');
    press(grid.tree, 'Customer offers');
    expect(grid.onOffers).toHaveBeenCalled();
    expect(grid.mark).toHaveBeenCalledWith('offers');
    const { tree, nav } = view({}, { offers: true, menu: true });
    const text = textOf(tree);
    expect(text).toContain('Festive card offer');
    expect(text).not.toMatch(/Buy for/);
    expect(all(tree).filter((e) => e.type === 'AllProducts')).toHaveLength(0);
    const on = all(tree).find(
      (e) =>
        e.props['accessibilityRole'] === 'menuitem' &&
        e.props['accessibilityLabel'] === 'Customer offers',
    );
    expect(on?.props['accessibilityState']).toEqual({ selected: true });
    const allTab = all(tree).find(
      (e) => e.props['accessibilityRole'] === 'menuitem' && e.props['accessibilityLabel'] === 'All',
    );
    expect(allTab?.props['accessibilityState']).toEqual({ selected: false });
    press(tree, 'Nova: ₹2,000 cashback. Festive card offer');
    expect(nav.open).toHaveBeenLastCalledWith({ name: 'offer', id: offer.id });
  });

  it('review P1 point 33: a store under 8 products: the header and the grid only', () => {
    const { tree } = view(
      {
        total: 5,
        groups: [
          { slug: 'laptops', name: 'Laptops', count: 3, photo: null },
          { slug: 'monitors', name: 'Monitors', count: 2, photo: null },
        ],
        offers: [],
      },
      { role: 'viewer', menu: true },
    );
    const text = textOf(tree);
    // Fable 24-11: the big store's bar, with "All" only
    expect(
      all(tree)
        .filter((e) => e.props['accessibilityRole'] === 'menuitem')
        .map((e) => e.props['accessibilityLabel']),
    ).toEqual(['All']);
    expect(text).not.toMatch(/About Nova's range/);
    expect(text).toContain('Prices are not shown on this login');
    expect(all(tree).filter((e) => e.type === 'AllProducts')).toHaveLength(1);
    // the bar still holds the brand's search
    expect(all(tree).some((e) => e.props['accessibilityLabel'] === 'Search Nova products')).toBe(
      true,
    );
  });

  it('owner 27-11: ☰ opens the sections; Share sends the name and the categories, no link or price', () => {
    const { tree, setMenu } = view();
    press(tree, 'Nova store sections');
    expect(setMenu).toHaveBeenCalledWith(true);
    expect(all(tree).some((e) => e.props['accessibilityLabel'] === 'Share the Nova store')).toBe(
      true,
    );
    const text = bs.storeShareText({
      brand: { slug: 'nova', name: 'Nova', code: 'B1' },
      groups: [
        { slug: 'laptops', name: 'Laptops', count: 9, photo: null },
        { slug: 'monitors', name: 'Monitors', count: 1, photo: null },
      ],
    });
    expect(text).toBe('Nova at GroNext\nLaptops: 9 products\nMonitors: 1 product');
    expect(text).not.toMatch(/https?:|₹|myGroNext|stock/i);
  });

  it('a section in ☰ narrows the store and records it', () => {
    const { tree, onGroup, mark } = view({}, { menu: true });
    press(tree, 'Monitors');
    expect(onGroup).toHaveBeenCalledWith('monitors');
    expect(mark).toHaveBeenCalledWith('groups');
    press(tree, 'All');
    expect(onGroup).toHaveBeenLastCalledWith(undefined);
  });

  it('a picked group: on in ☰ and named on the bar; the grid holds the group', () => {
    const { tree, onGroup } = view({ total: 3 }, { group: 'monitors', menu: true });
    press(tree, 'Monitors, show the whole store');
    expect(onGroup).toHaveBeenLastCalledWith(undefined);
    const on = all(tree).find(
      (e) =>
        e.props['accessibilityRole'] === 'menuitem' && e.props['accessibilityLabel'] === 'Monitors',
    );
    expect(on?.props['accessibilityState']).toEqual({ selected: true });
    expect(all(tree).find((e) => e.type === 'AllProducts')?.props['total']).toBe(3);
  });

  it('the store search opens the brand list with the words', () => {
    const closed = view();
    press(closed.tree, 'Search Nova products');
    expect(closed.search.setOpen).toHaveBeenCalledWith(true);
    const { tree, nav } = view({}, { searching: true, words: ' i5 16gb ' });
    const field = all(tree).find((e) => e.type === 'TextInput');
    expect(field?.props['placeholder']).toBe('Search Nova');
    (field?.props['onSubmitEditing'] as () => void)();
    expect(nav.open).toHaveBeenLastCalledWith({
      name: 'products',
      query: { q: 'i5 16gb', brand: 'nova' },
    });
  });

  it('letters: a row opens the letter, See all the list on the brand', () => {
    const { tree, nav } = view({}, { letters: [letter(1)] });
    press(tree, 'Nova letter 1');
    expect(nav.openLetter).toHaveBeenCalledWith(letter(1).id);
    const seeAll = all(tree).filter((e) => textOf(e).trim() === 'See all' && e.props['onPress']);
    (seeAll.at(-1)?.props['onPress'] as () => void)();
    expect(nav.openLetters).toHaveBeenCalledWith('NOV');
  });

  it('the route, the Back label, the store read offline', () => {
    expect(sm.backLabel({ name: 'brand', slug: 'nova', title: 'Nova' }, 'shop')).toBe('Nova store');
    expect(sm.backLabel({ name: 'brand', slug: 'dell-commercial' }, 'shop')).toBe(
      'Dell commercial store',
    );
    expect(sm.push([sm.SHOP_ROOT], { name: 'brand', slug: 'nova' })).toHaveLength(2);
    expect(bs.brandStoreQueryPath('nova')).toBe('/catalogue/brands/nova');
    expect(bs.brandStoreQueryPath('nova', 'monitors')).toBe(
      '/catalogue/brands/nova?group=monitors',
    );
    expect(isCacheable('/catalogue/brands/nova')).toBe(true);
    expect(isCacheable('/catalogue/brands/nova?group=monitors')).toBe(true);
  });
});
