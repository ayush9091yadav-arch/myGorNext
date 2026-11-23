import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  CatalogueHome,
  Offer,
  OfferCard,
  OffersResponse,
  Product,
  ProductCard,
  ProductsResponse,
} from '@mygronext/shared';
import { rnMock } from './rn-shim';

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

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([ui.Photo]);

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
  id: '7b0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f',
  name: 'Nova Book 14 i5 16GB 512GB',
  brand: 'Nova',
  model: 'NB14-I5',
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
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
    expect(text).toContain('₹54,990 incl. GST');
    expect(text).toContain('New');
    expect(text).toContain('Bundle');
    expect(text).toContain('+ Laptop bag');
    expect(text).toContain('2 brand offers');
    const plain = textOf(render(ui.ProductTile, { p: card(), onOpen: vi.fn() }));
    expect(plain).not.toMatch(/₹|Bundle|offer/);
  });

  it('the product page: bundle price label for price roles, the quiet line for others', () => {
    const bundled = product({ price, bundle: { addOns: [{ name: 'Mouse', units: 2 }] } });
    const owner = textOf(render(ps.ProductView, { p: bundled, role: 'owner', onOffer: vi.fn() }));
    expect(owner).toContain('Bundle price');
    expect(owner).toContain('₹54,990 incl. GST');
    expect(owner).not.toContain('Indicative');
    expect(owner).toContain('Price from 01-11-2026');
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
    expect(viewer).toContain('Prices are shown to Owner and Purchaser logins');
    const ask = textOf(
      render(ps.ProductView, {
        p: product({ price: { amountInclGst: null, from: null } }),
        role: 'purchaser',
        onOffer: vi.fn(),
      }),
    );
    expect(ask).toContain('Price on request');
  });

  it('bundle and offers blocks render nothing when there are none', () => {
    const p = product();
    expect(ps.BundleBlock({ p })).toBeNull();
    expect(ps.ProductOffers({ p, onOffer: vi.fn() })).toBeNull();
    const withOffer = textOf(
      render(ps.ProductView, {
        p: product({ offers: [offer()] }),
        role: 'owner',
        onOffer: vi.fn(),
      }),
    );
    expect(withOffer).toContain('Brand offers on this product');
    expect(withOffer).toContain('₹2,000 cashback');
  });
});

