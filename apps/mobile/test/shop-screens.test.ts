import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  CatalogueHome,
  Offer,
  OfferBenefit,
  OfferCard,
  OffersResponse,
  Product,
  ProductCard,
  ProductsResponse,
} from '@mygronext/shared';
import { badge, homeHero, t } from '@mygronext/ui';
import { flatten, rnMock } from './rn-shim';

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  TextInput: 'TextInput',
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

const ui = await import('../src/shop/ui');
const ps = await import('../src/shop/ProductScreen');
const os = await import('../src/shop/OffersScreens');
const ss = await import('../src/shop/ShopScreens');
const hr = await import('../src/shop/HomeRails');
const sm = await import('../src/shop/model');
const fl = await import('../src/shop/Filters');
const ln = await import('../src/shop/Landing');
const rs = await import('../src/shop/Results');
const bd = await import('../src/shop/Badges');
const ordUi = await import('../src/ordering/ui');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const askPrice = await import('../src/shop/AskPrice');
const LEAVES = new Set<unknown>([
  askPrice.AskPrice,
  ui.Photo,
  ui.ClampedName,
  ui.SpecText,
  ordUi.QuickAdd,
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
  return parts.join('');
};
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);

const card = (over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: '7b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  name: 'Nova Book 14 i5 16GB 512GB',
  brand: 'Nova',
  model: 'NB14-I5',
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const offer = (over: Partial<OfferCard> = {}): OfferCard => ({
  id: '0f5a6b7c-8d9e-4f01-a234-56789abcdef0',
  brand: { slug: 'nova', name: 'Nova' },
  category: 'IT',
  title: 'Festive card offer',
  type: 'card_cashback',
  audience: 'customers',
  headline: '₹2,000 cashback',
  validFrom: '2026-11-01',
  validTo: '2026-11-30',
  ...over,
});
const product = (over: Partial<Product> = {}): Product => ({
  ...card(),
  partNo: 'P-100',
  warranty: '1 year',
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  ...over,
});
const price = { amountInclGst: '54990.00', from: '2026-11-01' };

describe('prices (decision 102, Ruling 114)', () => {
  it('a figure incl. GST, Price on request for NLC 0, why it is withheld, else nothing', () => {
    expect(ui.priceView({ price })).toEqual({ kind: 'price', fig: '₹54,990' });
    expect(ui.priceView({ price: { amountInclGst: null, from: null } })).toEqual({ kind: 'ask' });
    expect(ui.priceView({ priceWithheld: 'stale' })).toEqual({
      kind: 'held',
      text: 'Prices are being updated',
    });
    // roles without catalogue.price get no price field at all
    expect(ui.priceView({})).toBeNull();
  });

  it('a card shows the price, the bundle and the offer marks', () => {
    const tree = render(ui.ProductTile, {
      p: card({
        price,
        isNew: true,
        bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] },
        offerCount: 2,
      }),
      onOpen: vi.fn(),
    });
    const text = textOf(tree);
    // Ruling 424: one line, "₹" smaller (its own Text) and "incl. GST" on the same line
    expect(text).toContain('₹54,99000 incl. GST');
    // Ruling 441: one badge, by priority (New); the customer offer is last, so it is left off
    expect(text).not.toContain('Customer offer');
    expect(text).toContain('New');
    expect(text).not.toContain('Bundle');
    expect(text).toContain('+ Laptop bag');
    // a placeholder warranty in the item master is left out
    const held = textOf(
      render(rs.ResultRowView, {
        p: card(),
        full: product({ warranty: '#' }),
        onOpen: () => {},
      }),
    );
    expect(held).not.toContain('Warranty');
    const plain = textOf(render(ui.ProductTile, { p: card(), onOpen: vi.fn() }));
    expect(plain).not.toMatch(/₹|Bundle|offer/);
  });

  it('the product page: bundle price label for price roles, the quiet line for others', () => {
    const bundled = product({ price, bundle: { addOns: [{ name: 'Mouse', units: 2 }] } });
    const owner = textOf(render(ps.ProductView, { p: bundled, role: 'owner', onOffer: vi.fn() }));
    expect(owner).toContain('Bundle price');
    expect(owner).toContain('₹54,99000 incl. GST');
    expect(owner).not.toContain('Indicative');
    expect(owner).toContain('Price since 01-11-2026');
    expect(owner).toContain('Sold as a bundle');
    expect(owner).toContain('2 × Mouse');
    const viewer = textOf(
      render(ps.ProductView, {
        p: product({ bundle: bundled.bundle }),
        role: 'viewer',
        onOffer: vi.fn(),
      }),
    );
    expect(viewer).not.toContain('₹');
    expect(viewer).not.toContain('Bundle price');
    expect(viewer).toContain('Prices are not shown on this login');
    const ask = textOf(
      render(ps.ProductView, {
        p: product({ price: { amountInclGst: null, from: null } }),
        role: 'purchaser',
        onOpen: vi.fn(),
      }),
    );
    expect(ask).toContain('Price on request');
  });

  it('bundle and offers blocks render nothing when there are none', () => {
    const p = product();
    expect(ps.BundleBlock({ p })).toBeNull();
    expect(ps.ProductOffers({ p, role: 'owner', onOpen: vi.fn() })).toBeNull();
    const withOffer = textOf(
      render(ps.ProductView, {
        p: product({ offers: [{ ...offer(), lines: [] }] }),
        role: 'owner',
        onOpen: vi.fn(),
        offersOpen: true,
      }),
    );
    // an offer from an older API without lines: its headline, and See all offers
    // product page redesign (owner 11-12-2026): the offers show open, the title without a count
    expect(withOffer).toContain('Offers for your customer');
    expect(withOffer).toContain('Nova: ₹2,000 cashback');
    expect(withOffer).toContain('See all');
  });
});

describe('offers (decisions 120, 124, Ruling 128)', () => {
  const full: Offer = {
    ...offer(),
    note: 'Ask GroNext team for the details.',
    productCount: 3,
    lines: [
      {
        upiCashback: null,
        cardCashback: '2000.00',
        cardCashbackPct: null,
        cardLabel: 'HDFC credit cards',
        upiNote: null,
        emiType: null,
        emiTenures: null,
        banks: null,
        minBill: '40000.00',
        slabCashback: null,
        maxAmount: null,
        benefitText: null,
        appliesTo: { kind: 'group', group: { slug: 'laptops', name: 'Laptops' } },
        validTo: null,
      },
    ],
  };
  const products: ProductsResponse['data'] = {
    items: [card({ price })],
    nextCursor: null,
    total: 3,
    facets: { brands: [], categories: [], groups: [] },
  };

  it('the offer page shows benefits, dates, the note, the brand terms and its products', () => {
    const text = textOf(
      render(os.OfferView, { o: full, products, role: 'owner', nav: { open: vi.fn() } }),
    );
    expect(text).toContain('Valid 01-11-2026 to 30-11-2026');
    expect(text).toContain('₹2,000 cashback on HDFC credit cards');
    expect(text).toContain('On bills of ₹40,000 or more');
    expect(text).toContain('Applies to Nova Laptops');
    expect(text).toContain('Note for stores');
    expect(text).toContain("Nova's offer. Nova's terms and dates apply.");
    expect(text).toContain('Products in this offer');
    expect(text).toContain('See all 3');
    expect(text).toContain('For your customers');
    const viewer = textOf(
      render(os.OfferView, { o: full, products, role: 'viewer', nav: { open: vi.fn() } }),
    );
    expect(viewer).toContain('Prices are not shown on this login');
  });

  it('a line for selected stores is tagged; other lines are not', () => {
    const [l0] = full.lines;
    const two: Offer = {
      ...full,
      lines: [l0!, { ...l0!, cardLabel: 'Axis credit cards', selectedOnly: true }],
    };
    const text = textOf(
      render(os.OfferView, { o: two, products, role: 'owner', nav: { open: vi.fn() } }),
    );
    expect(text.split('For selected stores')).toHaveLength(2);
    expect(
      textOf(render(os.OfferView, { o: full, products, role: 'owner', nav: { open: vi.fn() } })),
    ).not.toContain('For selected stores');
  });

  const data = (offers: OfferCard[]): OffersResponse['data'] => ({
    offers,
    brands: [
      { slug: 'nova', name: 'Nova', count: 1 },
      { slug: 'zen', name: 'Zen', count: 1 },
    ],
    categories: [
      { code: 'IT', count: 1 },
      { code: 'CE', count: 1 },
    ],
  });

  it('the offers list groups by brand with category and brand chips', () => {
    const tree = render(os.OffersView, {
      d: data([
        offer(),
        offer({ id: '1f5a6b7c-8d9e-4f01-a234-56789abcdef0', brand: { slug: 'zen', name: 'Zen' } }),
      ]),
      f: {},
      onFilter: vi.fn(),
      nav: { open: vi.fn() },
    });
    const text = textOf(tree);
    expect(text).toContain('Consumer electronics');
    expect(text).toContain('All brands');
    const heads = all(tree)
      .filter((e) => e.props['accessibilityRole'] === 'header')
      .map(textOf);
    expect(heads).toEqual(['Nova', 'Zen']);
  });

  it('no live offers: the quiet line and Browse Shop, which opens the Shop menu', () => {
    const open = vi.fn();
    const tree = render(os.OffersView, {
      d: { ...data([]), brands: [], categories: [] },
      f: {},
      onFilter: vi.fn(),
      nav: { open },
    });
    expect(textOf(tree)).toContain('No customer offers right now.');
    const link = all(tree).find((e) => e.props['accessibilityRole'] === 'link');
    (link?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'shop' });
  });
});

describe('shop menu (decisions 106, 124)', () => {
  const d = (over: Partial<CatalogueHome['data']> = {}): CatalogueHome['data'] => ({
    categories: [
      {
        code: 'IT',
        name: 'IT',
        groups: [{ slug: 'laptops', name: 'Laptops', count: 4, photo: null }],
      },
      {
        code: 'CE',
        name: 'Consumer electronics',
        groups: [{ slug: 'tvs', name: 'TVs', count: 1, photo: null }],
      },
    ],
    newLaunches: [],
    boughtBefore: [],
    offers: [],
    bundles: [],
    ...over,
  });

  it('Customer offers (with All customer offers) and Bundles only when there are any', () => {
    const none = render(ss.ShopMenuView, {
      d: d(),
      open: undefined,
      onPick: vi.fn(),
      nav: { open: vi.fn() },
    });
    const tabs = (t: unknown) =>
      all(t)
        .filter((e) => e.props['accessibilityRole'] === 'tab')
        .map((x) => x.props['accessibilityLabel']);
    expect(tabs(none)).not.toContain('Customer offers');
    expect(textOf(none)).not.toContain('Bundles');
    const open = vi.fn();
    const some = render(ss.ShopMenuView, {
      d: d({ offers: [offer()], bundles: [card()] }),
      open: 'offers',
      onPick: vi.fn(),
      nav: { open },
    });
    expect(tabs(some)).toContain('Customer offers');
    const link = all(some).find((e) => textOf(e) === 'All customer offers' && e.props['onPress']);
    (link?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'offers', filter: {} });
    const top = render(ss.ShopMenuView, {
      d: d({ bundles: [card()] }),
      open: 'top',
      onPick: vi.fn(),
      nav: { open },
    });
    expect(textOf(top)).toContain('Bundles');
  });

  it('the rail (Ruling 394): Top picks, categories, Brands; the open one has the amber bar', () => {
    const open = vi.fn();
    const onPick = vi.fn();
    const tree = render(ss.ShopMenuView, {
      d: d(),
      open: 'CE',
      onPick,
      nav: { open },
      extra: { all: { items: [], brands: [{ slug: 'nova', name: 'Nova', count: 3 }] } },
    });
    const tabs = all(tree).filter((e) => e.props['accessibilityRole'] === 'tab');
    expect(tabs.map((x) => x.props['accessibilityLabel'])).toEqual([
      'Top picks',
      'IT',
      'Consumer electronics',
      'Brands',
    ]);
    expect(
      tabs.map((x) => (x.props['accessibilityState'] as { selected: boolean }).selected),
    ).toEqual([false, false, true, false]);
    (tabs[3]?.props['onPress'] as () => void)();
    expect(onPick).toHaveBeenCalledWith('brands');
    const tile = all(tree).find((e) => e.props['accessibilityLabel'] === 'TVs, 1 item');
    (tile?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({
      name: 'products',
      query: { category: 'CE', group: 'tvs' },
    });
    const text = textOf(tree);
    expect(text).toContain('See all in Consumer electronics');
    expect(text).toContain('Shop by type');
  });

  it('tiles three to a row beside the rail at 390 px: no count line, no card box', () => {
    const tree = render(ss.ShopMenuView, {
      d: d(),
      open: 'IT',
      onPick: vi.fn(),
      nav: { open: vi.fn() },
    });
    const tile = all(tree).find((e) => e.props['accessibilityLabel'] === 'Laptops, 4 items');
    const style = flatten(tile?.props['style'] as never) as Record<string, number>;
    expect(style.width).toBe(83); // (390 - 96 - 24 - 2 * 10) / 3
    expect(style.borderWidth ?? 0).toBe(0);
    expect(style.shadowOpacity ?? 0).toBe(0);
    expect(textOf(tile)).toBe('Laptops');
  });

  it('Top picks: popular types, new arrivals; a product tile opens the product, See all the list', () => {
    const open = vi.fn();
    const tree = render(ss.ShopMenuView, {
      d: d({ newLaunches: [card({ isNew: true })] }),
      open: undefined,
      onPick: vi.fn(),
      nav: { open },
    });
    const text = textOf(tree);
    expect(text).toContain('Popular types');
    expect(text).toContain('New arrivals');
    expect(text).not.toMatch(/stock|qty|warehouse|cost|₹/i);
    // M10 (UX review 09-12-2026): a product tile says (and shows) its model code too
    const p = all(tree).find((e) =>
      String(e.props['accessibilityLabel']).startsWith(`${card().name}, model `),
    );
    expect(text).toContain(String(card().model).split('@')[0]);
    (p?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'product', id: card().id });
    const seeAll = all(tree).filter((e) => textOf(e) === 'See all' && e.props['onPress']);
    (seeAll[0]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith({ name: 'products', query: { new: '1' } });
  });

  it('Brands: brand tiles open the brand store (Ruling 418)', () => {
    const open = vi.fn();
    const tree = render(ss.ShopMenuView, {
      d: d(),
      open: 'brands',
      onPick: vi.fn(),
      nav: { open },
      extra: { all: { items: [card()], brands: [{ slug: 'nova', name: 'Nova', count: 3 }] } },
    });
    expect(textOf(tree)).toContain('Shop by brand');
    const tile = all(tree).find((e) => e.props['accessibilityLabel'] === 'Nova, 3 products');
    (tile?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'brand', slug: 'nova' });
  });
});