describe('offers (decisions 120, 124, Ruling 128)', () => {
  const full: Offer = {
    ...offer(),
    note: 'Ask your GroNext team for the details.',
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
    facets: { brands: [] },
  };

  it('the offer page shows benefits, dates, the note, the brand terms and its products', () => {
    const text = textOf(
      render(os.OfferView, { o: full, products, role: 'owner', nav: { open: vi.fn() } }),
    );
    expect(text).toContain('Valid 01-11-2026 to 30-11-2026');
    expect(text).toContain('₹2,000 cashback on HDFC credit cards');
    expect(text).toContain('On bills of ₹40,000 or more');
    expect(text).toContain('Applies to Nova Laptops');
    expect(text).toContain('Note for partners');
    expect(text).toContain("Nova's offer. Nova's terms and dates apply.");
    expect(text).toContain('Products in this offer');
    expect(text).toContain('See all 3');
    expect(text).toContain('For your customers');
    const viewer = textOf(
      render(os.OfferView, { o: full, products, role: 'viewer', nav: { open: vi.fn() } }),
    );
    expect(viewer).toContain('Prices are shown to Owner and Purchaser logins');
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
    expect(textOf(tree)).toContain('No brand offers right now.');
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

  it('offer and bundle links only when there are any', () => {
    const none = textOf(
      render(ss.ShopMenuView, { d: d(), open: undefined, onPick: vi.fn(), nav: { open: vi.fn() } }),
    );
    expect(none).not.toContain('Brand offers');
    expect(none).not.toContain('Bundles');
    const some = textOf(
      render(ss.ShopMenuView, {
        d: d({ offers: [offer()], bundles: [card()] }),
        open: undefined,
        onPick: vi.fn(),
        nav: { open: vi.fn() },
      }),
    );
    expect(some).toContain('Brand offers');
    expect(some).toContain('Bundles');
  });

  it('the rail picks a category; its groups open the list', () => {
    const open = vi.fn();
    const tree = render(ss.ShopMenuView, { d: d(), open: 'CE', onPick: vi.fn(), nav: { open } });
    const tabs = all(tree).filter((e) => e.props['accessibilityRole'] === 'tab');
    expect(tabs.map((x) => x.props['accessibilityLabel'])).toEqual(['IT', 'Consumer electronics']);
    expect((tabs[1]?.props['accessibilityState'] as { selected: boolean }).selected).toBe(true);
    const tile = all(tree).find((e) => e.props['accessibilityLabel'] === 'TVs, 1 item');
    (tile?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith({
      name: 'products',
      query: { category: 'CE', group: 'tvs' },
    });
    expect(textOf(tree)).toContain('See all in Consumer electronics');
  });
});

describe('product list (Ruling 134)', () => {
  const data: ProductsResponse['data'] = {
    items: [card({ price })],
    nextCursor: 'c1',
    total: 30,
    facets: { brands: [{ slug: 'nova', name: 'Nova', count: 30 }] },
  };
  const props = (over: object = {}) => ({
    role: 'owner',
    query: { category: 'IT' },
    data,
    items: data.items,
    brand: undefined,
    onBrand: vi.fn(),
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
    expect(owner).toContain('Price: low to high');
    expect(owner).toContain('Showing 1 of 30');
    expect(owner).toContain('Show more');
    const viewer = textOf(render(ss.ProductListView, props({ role: 'viewer', items: [card()] })));
    expect(viewer).not.toContain('Price: low to high');
    expect(viewer).toContain('Prices are shown to Owner and Purchaser logins');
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

  it('no stock, ordering, cart, payment, chat, scheme or teaser words', () => {
    expect(files.length).toBeGreaterThan(4);
    for (const [f, src] of files) {
      expect(words(src), f).not.toMatch(
        /\bstock\b|availab|deliver|dispatch|warehouse|\bqty\b|quantity|add to cart|\bcart\b|buy now|order now|reorder|place order|pay now|whatsapp|scheme|coming soon|launching|stay tuned|\bclaim\b|\bapply\b|activate|% off|mrp|dealer|credit limit/i,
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

  it('the rails in order, each with See all; a rail card opens its Shop screen', () => {
    const open = vi.fn();
    const tree = render(hr.HomeRailsView, { rails: sm.homeRails(d), open });
    const heads = all(tree)
      .filter((e) => e.props['accessibilityRole'] === 'header')
      .map(textOf);
    expect(heads).toEqual([
      'Brand offers',
      'Shop by category',
      'Bundles',
      'New launches',
      'Bought before',
    ]);
    const seeAll = all(tree).filter(
      (e) => e.props['accessibilityRole'] === 'link' && textOf(e).startsWith('See all'),
    );
    (seeAll[4]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith({ name: 'bought' });
    const offerCard = all(tree).find((e) =>
      String(e.props['accessibilityLabel']).startsWith('Nova:'),
    );
    (offerCard?.props['onPress'] as () => void)();
    expect(open).toHaveBeenLastCalledWith({ name: 'offer', id: offer().id });
  });

  it('home: search and rails first, then the account card; the band stays on Outstanding', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/account/HomeScreen.tsx'), 'utf8');
    const at = (x: string) => src.indexOf(x);
    expect(at('<ShopSearch')).toBeGreaterThan(0);
    expect(at('<ShopSearch')).toBeLessThan(at('<CatalogueRails'));
    expect(at('<CatalogueRails')).toBeLessThan(at('title="Your account"'));
    expect(src).not.toMatch(/AgeingBar|glanceCards|BigAmount/);
  });

  it('the search bar sits on top of every Shop screen (results, lists, product), once', () => {
    const tab = readFileSync(join(import.meta.dirname, '../src/shop/ShopTab.tsx'), 'utf8');
    expect(tab).toMatch(/<ShopSearch nav=\{\{ open \}\} \/>\s*\{stack\.map/);
    const screens = readFileSync(join(import.meta.dirname, '../src/shop/ShopScreens.tsx'), 'utf8');
    expect(screens).not.toMatch(/<ShopSearch nav=\{nav\}/);
  });

  it('Switch firm only when the person has another firm (Ruling 136)', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(src).toMatch(/others\.length > 0 && \(/);
    expect(src).toMatch(/Switch firm/);
    expect(src).toMatch(/The firm was not switched\. Try again\./);
  });
});