describe('shop category landing (Ruling 373)', () => {
  it('the band shows the counts, the no-price line and "See all N products"', () => {
    const open = vi.fn();
    const tree = render(ss.ShopMenuView, {
      d: {
        categories: [
          { code: 'IT', name: 'IT', groups: [{ slug: 'aio', name: 'Aio', count: 5, photo: null }] },
        ],
        newLaunches: [],
        boughtBefore: [],
        offers: [],
        bundles: [],
      },
      open: 'IT',
      onPick: vi.fn(),
      nav: { open },
      summary: {
        counts: '56 products · 3 brands · 12 with customer offers',
        total: 56,
        note: 'Prices are not shown on this login',
      },
    });
    const text = textOf(tree);
    expect(text).toContain('56 products · 3 brands · 12 with customer offers');
    expect(text).toContain('Prices are not shown on this login');
    expect(text).toContain('See all 56 products');
    expect(text).not.toMatch(/viewer|dealer|stock|mrp|% off/i);
  });

  it('brands as text tiles and price ranges as chips open filtered lists', () => {
    const open = vi.fn();
    const tree = render(ln.BrandAndPrice, {
      brands: [{ slug: 'nova', name: 'Nova', count: 40 }],
      bands: [{ label: 'Under ₹10,000', query: { category: 'IT', maxPrice: '10000' } }],
      category: 'IT',
      nav: { open },
    });
    // owner 27-11: "Top brands" and "Shop by price" in one sheet; a brand with no logo file is
    // a clean wordmark of its name (never a product photo)
    expect(textOf(tree)).toContain('Top brands');
    expect(textOf(tree)).toContain('NOVA');
    expect(textOf(tree)).toContain('Prices include GST');
    // Ruling 394: the count is spoken, not shown
    expect(textOf(tree)).not.toContain('40 products');
    const links = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(links.map((e) => e.props['accessibilityLabel'])).toEqual([
      'Nova, 40 products',
      'Under ₹10,000',
    ]);
    links.forEach((e) => (e.props['onPress'] as () => void)());
    expect(open.mock.calls).toEqual([
      [{ name: 'products', query: { category: 'IT', brand: 'nova' } }],
      [{ name: 'products', query: { category: 'IT', maxPrice: '10000' } }],
    ]);
    // no brands and no price role: nothing at all
    const none = render(ln.BrandAndPrice, { brands: [], bands: [], category: 'IT', nav: { open } });
    expect(textOf(none)).toBe('');
  });

  it('2 x 2 cards: real photos, their titles, and See all opens the list (owner 27-11)', () => {
    const open = vi.fn();
    const p = (n: number) => ({
      id: `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      name: `Cooler ${n}`,
      brand: 'Nova',
      model: `C-${n}`,
      photo: { id: `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}` },
      isNew: false,
      bundle: null,
      offerCount: 0,
      isBestseller: false,
      isBack: false,
      specLine: null,
    });
    const tree = render(ln.QuadRow, {
      quads: [
        {
          id: 'type-cooler',
          title: 'Cooler',
          query: { category: 'SDA', group: 'cooler' },
          items: [p(1), p(2), p(3), p(4)],
        },
        { id: 'new', title: 'New arrivals', query: { category: 'SDA', new: '1' }, items: [p(5)] },
      ],
      nav: { open },
    });
    const text = textOf(tree);
    expect(text).toContain('Cooler');
    expect(text).toContain('New arrivals');
    expect(text).toContain('C-1');
    expect(text).not.toMatch(/stock|mrp|% off|scheme/i);
    const more = all(tree).filter((e) => e.props['accessibilityLabel'] === 'See all Cooler');
    (more[0]!.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({
      name: 'products',
      query: { category: 'SDA', group: 'cooler' },
    });
    expect(textOf(render(ln.QuadRow, { quads: [], nav: { open } }))).toBe('');
  });

  it('the category bundles as chips: "Laptop bundles" opens that list (Ruling 403)', () => {
    const open = vi.fn();
    const links = [
      {
        id: 'bundles-laptop',
        title: 'Laptop bundles',
        count: 30,
        query: { category: 'IT' as const, group: 'laptop', has: 'bundle' as const },
      },
    ];
    const tree = render(ln.BundleChips, { links, nav: { open } });
    const text = textOf(tree);
    expect(text).toContain('Bundles');
    expect(text).toContain('Laptop bundles');
    expect(text).not.toMatch(/₹|save|saving|free|stock/i);
    const chips = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(chips.map((e) => e.props['accessibilityLabel'])).toEqual([
      'Laptop bundles, 30 products',
    ]);
    (chips[0]!.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({
      name: 'products',
      query: { category: 'IT', group: 'laptop', has: 'bundle' },
    });
    // none in the category: nothing at all
    expect(render(ln.BundleChips, { links: [], nav: { open } })).toBeNull();
  });

  it('a rail sheet: title, See all to its list, nothing when empty', () => {
    const open = vi.fn();
    const rail = {
      id: 'new',
      title: 'New arrivals',
      query: { category: 'IT' as const, new: '1' as const },
      source: 'first' as const,
    };
    const tree = render(ln.RailSheet, { rail, items: [card({ isNew: true })], nav: { open } });
    expect(textOf(tree)).toContain('New arrivals');
    const see = all(tree).find(
      (e) => e.props['accessibilityRole'] === 'link' && textOf(e).includes('See all'),
    );
    (see?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({ name: 'products', query: { category: 'IT', new: '1' } });
    expect(render(ln.RailSheet, { rail, items: [], nav: { open } })).toBeNull();
  });
});

describe('product list (Ruling 134)', () => {
  const data: ProductsResponse['data'] = {
    items: [card({ price })],
    nextCursor: 'c1',
    total: 30,
    facets: {
      brands: [{ slug: 'nova', name: 'Nova', count: 30 }],
      categories: [{ code: 'IT', count: 30 }],
      groups: [{ slug: 'laptops', name: 'Laptops', count: 30 }],
    },
  };
  const props = (over: object = {}) => ({
    role: 'owner',
    query: { category: 'IT' },
    data,
    items: data.items,
    onQuery: vi.fn(),
    onFilters: vi.fn(),
    sort: 'newest',
    onSort: vi.fn(),
    priceOrderOff: false,
    refusedNote: false,
    next: 'c1',
    moreBusy: false,
    moreError: '',
    onMore: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  });

  it('price orders for price roles; the quiet line and no price orders for others', () => {
    const owner = textOf(render(ss.ProductListView, props()));
    // Ruling 424: one Sort pill in the control row; the choices are in the filter sheet
    expect(owner).toContain('Sort: Newest');
    expect(sm.sortChips('owner', {}, false)).toContain('price_asc');
    expect(sm.sortChips('viewer', {}, false)).not.toContain('price_asc');
    expect(owner).not.toContain('Showing');
    expect(owner).toContain('Show all');
    expect(owner).not.toContain('Show more');
    const viewer = textOf(render(ss.ProductListView, props({ role: 'viewer', items: [card()] })));
    expect(viewer).not.toContain('Price: low to high');
    expect(viewer).toContain('Prices are not shown on this login');
  });

  it('a refused price order says so', () => {
    const text = textOf(
      render(ss.ProductListView, props({ refusedNote: true, priceOrderOff: true })),
    );
    expect(text).toContain('Price order cannot be shown right now');
    expect(text).not.toContain('Price: low to high');
  });

  it('an empty search says how to search', () => {
    const text = textOf(
      render(
        ss.ProductListView,
        props({ query: { q: 'zz' }, items: [], data: { ...data, items: [], total: 0 } }),
      ),
    );
    expect(text).toContain('No products match “zz”');
  });
});

describe('list filters (Ruling 342)', () => {
  const facets: ProductsResponse['data']['facets'] = {
    brands: [
      { slug: 'nova', name: 'Nova', count: 20 },
      { slug: 'zeta', name: 'Zeta', count: 10 },
    ],
    categories: [
      { code: 'IT', count: 25 },
      { code: 'CE', count: 5 },
    ],
    groups: [
      { slug: 'laptops', name: 'Laptops', count: 22 },
      { slug: 'aio', name: 'Aio', count: 8 },
    ],
  };
  const sheet = (role: string, over: object = {}) => ({
    role,
    draft: fl.draftOf({ category: 'IT' }),
    facets,
    sorts: sm.sortChips(role as never, {}, false),
    sort: 'newest',
    priceOff: false,
    allGroups: false,
    allBrands: false,
    onDraft: vi.fn(),
    onSort: vi.fn(),
    onAllGroups: vi.fn(),
    onAllBrands: vi.fn(),
    onClose: vi.fn(),
    onShow: vi.fn(),
    onClear: vi.fn(),
    ...over,
  });

  it('the sheet: sort, category, item group, brand, price for price roles, show only', () => {
    const owner = textOf(render(fl.FilterSheetView, sheet('owner', { bundles: true })));
    // review P1 point 20: the category is the page, not a filter
    expect(owner).not.toContain('Filters (');
    for (const w of [
      'Sort by',
      'Category',
      'Consumer electronics',
      'Product type',
      'Laptops',
      'Brand',
      'Zeta',
      'Price (incl. GST)',
      'Under ₹10,000',
      '₹1,00,000 and above',
      'Price: low to high',
      'Show only',
      'With customer offer',
      'Bundles',
      'New launches',
      'Clear all',
      'Show results',
    ])
      expect(owner, w).toContain(w);
    for (const role of ['viewer', 'accounts']) {
      const text = textOf(render(fl.FilterSheetView, sheet(role)));
      expect(text, role).not.toContain('Price');
      expect(text, role).not.toContain('₹');
      expect(text, role).toContain('Brand');
    }
    // Prices being updated: no price section even for a price role.
    expect(textOf(render(fl.FilterSheetView, sheet('owner', { priceOff: true })))).not.toContain(
      'Price (incl. GST)',
    );
    // Ruling 445: no Bundles choice while the server shows no bundles (the default)
    const off = textOf(render(fl.FilterSheetView, sheet('owner')));
    expect(off).not.toMatch(/bundle/i);
    expect(off).toContain('With customer offer');
  });

  it('a tick adds a brand; a category clears the item groups; a band fills the price boxes', () => {
    const onDraft = vi.fn();
    const tree = render(fl.FilterSheetView, sheet('owner', { onDraft }));
    const press = (label: string) =>
      (
        all(tree).find((e) => String(e.props['accessibilityLabel']).startsWith(label))?.props[
          'onPress'
        ] as () => void
      )();
    press('Zeta, 10');
    expect(onDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: { category: 'IT', brand: 'zeta' } }),
    );
    press('Consumer electronics, 5');
    expect(onDraft.mock.lastCall?.[0].query).toEqual(
      expect.objectContaining({ category: 'CE', group: undefined }),
    );
    const band = all(tree).find(
      (e) => e.props['accessibilityRole'] === 'button' && textOf(e) === '₹10,000 to ₹25,000',
    );
    (band?.props['onPress'] as () => void)();
    expect(onDraft).toHaveBeenLastCalledWith({
      query: { category: 'IT', minPrice: '10000', maxPrice: '25000' },
      minText: '10000',
      maxText: '25000',
    });
  });

  it('typed prices become the range; roles without prices never send one', () => {
    const d = { query: { brand: 'nova' }, minText: '25,000', maxText: '5000' };
    expect(fl.draftQuery(d, 'owner')).toEqual({
      brand: 'nova',
      minPrice: '5000',
      maxPrice: '25000',
    });
    expect(fl.draftQuery(d, 'viewer')).toEqual({ brand: 'nova' });
    expect(fl.rupeesOf('₹ 1,00,000')).toBe(100000);
    expect(fl.rupeesOf('0')).toBeUndefined();
    expect(fl.rupeesOf('abc')).toBeUndefined();
  });

  it('the bar: Filters with a count, quick toggles, removable chips and Clear all', () => {
    const onQuery = vi.fn();
    const onFilters = vi.fn();
    const q = { category: 'IT' as const, brand: 'nova,zeta', new: '1' as const };
    const tree = render(fl.FilterBar, { query: q, facets, onQuery, onFilters, bundles: true });
    const text = textOf(tree);
    // review P1 point 20: the category is the page; two brands and New launches
    expect(text).toContain('Filters (3)');
    // review P0 point 26: Bestsellers, New launches, Bundles, then Customer offers last
    expect(text).toContain('Customer offers');
    expect(text.indexOf('Bestsellers')).toBeLessThan(text.indexOf('Customer offers'));
    expect(text.indexOf('Bundles')).toBeGreaterThan(-1);
    expect(text.indexOf('Bundles')).toBeLessThan(text.indexOf('Customer offers'));
    // Ruling 445: off (the default), no Bundles chip
    const off = textOf(render(fl.FilterBar, { query: q, facets, onQuery, onFilters }));
    expect(off).not.toMatch(/bundle/i);
    expect(off).toContain('Customer offers');
    for (const w of ['IT', 'Nova', 'Zeta', 'New launches', 'Clear all']) expect(text).toContain(w);
    const remove = all(tree).find((e) => e.props['accessibilityLabel'] === 'Remove Zeta');
    (remove?.props['onPress'] as () => void)();
    expect(onQuery).toHaveBeenLastCalledWith({ category: 'IT', brand: 'nova', new: '1' });
    const clear = all(tree).find(
      (e) => e.props['accessibilityRole'] === 'button' && textOf(e) === 'Clear all',
    );
    (clear?.props['onPress'] as () => void)();
    expect(onQuery).toHaveBeenLastCalledWith({});
    const open = all(tree).find((e) => e.props['accessibilityLabel'] === 'Filters, 3 on');
    (open?.props['onPress'] as () => void)();
    expect(onFilters).toHaveBeenCalled();
  });

  it('a filter that finds nothing says how to get products back', () => {
    const text = textOf(
      render(ss.ProductListView, {
        role: 'owner',
        query: { category: 'IT', brand: 'zeta' },
        data: { items: [], nextCursor: null, total: 0, facets },
        items: [],
        onQuery: vi.fn(),
        onFilters: vi.fn(),
        sort: 'newest',
        onSort: vi.fn(),
        priceOrderOff: false,
        refusedNote: false,
        next: null,
        moreBusy: false,
        moreError: '',
        onMore: vi.fn(),
        onOpen: vi.fn(),
      }),
    );
    expect(text).toContain('No products match these filters');
    expect(text).toContain('Filters (1)'); // review P1 point 20: the brand only
  });

  it('the heading keeps the group or category a filter is added to', () => {
    expect(sm.listTitle({ group: 'laptops', has: 'offer' }, { group: 'Laptops' })).toBe('Laptops');
    expect(sm.listTitle({ category: 'CE', new: '1' })).toBe('Consumer electronics');
    expect(sm.listTitle({ group: 'laptops,aio', category: 'IT' })).toBe('IT');
    expect(sm.listTitle({ new: '1' })).toBe('New launches');
  });
});

describe('product page offers (Ruling 344)', () => {
  const line = (x: Partial<OfferBenefit>): OfferBenefit => ({
    appliesTo: { kind: 'brand' },
    upiCashback: null,
    upiNote: null,
    cardCashback: null,
    cardCashbackPct: null,
    cardLabel: null,
    emiType: null,
    emiTenures: null,
    banks: null,
    minBill: null,
    slabCashback: null,
    maxAmount: null,
    benefitText: null,
    validTo: null,
    ...x,
  });
  const lines = [
    line({ cardCashbackPct: 5, maxAmount: '5000.00', banks: 'ICICI Bank Credit Card' }),
    line({
      cardCashback: '700.00',
      cardLabel: 'Credit card / No-cost EMI',
      emiType: 'no_cost',
      emiTenures: '3 Mo',
      banks: 'Axis Bank Credit Card',
    }),
  ];
  const p = product({
    price: { amountInclGst: '98000.00', from: '2026-11-01' },
    offers: [{ ...offer(), lines }],
  });

  it('every role: the cashback details as the brand stated them, never a computed price (Ruling 347)', () => {
    for (const role of ['owner', 'viewer', 'accounts'] as const) {
      const onOpen = vi.fn();
      // product page redesign (owner 11-12-2026): always open, never a closed row
      const tree = render(ps.ProductOffers, { p, role, onOpen, open: true });
      const text = textOf(tree);
      for (const w of [
        'Offers for your customer',
        '5% cashback',
        'ICICI Bank Credit Card',
        '₹700 cashback',
        'No-cost EMI',
        'up to 3 months',
        'See all',
      ])
        expect(text, role).toContain(w);
      expect(text, role).not.toMatch(/Buy for|EMI ₹|× \dm|98,000|93,100|4,900/);
      // owner 27-11: Amazon "Offers" cards, white with a grey edge, the kind in bold; no yellow
      expect(text, role).toContain('Bank offer');
      expect(JSON.stringify(tree)).not.toMatch(/#FFCC00|#FFF8E3|#F0D58A/);
      const cardLink = all(tree).find((e) =>
        /^Bank offer\. ₹700 cashback/.test(String(e.props['accessibilityLabel'])),
      );
      expect(cardLink).toBeDefined();
      (cardLink?.props['onPress'] as () => void)();
      expect(onOpen).toHaveBeenLastCalledWith({ name: 'offer', id: offer().id });
    }
  });

  it('a product card with an offer shows no Customer offer badge (owner 27-11-2026)', () => {
    const tree = render(ui.ProductTile, { p: card({ offerCount: 1 }), onOpen: vi.fn() });
    expect(
      all(tree).find((e) => textOf(e) === 'Customer offer' && e.type === 'Text'),
    ).toBeUndefined();
  });
});

describe('shop wording (Rulings 58, 111, 126)', () => {
  const dir = join(import.meta.dirname, '../src/shop');
  const files = readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')] as const);
  /** The text a person can read: string literals and JSX text. */
  const words = (src: string) =>
    [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<>{}]+)</g)]
      .map((x) => x[1] ?? x[2] ?? x[3] ?? '')
      // API error codes (price_sort_unavailable) are not shown to anyone
      .filter((w) => !/^[a-z]+(_[a-z]+)+$/.test(w))
      .join(' | ');

  it('no stock, ordering, cart, payment, chat or teaser words (owner 04-12-2026: the word scheme is allowed)', () => {
    expect(files.length).toBeGreaterThan(4);
    for (const [f, src] of files) {
      expect(words(src), f).not.toMatch(
        /\bstock\b|availab|deliver|dispatch|warehouse|\bqty\b|quantity|add to cart|\bcart\b|buy now|order now|reorder|place order|pay now|whatsapp|coming soon|launching|stay tuned|\bclaim\b|\bapply\b|activate|% off|mrp|dealer|credit limit/i,
      );
      expect(src, f).not.toMatch(/wa\.me|whatsapp:/i);
    }
  });
});

describe('home, shop first (Rulings 127, 137)', () => {
  const d: CatalogueHome['data'] = {
    categories: [
      {
        code: 'IT',
        name: 'IT',
        groups: [{ slug: 'laptops', name: 'Laptops', count: 4, photo: null }],
      },
    ],
    newLaunches: [card()],
    boughtBefore: [card({ id: '8b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f', name: 'Old buy' })],
    offers: [offer()],
    bundles: [card({ id: '9b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f', name: 'Bundle box' })],
  };

  it('review P1 points 8, 16: Buy again first, no lead tiles; a rail card opens its Shop screen', () => {
    const open = vi.fn();
    const tree = render(hr.HomeRailsView, { rails: sm.homeRails(d), open });
    const heads = all(tree)
      .filter((e) => e.props['accessibilityRole'] === 'header')
      .map(textOf);
    expect(heads).toEqual(['Buy again', 'Shop by category', 'Bundles', 'New launches']);
    // owner 11-12-2026: "Show all ›" is a small text link again (no big black arrow button)
    const seeAll = all(tree).filter(
      (e) => e.props['accessibilityRole'] === 'link' && textOf(e) === 'Show all',
    );
    (seeAll[0]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith({ name: 'bought' });
    // review P1 point 16: no dark lead tile on Bundles or New launches
    const links = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(links.some((e) => /, see all$/.test(String(e.props['accessibilityLabel'])))).toBe(false);
    expect(textOf(tree)).not.toContain('JUST ADDED');
    // Ruling 344 (owner 23-11): no brand offer on Home, even with live offers
    expect(textOf(tree)).not.toMatch(/Festive card offer|₹2,000 cashback/);
    // a group listed under two categories is one tile
    const cooler = { slug: 'cooler', name: 'Cooler', count: 6, photo: null };
    const twice = sm.topGroups([
      { code: 'CE', name: 'CE', groups: [cooler] },
      { code: 'SDA', name: 'SDA', groups: [cooler] },
    ] as never);
    expect(twice.map((g) => g.slug)).toEqual(['cooler']);
  });

  it('Ruling 433 (point 77): Shop by category is two tiles a row, the first six types, then See all categories', () => {
    const open = vi.fn();
    const groups = ['fan', 'iron', 'mixer', 'kettle', 'toaster', 'heater', 'geyser'].map(
      (slug, i) => ({ slug, name: slug, count: 20 - i, photo: null }),
    );
    const rails = sm.homeRails({ ...d, categories: [{ code: 'SDA', name: 'SDA', groups }] });
    const tiles = rails.find((r) => r.id === 'shop-by-category');
    expect(tiles?.kind === 'tiles' && tiles.groups.map((g) => g.slug)).toEqual(
      groups.slice(0, 6).map((g) => g.slug),
    );
    const tree = render(hr.CategoryTiles, {
      width: 358,
      groups: tiles?.kind === 'tiles' ? tiles.groups : [],
      onOpen: open,
      onAll: open,
    });
    const photos = all(tree).filter((e) => e.type === ui.Photo);
    expect(photos).toHaveLength(6);
    // 171 x 128 at 390 (358 inside, a 16 pt gap), a 4:3 photo area on white; a type without a
    // photo a short soft-grey tile (Home preview 11-12-2026)
    const box = flatten(photos[0]?.props['style'] as never);
    expect(box['width']).toBe(171);
    expect([box['height'], box['backgroundColor']]).toEqual(
      photos[0]?.props['id'] ? [128, t.cardBg] : [86, homeHero.searchField],
    );
    const links = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    (links[0]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ slug: 'fan' }));
    expect(textOf(links.at(-1))).toBe('See all categories');
  });

  it("review P1 point 15: Shop by brand is Shop's brand tiles, A to Z, no cap; opens the store", () => {
    const open = vi.fn();
    const brands = [
      { slug: 'nimbus', name: 'Nimbus', count: 9 },
      { slug: 'hp', name: 'HP', count: 3 },
      { slug: 'none', name: 'None', count: 0 },
    ];
    const tree = render(hr.BrandSheet, { brands, open, width: 390 });
    const links = all(tree).filter(
      (e) =>
        e.props['accessibilityRole'] === 'link' &&
        /products?$/.test(String(e.props['accessibilityLabel'])),
    );
    expect(links.map((e) => e.props['accessibilityLabel'])).toEqual([
      'HP, 3 products',
      'Nimbus, 9 products',
    ]);
    (links[0]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith({ name: 'brand', slug: 'hp' });
    expect(textOf(tree)).not.toContain('See all');
    expect(render(hr.BrandSheet, { brands: [], open })).toBeNull();
  });

  it('home: search on top (in the band, Ruling 350), rails, summary cards, then the account card', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/account/HomeScreen.tsx'), 'utf8');
    const at = (x: string) => src.indexOf(x);
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home.indexOf('<ShopSearch')).toBeLessThan(home.indexOf('<OrderingForRow'));
    // Ruling 419: shortcuts, banners and cards (they replace the summary cards), then the rails.
    expect(at('<HomeHero')).toBeGreaterThan(0);
    expect(at('<HomeHero')).toBeLessThan(at('<CatalogueRails'));
    expect(at('<CatalogueRails')).toBeLessThan(at('<ReceivableCard'));
    expect(src).not.toMatch(/<SummaryCards/);
    expect(src).not.toMatch(/AgeingBar|glanceCards|BigAmount/);
  });

  it('the search bar sits on top of every Shop screen (results, lists, product), once', () => {
    const tab = readFileSync(join(import.meta.dirname, '../src/shop/ShopTab.tsx'), 'utf8');
    // Owner 23-11-2026: on Home and Shop the search band comes first, then "Deliver to"; the
    // band is drawn once by Home.tsx above the Deliver to row, so the Shop tab has none of its own.
    expect(tab).not.toMatch(/<ShopSearch/);
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home).toMatch(
      /const searchOnTop = \(tab === 'home' \|\| tab === 'shop'\) && mayShop && !notifying && !orderTop;/,
    );
    expect(home.indexOf('{searchOnTop && (')).toBeGreaterThan(0);
    expect(home.indexOf('<ShopSearch')).toBeLessThan(home.indexOf('<OrderingForRow'));
    expect(home).toMatch(/right=\{\s*searchOnTop \? undefined : \(?\s*<BellButton/);
    const screens = readFileSync(join(import.meta.dirname, '../src/shop/ShopScreens.tsx'), 'utf8');
    expect(screens).not.toMatch(/<ShopSearch nav=\{nav\}/);
  });

  it('Switch firm only when the person has another firm (Ruling 136; Ruling 433: the name opens it)', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(src).toMatch(/const multiFirm = me\.firms\.length > 1;/);
    expect(src).toMatch(/onPress=\{multiFirm \? \(\) => setPicking\(true\) : undefined\}/);
    expect(src).toMatch(/onSwitchFirm=\{multiFirm \? \(\) => setPicking\(true\) : undefined\}/);
    expect(src).toMatch(/setError\(SWITCH_FAILED\)/);
  });
});

describe('few search results (Ruling 386)', () => {
  const longName =
    'Nova Book 14 i5 16GB 512GB 14 inch FHD Windows 11 Office Home 2024 Natural Silver';
  const line = (x: Partial<OfferBenefit>): OfferBenefit =>
    ({
      appliesTo: { kind: 'brand' },
      upiCashback: null,
      upiNote: null,
      cardCashback: null,
      cardCashbackPct: null,
      cardLabel: null,
      emiType: null,
      emiTenures: null,
      banks: null,
      minBill: null,
      slabCashback: null,
      maxAmount: null,
      benefitText: null,
      validTo: null,
      ...x,
    }) as OfferBenefit;
  const full = product({
    name: longName,
    partNo: 'PN-883TU',
    warranty: '1 year onsite',
    offers: [
      {
        ...offer(),
        lines: [
          line({ cardCashback: '4000.00', banks: 'Axis Bank' }),
          line({ cardCashback: '2500.00', banks: 'HDFC Bank' }),
          line({ emiType: 'no_cost', emiTenures: '3 & 6 Mo' }),
        ],
      },
    ],
  });

  it('a wide row: the full name, brand, group, model, part no., warranty, offers line, price', () => {
    const text = textOf(
      render(rs.ResultRowView, { p: card({ name: longName, price }), full, onOpen: () => {} }),
    );
    expect(text).toContain(longName);
    expect(text).toContain('Nova · Laptops · IT');
    expect(text).toContain('Model NB14-I5');
    expect(text).toContain('Part no. PN-883TU');
    expect(text).toContain('Warranty 1 year onsite');
    expect(text).toContain('Customer offers ₹4,000 card cashback · No-cost EMI');
    expect(text).toContain('₹54,99000 incl. GST');
    expect(text).not.toMatch(/Buy for|MRP|% off|stock|warehouse/i);
    // the name is never cut to 2 lines in a row
    const name = all(
      render(rs.ResultRowView, { p: card({ name: longName }), onOpen: () => {} }),
    ).find((e) => e.props.children === longName);
    expect(name?.props.numberOfLines).toBeUndefined();
  });

  it('roles without prices: no figure; before the product read, the offer count', () => {
    const text = textOf(render(rs.ResultRowView, { p: card({ offerCount: 2 }), onOpen: () => {} }));
    expect(text).toContain('2 customer offers');
    // a placeholder warranty in the item master is left out
    const held = textOf(
      render(rs.ResultRowView, {
        p: card(),
        full: product({ warranty: '#' }),
        onOpen: () => {},
      }),
    );
    expect(held).not.toContain('Warranty');
    expect(text).not.toMatch(/₹|incl\. GST|Price on request/);
  });

  // search redesign (owner 11-12-2026): a search's results are always Home's tiles; a list that
  // is not a search keeps Ruling 386's rows
  it('a list of 1 to 4 shows rows (no "Showing"), 5 or more the grid', () => {
    const searched = render(ss.ProductListView, {
      role: 'owner',
      query: { q: 'nova' },
      onQuery: () => {},
      onFilters: () => {},
      sort: 'relevance',
      onSort: () => {},
      priceOrderOff: false,
      refusedNote: false,
      next: null,
      moreBusy: false,
      moreError: '',
      onMore: () => {},
      onOpen: () => {},
      data: {
        items: [],
        nextCursor: null,
        total: 1,
        facets: { brands: [], categories: [], groups: [] },
      },
      items: [card()],
    });
    expect(textOf(searched)).not.toContain('Part no.');
    const base = {
      role: 'owner',
      query: { group: 'laptops' },
      onQuery: () => {},
      onFilters: () => {},
      sort: 'relevance',
      onSort: () => {},
      priceOrderOff: false,
      refusedNote: false,
      next: null,
      moreBusy: false,
      moreError: '',
      onMore: () => {},
      onOpen: () => {},
    };
    const data = (n: number) => ({
      items: [],
      nextCursor: null,
      total: n,
      facets: { brands: [], categories: [], groups: [] },
    });
    const one = render(ss.ProductListView, {
      ...base,
      data: data(1),
      items: [card({ name: longName, price })],
      details: { [card().id]: full },
    });
    expect(textOf(one)).toContain('Part no. PN-883TU');
    expect(textOf(one)).not.toContain('Showing');
    const many = Array.from({ length: 5 }, (_, i) =>
      card({ id: `7b0e8f0a-0f4b-4a54-9d0f-00000000000${i}`, price }),
    );
    expect(
      textOf(render(ss.ProductListView, { ...base, data: data(5), items: many })),
    ).not.toContain('Showing');
  });

  it('a search with no results: tips, popular types, brands, new arrivals', () => {
    const home = {
      categories: [
        {
          code: 'IT',
          name: 'IT',
          groups: [
            { slug: 'laptops', name: 'Laptops', count: 42, photo: null },
            { slug: 'monitors', name: 'Monitors', count: 17, photo: null },
          ],
        },
      ],
      newLaunches: [card({ isNew: true }), card({ id: '7b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e70' })],
      boughtBefore: [],
      offers: [],
      bundles: [],
    } as unknown as CatalogueHome['data'];
    const text = textOf(
      render(rs.NoResultsView, {
        term: 'zzqx',
        home,
        brands: [
          { slug: 'orbit', name: 'Orbit', count: 5 },
          { slug: 'nova', name: 'Nova', count: 20 },
        ],
        nav: { open: () => {} },
      }),
    );
    expect(text).toContain('No results for “zzqx”');
    expect(text).toContain('Popular categories');
    expect(text.indexOf('Laptops')).toBeLessThan(text.indexOf('Monitors'));
    expect(text.indexOf('Nova')).toBeLessThan(text.indexOf('Orbit'));
    expect(text).toContain('New arrivals');
  });
});

describe('search fix line (Ruling 395)', () => {
  const fix = { kind: 'corrected' as const, showing: 'refrigerator', original: 'refigerator' };

  it('"Showing results for" the corrected words; "Search instead for" asks exactly', () => {
    const asked: unknown[] = [];
    const tree = render(rs.SearchFix, {
      query: { q: 'refigerator', brand: 'zeno' },
      fix,
      onQuery: (q: unknown) => asked.push(q),
    });
    expect(textOf(tree)).toContain('Showing results for refrigerator');
    const link = all(tree).find(
      (e) => textOf(e) === 'Search instead for refigerator' && e.props['onPress'],
    );
    (link?.props['onPress'] as () => void)();
    expect(asked).toEqual([{ q: 'refigerator', brand: 'zeno', exact: '1' }]);
  });

  it('nothing without a fix, or when the words were asked for exactly', () => {
    expect(
      render(rs.SearchFix, { query: { q: 'laptop' }, fix: undefined, onQuery: () => {} }),
    ).toBeNull();
    expect(
      render(rs.SearchFix, { query: { q: 'fridge', exact: '1' }, fix, onQuery: () => {} }),
    ).toBeNull();
  });
});

describe('Ruling 407: product photos on a light grey box, Amazon-style', () => {
  it('the photo box is the photoBg token; the photo is contained, centred, with a small inset', async () => {
    const theme = await import('../src/theme');
    expect(theme.t.photoBg).toBe('#F7F7F7');
    expect(ui.u.photo).toMatchObject({
      backgroundColor: theme.t.photoBg,
      alignItems: 'center',
      justifyContent: 'center',
      aspectRatio: 1,
    });
    // Ruling 433 (point 78): the trimmed product fills 86% of the box
    expect(ui.u.img).toEqual({ width: '86%', height: '86%' });
    const src = readFileSync(join(__dirname, '../src/shop/ui.tsx'), 'utf8');
    expect(src).toMatch(/resizeMode="contain"/);
  });
  it('no product thumbnail wrapper paints its own background over the grey box', () => {
    const dir = join(__dirname, '../src');
    for (const f of [
      'ordering/CartScreen.tsx',
      'wishlist/WishlistScreen.tsx',
      'ordering/OrdersScreen.tsx',
      'account/DocumentDetail.tsx',
      'shop/ProductGallery.tsx',
      'shop/Results.tsx',
    ]) {
      const s = readFileSync(join(dir, f), 'utf8');
      expect(s, f).toMatch(/<Photo\b/);
      for (const m of s.matchAll(/^\s*(thumb|photo|photos):\s*\{[^}]*\}/gm))
        expect(m[0], f).not.toMatch(/backgroundColor/);
    }
  });
});

describe('Ruling 408: product badges on the phone', () => {
  const badgeTexts = (tree: unknown) =>
    all(tree)
      .filter(
        (e) =>
          e.type === 'Text' &&
          ['Customer offer', 'Bestseller', 'New', 'Back in stock', 'Bundle'].includes(textOf(e)),
      )
      .map((e) => textOf(e));
  const ALL = {
    offerCount: 1,
    isBestseller: true,
    isNew: true,
    isBack: true,
    bundle: { addOns: [{ name: 'Sleeve', units: 1 }] },
  };

  it('Ruling 441: a card: one badge by priority, top-left, theme colours, words in its spoken name', () => {
    const tree = render(ui.ProductTile, { p: card(ALL), onOpen: vi.fn() });
    expect(badgeTexts(tree)).toEqual(['Bestseller']);
    const link = all(tree).find((e) => e.type === 'Pressable');
    expect(link?.props['accessibilityLabel']).toBe(
      'Nova Book 14 i5 16GB 512GB, Bestseller in its category',
    );
    const best = all(tree).find((e) => e.type === 'Text' && textOf(e) === 'Bestseller');
    expect(JSON.stringify(best?.props['style'])).toContain(badge.bestsellerBg);
    expect(
      badgeTexts(
        render(ui.ProductTile, { p: card({ isBack: true, isNew: true }), onOpen: vi.fn() }),
      ),
    ).toEqual(['New']);
    expect(badgeTexts(render(ui.ProductTile, { p: card(), onOpen: vi.fn() }))).toEqual([]);
  });

  it('a result row shows the card badges', () => {
    const tree = render(rs.ResultRowView, {
      p: card({ isBack: true, bundle: ALL.bundle }),
      onOpen: () => {},
    });
    expect(badgeTexts(tree)).toEqual(['Back in stock']);
  });

  it('the product page shows every badge, in order', () => {
    const tree = render(ps.ProductView, { p: product(ALL), role: 'viewer', onOpen: vi.fn() });
    // product page redesign (owner 11-12-2026): "New" sits on the photo
    expect(badgeTexts(tree)).toEqual(['Bestseller', 'Back in stock', 'Bundle', 'Customer offer']);
  });

  it('the bar has a Bestsellers quick chip; on, it is a removable chip', () => {
    const onQuery = vi.fn();
    const facets = { brands: [], categories: [], groups: [] };
    const off = render(fl.FilterBar, { query: {}, facets, onQuery, onFilters: vi.fn() });
    const chip = all(off).find((e) => e.type === 'Pressable' && textOf(e) === 'Bestsellers');
    (chip?.props['onPress'] as () => void)();
    expect(onQuery).toHaveBeenLastCalledWith({ best: '1' });
    const on = render(fl.FilterBar, { query: { best: '1' }, facets, onQuery, onFilters: vi.fn() });
    expect(all(on).some((e) => e.props['accessibilityLabel'] === 'Remove Bestsellers')).toBe(true);
  });

  it('Badges.tsx takes every colour from the theme (no literal colour)', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/shop/Badges.tsx'), 'utf8');
    expect(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});

describe('Ruling 422: cards line up and read cleanly', () => {
  const styleOf = (e: El) => flat(e.props['style']);
  const flat = (s: unknown): Record<string, unknown> =>
    Array.isArray(s)
      ? Object.assign({}, ...s.map(flat))
      : s && typeof s === 'object'
        ? { ...s }
        : {};
  const order = (tree: unknown) =>
    all(tree)
      .filter((e) => e.type === 'Text' || e.type === ui.ClampedName)
      .map((e) => textOf(e));

  // amended by Ruling 424 (Fable's review): no empty model line; the foot is pinned instead
  it('the model shows only before "@"; no model line without a model', () => {
    const at = textOf(
      render(ui.ProductTile, {
        p: card({ model: 'MRD190D2CWDW@Y2310100060024' }),
        onOpen: vi.fn(),
      }),
    );
    expect(at).toContain('MRD190D2CWDW');
    expect(at).not.toContain('@');
    const none = render(ui.ProductTile, { p: card({ model: null }), onOpen: vi.fn() });
    expect(all(none).filter((e) => e.type === 'Text' && textOf(e) === '')).toHaveLength(0);
  });

  // amended by Ruling 424 (Fable's review): at most two lines, no reserved second line (the
  // card's foot is pinned, so prices still line up across a rail)
  it('the title takes at most two lines and is clamped at a word', () => {
    const tree = render(ui.ProductTile, { p: card(), onOpen: vi.fn() });
    const name = all(tree).find((e) => e.type === ui.ClampedName);
    expect(name?.props['lines']).toBe(2);
    expect(flat(name?.props['style'])['minHeight']).toBeUndefined();
  });

  // amended by Ruling 424: model, spec line, then the foot (add-on line, then the price)
  it('the model, the spec line, then the add-on line and the price at the foot', () => {
    const tree = render(ui.ProductTile, {
      p: card({
        price,
        specLine: 'Core i5 · 16 GB',
        bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] },
      }),
      onOpen: vi.fn(),
    });
    const rows = order(tree);
    const iModel = rows.indexOf('NB14-I5');
    const iSpec = all(tree).findIndex((e) => e.type === ui.SpecText);
    const iWith = rows.indexOf('+ Laptop bag');
    const iPrice = rows.findIndex((x) => x === '54,990');
    expect(iModel).toBeGreaterThan(-1);
    expect(iSpec).toBeGreaterThan(-1);
    expect(iWith).toBeGreaterThan(iModel);
    expect(iPrice).toBeGreaterThan(iWith);
  });

  // amended by Ruling 424 (Fable's review): one size, wraps to two lines; no line without a model
  it('a long model code keeps its size and wraps to two lines, never "…"', () => {
    const tree = render(ui.ProductTile, {
      p: card({ model: 'V501MV-03100U012WS' }),
      onOpen: vi.fn(),
    });
    const sub = all(tree).find((e) => e.type === 'Text' && textOf(e) === 'V501MV-03100U012WS');
    expect(sub?.props['adjustsFontSizeToFit']).toBeUndefined();
    expect(sub?.props['numberOfLines']).toBe(2);
    expect(styleOf(sub!)['fontSize']).toBe(13);
    const none = render(ui.ProductTile, { p: card({ model: null }), onOpen: vi.fn() });
    expect(
      all(none).some((e) => e.type === 'Text' && styleOf(e)['fontSize'] === 13 && textOf(e) === ''),
    ).toBe(false);
  });

  // owner 27-11 (Amazon): a raised small "₹" and paise round the whole rupees, "incl. GST" after
  it('the price reads "₹54,990⁰⁰ incl. GST": the "₹" and the paise at half the figure', () => {
    const tree = render(ui.ProductTile, { p: card({ price }), onOpen: vi.fn() });
    const fig = all(tree).find((e) => e.props['testID'] === 'price');
    expect(fig?.props['accessibilityLabel']).toBe('₹54,990');
    const parts = all(fig).filter((e) => e.type === 'Text');
    expect(parts.map((e) => textOf(e))).toEqual(['₹', '54,990', '00']);
    expect(parts.map((e) => styleOf(e)['fontSize'])).toEqual([10, 20, 10]);
    expect(textOf(tree)).toContain('₹54,99000 incl. GST');
  });

  it('the add-on line is clamped at a word too; specs end after a whole spec', () => {
    const tree = render(ui.ProductTile, {
      p: card({ price, bundle: { addOns: [{ name: 'Laptop bag', units: 1 }] } }),
      onOpen: vi.fn(),
    });
    const names = all(tree).filter((e) => e.type === ui.ClampedName);
    expect(names.map((e) => e.props['lines'])).toEqual([2, 2]);
    expect(textOf(names[1]!)).toBe('+ Laptop bag');
    // a Similar card's `why` is its spec line, two lines, cut only between specs
    const sim = render(ui.ProductTile, {
      p: { ...card(), why: 'Core i5 · 16 GB' },
      onOpen: vi.fn(),
    });
    const spec = all(sim).find((e) => e.type === ui.SpecText);
    expect(spec?.props['line']).toBe('Core i5 · 16 GB');
    expect(spec?.props['lines'] ?? 2).toBe(2);
  });

  it('a card badge may wrap to two lines at a word (never "Back in st…"); a page badge stays one line', () => {
    const lines = (variant: 'card' | 'page') =>
      all(render(bd.BadgeList, { list: ['back', 'offer'], variant }))
        .filter((e) => e.type === 'Text')
        .map((e) => e.props['numberOfLines']);
    // review P0 point 5: the "Customer offer" chip keeps one line on a card (it shrinks to fit)
    expect(lines('card')).toEqual([2, 1]);
    expect(lines('page')).toEqual([1, 1]);
  });

  // amended by Ruling 424: no specs, no line and no gap (the foot keeps prices level)
  it('a card without specs has no spec line; a Similar card shows `why`, never both', () => {
    const none = render(ui.ProductTile, { p: { ...card(), why: null }, onOpen: vi.fn() });
    expect(all(none).filter((e) => e.type === ui.SpecText)).toHaveLength(0);
    const both = render(ui.ProductTile, {
      p: { ...card({ specLine: 'Core i7 · 32 GB' }), why: 'Core i5 · 16 GB' },
      onOpen: vi.fn(),
    });
    const specs = all(both).filter((e) => e.type === ui.SpecText);
    expect(specs.map((e) => e.props['line'])).toEqual(['Core i5 · 16 GB']);
  });

  it('product names in the cart, Wish List, orders and order review end at a word too', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
    for (const [f, n] of [
      ['ordering/CartScreen.tsx', 2],
      ['wishlist/WishlistScreen.tsx', 1],
      ['ordering/OrdersScreen.tsx', 1],
      ['ordering/ReviewScreen.tsx', 1],
    ] as const) {
      expect(
        src(f).match(/<ClampedName style=\{\w+\.(name|lineName|savedName)\} lines=\{\d\}>/g),
        f,
      ).toHaveLength(n);
    }
    // the Home hero's product cards leave out the model code too
    expect(src('home/Hero.tsx')).toContain('{cardTitle(p.name, modelText(p.model))}');
  });

  it('the search hint is whole: the short one on a narrow screen', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/shop/ui.tsx'), 'utf8');
    expect(src).not.toContain('model numbers');
    expect(src).toMatch(/searchHint\(/);
  });
});

describe('Ruling 424: results as list rows on the phone', () => {
  const flat = (s: unknown): Record<string, unknown> =>
    Array.isArray(s)
      ? Object.assign({}, ...s.map(flat))
      : s && typeof s === 'object'
        ? { ...s }
        : {};
  it('a list shows rows: 120px photo, 3-line title, model, spec line, 22px price', () => {
    const tree = render(ui.ProductGrid, {
      items: [card({ price, specLine: 'Core i5 · 16 GB' }), card({ id: 'x2', price })],
      onOpen: vi.fn(),
      rows: true,
    });
    const photos = all(tree).filter((e) => e.type === ui.Photo);
    expect(photos.map((e) => flat(e.props['style'])['width'])).toEqual([120, 120]);
    const names = all(tree).filter((e) => e.type === ui.ClampedName);
    expect(names.map((e) => e.props['lines'])).toEqual([3, 3]);
    expect(all(tree).filter((e) => e.type === ui.SpecText)).toHaveLength(1);
    const fig = all(tree).find((e) => e.type === 'Text' && textOf(e) === '54,990');
    expect(flat(fig!.props['style'])['fontSize']).toBe(22);
  });
  it('without `rows` (the brand store) the two-column cards stay', () => {
    const tree = render(ui.ProductGrid, { items: [card({ price })], onOpen: vi.fn() });
    expect(
      all(tree)
        .filter((e) => e.type === ui.ClampedName)
        .map((e) => e.props['lines']),
    ).toEqual([2]);
  });
});

describe('Ruling 424: the product page on the phone', () => {
  it('owner 27-11: Specifications (with the parsed specs) come after "About this item"', () => {
    const p = product({
      name: 'Laptop Nova (Core i5/16Gb/512Gb Ssd)',
      specs: [
        { label: 'Processor', value: 'Core i5' },
        { label: 'RAM', value: '16 GB' },
      ],
    });
    const text = textOf(render(ps.ProductView, { p, role: 'owner', onOpen: vi.fn() }));
    expect(text.indexOf('Specifications')).toBeGreaterThan(-1);
    expect(text.indexOf('Specifications')).toBeGreaterThan(text.indexOf('About this item'));
    expect(text).toContain('ProcessorCore i5');
    expect(text).toContain('RAM16 GB');
  });

  // product page redesign (owner 11-12-2026): the price in the title block in whole rupees; the
  // fixed bar over the nav is the stepper and Add to cart
  it('the price "₹54,990 incl. GST" in whole rupees, and the add bar', async () => {
    const text = textOf(
      render(ps.ProductView, { p: product({ price }), role: 'owner', onOpen: vi.fn() }),
    );
    expect(text).toContain('₹54,990');
    expect(text).toContain('incl. GST');
    const bars = await import('../src/ordering/ProductBars');
    const bar = render(bars.AddBarView, {
      units: 1,
      onUnits: vi.fn(),
      onAdd: vi.fn(),
      busy: false,
      problem: null,
    });
    expect(textOf(bar)).toBe('−+Add to cart');
    expect(textOf(bar)).toContain('Add to cart');
  });
});

describe('Ruling 445: bundles off (the API sends no bundle data)', () => {
  /** A card as the API sends it while bundles are off: no `bundle` key at all. */
  const offCard = (over: Partial<ProductCard> = {}): ProductCard => {
    const { bundle: _b, ...rest } = card(over);
    void _b;
    return rest;
  };

  it('Home has no Bundles rail and no empty section', () => {
    const d: CatalogueHome['data'] = {
      categories: [
        {
          code: 'IT',
          name: 'IT',
          groups: [{ slug: 'laptops', name: 'Laptops', count: 4, photo: null }],
        },
      ],
      newLaunches: [offCard()],
      boughtBefore: [offCard({ id: '8b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f', name: 'Old buy' })],
      offers: [],
    };
    const rails = sm.homeRails(d);
    expect(rails.map((r) => r.id)).toEqual(['buy-again', 'shop-by-category', 'new-launches']);
    const text = textOf(render(hr.HomeRailsView, { rails, open: vi.fn() }));
    expect(text).not.toMatch(/bundle/i);
  });

  it('a card shows no Bundle badge and no add-on line', () => {
    const p = offCard({ offerCount: 1 });
    const tile = textOf(render(ui.ProductTile, { p, onOpen: vi.fn() }));
    expect(tile).not.toMatch(/bundle|\+ /i);
    expect(tile).not.toContain('Customer offer'); // owner 27-11-2026
  });
});
