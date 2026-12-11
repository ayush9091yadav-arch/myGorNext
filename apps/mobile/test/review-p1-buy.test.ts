import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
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
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
  request: vi.fn(),
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
    ) {
      super(code);
    }
  }
  return {
    ...api,
    ApiError,
    PORTAL_ORIGIN: 'https://my.gronext.in',
    apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
  };
});

const m = await import('../src/ordering/model');
const ui = await import('../src/ordering/ui');
const shopUi = await import('../src/shop/ui');
/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([shopUi.Photo, shopUi.ClampedName, shopUi.SpecText, ui.QuickAdd]);

// Review P1, the buying path, on the phone. Synthetic data only.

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
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const buttons = (tree: unknown) =>
  all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();
const byLabel = (node: unknown, label: string): El | undefined =>
  all(node).find((e) => e.props['accessibilityLabel'] === label);

describe('review P1 9: a card line in the cart is the − n + stepper (phone)', () => {
  it('a typed number keeps the cart rule (1 to 50); empty keeps; 0 only on a card line', () => {
    expect(m.typedUnits('', 4)).toBe(4);
    expect(m.typedUnits('7', 4)).toBe(7);
    expect(m.typedUnits('99', 4)).toBe(50);
    expect(m.typedUnits('0', 4)).toBe(1);
    expect(m.typedUnits('0', 4, 0)).toBe(0);
    expect(m.typedUnits('', 4, 0)).toBe(4);
  });

  it('the card stepper: − at 1 removes (0), + stops at 50, a typed number is sent', () => {
    const onUnits = vi.fn();
    const at1 = render(ui.CardStepperView, {
      units: 1,
      name: 'Nova Book',
      busy: false,
      note: null,
      onUnits,
    });
    const [less, more] = buttons(at1);
    expect(less?.props['accessibilityLabel']).toBe('Remove from cart');
    expect((less?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(false);
    press(less);
    expect(onUnits).toHaveBeenLastCalledWith(0);
    press(more);
    expect(onUnits).toHaveBeenLastCalledWith(2);
    const input = all(at1).find((e) => e.type === 'TextInput');
    (input?.props['onSubmitEditing'] as (e: unknown) => void)({ nativeEvent: { text: '12' } });
    expect(onUnits).toHaveBeenLastCalledWith(12);
    const at50 = render(ui.CardStepperView, {
      units: 50,
      name: 'Nova Book',
      busy: false,
      note: 'A cart holds at most 40 products.',
      onUnits,
    });
    expect((buttons(at50)[1]?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(
      true,
    );
  });

  it('the product page stepper still stops at 1', () => {
    const [less] = buttons(render(ui.Stepper, { units: 1, onUnits: vi.fn() }));
    expect((less?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(true);
  });
});

const ps = await import('../src/shop/ProductScreen');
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
const product = (over: object = {}) => ({
  id: '7b000000-0000-4000-8000-000000000001',
  name: 'Nova Book 14',
  brand: 'Nova',
  model: 'NB14',
  photo: null,
  price: { amountInclGst: '64000.00', from: null },
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
  partNo: null,
  warranty: null,
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  ...over,
});

describe('review P1 39: the phone price with its taxable value and GST', () => {
  it('"₹54,237.29 + 18% GST" under the price; no rate, only "incl. GST"', () => {
    const known = textOf(render(ps.PriceBlock, { p: product({ gstPct: 18 }), priced: true }));
    expect(known).toContain('incl. GST');
    expect(known).toContain('₹54,237.29 + 18% GST');
    for (const gstPct of [null, undefined]) {
      const plain = textOf(render(ps.PriceBlock, { p: product({ gstPct }), priced: true }));
      expect(plain).toContain('incl. GST');
      expect(plain).not.toMatch(/% GST/);
    }
  });
});

describe('review P1 25: the phone Bought before row says when and how many', () => {
  it('"Last bought 12-11-2026 · 5 units" under the model, only on Bought before', () => {
    const p = product({ lastBought: { on: '2026-11-12', units: 5 } });
    const row = render(shopUi.ProductRow, { p, onOpen: vi.fn(), showLastBought: true });
    expect(textOf(row)).toContain('Last bought 12-11-2026 · 5 units');
    expect(textOf(render(shopUi.ProductRow, { p, onOpen: vi.fn() }))).not.toContain('Last bought');
    const unknown = render(shopUi.ProductRow, {
      p: product({ lastBought: null }),
      onOpen: vi.fn(),
      showLastBought: true,
    });
    expect(textOf(unknown)).not.toContain('Last bought');
  });
});

describe('review P1 41: a product that is not there', () => {
  it('the standard empty state: headline, line, yellow Go to Shop', async () => {
    const { EmptyState } = await import('../src/ui/EmptyState');
    const onGo = vi.fn();
    const tree = render(EmptyState, { kind: 'productGone', onGo });
    expect(textOf(tree)).toBe('Product not foundIt may have been removed.Go to Shop');
    const src = readFileSync(join(import.meta.dirname, '../src/shop/ProductScreen.tsx'), 'utf8');
    expect(src).toMatch(
      /q\.state === 'not_found' \? \(\s*<EmptyState kind="productGone" onGo=\{\(\) => nav\.open\(\{ name: 'shop' \}\)\} \/>/,
    );
  });
});

describe('review P1 40: the phone product title', () => {
  it('owner 28-11: the whole SAP name is the title, never cut', () => {
    const name = 'Laptop Nova NB14 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
    const tree = render(ps.ProductView, {
      p: product({ name, brand: 'Nova', model: 'NB14', specs: [] }),
      role: 'owner',
      onOpen: vi.fn(),
    });
    const head = all(tree).find(
      (e) => e.props['accessibilityRole'] === 'header' && textOf(e) === name,
    );
    expect(head).toBeDefined();
    expect(head?.props['numberOfLines']).toBeUndefined();
    expect(textOf(tree)).toContain(`Full name${name}`);
  });
});

describe('review P1 42, 43: the phone offer', () => {
  const offer = {
    id: '7b000000-0000-4000-8000-000000000009',
    brand: { slug: 'nova', name: 'Nova' },
    category: 'IT',
    title: 'Festive cashback',
    type: 'card_cashback',
    audience: 'customers',
    headline: 'Pay just ₹100 more on extended warranty to get accidental damage cover',
    validFrom: '2026-11-01',
    validTo: '2026-11-30',
  };
  it('the card headline in three lines and the title in two, cut only at a word', () => {
    const tree = render(shopUi.OfferTile, { o: offer, onOpen: vi.fn() });
    const clamps = all(tree).filter((e) => e.type === shopUi.ClampedName);
    expect(clamps.map((c) => [c.props['children'], c.props['lines']])).toEqual([
      [offer.headline, 3],
      [offer.title, 2],
    ]);
  });
  it('the slab table: a row per bill, the cashback in the cell; Share is a button', async () => {
    const os = await import('../src/shop/OffersScreens');
    const tree = render(os.SlabTableView, {
      t: {
        title: 'Test Bank credit cards',
        banks: 'Banks: Test Bank',
        cap: null,
        columns: ['Nova Laptop'],
        rows: [
          { bill: '₹49,999 or more', cells: ['₹2,000 cashback'] },
          { bill: '₹89,999 or more', cells: ['₹4,000 cashback'] },
        ],
      },
    });
    expect(textOf(tree)).toBe(
      'Test Bank credit cardsBanks: Test BankBill ofCashback · Nova Laptop₹49,999 or more₹2,000 cashback₹89,999 or more₹4,000 cashback',
    );
    const src = readFileSync(join(import.meta.dirname, '../src/shop/OffersScreens.tsx'), 'utf8');
    expect(src).toMatch(
      /accessibilityLabel=\{`Share \$\{offerTitleShown\(o\.title, o\.brand\.name\)\}`\}/,
    );
    expect(src).toMatch(/Share\.share\(\{ title: s\.title, message: s\.text \}\)/);
  });
});

describe('Ruling 435: the phone search box suggests words, stores and trending, never products', () => {
  const read = {
    recent: ['nova laptop 16gb', 'tv 43'],
    trending: ['nova laptop', 'air cooler'],
    brands: [
      { slug: 'orbit', name: 'ORBIT' },
      { slug: 'nova', name: 'NOVA' },
    ],
    phrases: [
      { q: 'nova', n: 6, g: ['laptop', 'aio'] },
      { q: 'nova laptop', n: 5, g: ['laptop'] },
      { q: 'nova laptop i5', n: 3, g: ['laptop'] },
    ],
    groups: [
      { slug: 'laptop', name: 'Laptop (18%)', n: 9 },
      { slug: 'aio', name: 'Aio', n: 3 },
    ],
  };
  const base = () => ({
    history: read,
    onPick: vi.fn(),
    onRemove: vi.fn(),
    onClear: vi.fn(),
    onStore: vi.fn(),
    onList: vi.fn(),
  });
  const labels = (tree: unknown) =>
    all(tree as never)
      .filter(
        (e) => e.props['accessibilityRole'] === 'button' || e.props['accessibilityRole'] === 'link',
      )
      .map((e) => e.props['accessibilityLabel'] as string);

  it('typing: recent, trending, the store, completions with the rest bold; no product or photo', async () => {
    const sh = await import('../src/shop/SearchHistory');
    const p = base();
    const tree = render(sh.SearchHistoryPanel, { ...p, typed: 'nova' });
    // Ruling 438: recent, then Trending, then the brand's store near the top, then completions
    expect(labels(tree)).toEqual([
      'Search nova laptop 16gb',
      'Remove nova laptop 16gb from your searches',
      'Search nova laptop, trending',
      'NOVA Store',
      'Search nova',
      'Search nova laptop i5',
    ]);
    expect(all(tree).some((e) => e.type === shopUi.Photo)).toBe(false);
    expect(textOf(tree)).not.toContain('₹');
    // owner 11-12-2026 (amends Ruling 435): the typed part bold, the rest plain
    const row = byLabel(tree, 'Search nova laptop i5');
    const bold = all(row).filter(
      (e) => e.type === 'Text' && JSON.stringify(e.props['style'] ?? '').includes('700Bold'),
    );
    expect(bold.map(textOf)).toEqual(['nova']);
    // a completion searches; the store opens
    press(byLabel(tree, 'Search nova laptop i5'));
    expect(p.onPick).toHaveBeenCalledWith('nova laptop i5');
    press(byLabel(tree, 'NOVA Store'));
    expect(p.onStore).toHaveBeenCalledWith({ slug: 'nova', name: 'NOVA' });
    // search redesign (owner 11-12-2026): products while typing come only from the suggest read
    // (never recorded as a search), and only when a product can be opened
    const src = readFileSync(join(import.meta.dirname, '../src/shop/SearchHistory.tsx'), 'utf8');
    expect(src).toMatch(
      /useAccountQuery\(onProduct \? suggestProductsPath\(settled\) : null, ProductsResponse\)/,
    );
    expect(src).not.toMatch(/\/catalogue\/products/);
  });

  it('"in <group>" lines under the first completion when no brand is typed', async () => {
    const sh = await import('../src/shop/SearchHistory');
    const p = base();
    const tree = render(sh.SearchHistoryPanel, {
      ...p,
      history: { ...read, brands: [], recent: [], trending: [] },
      typed: 'nova',
    });
    expect(labels(tree).slice(0, 3)).toEqual(['Search nova', 'nova in Laptop', 'nova in AIO']);
    press(byLabel(tree, 'nova in AIO'));
    expect(p.onList).toHaveBeenCalledWith({ q: 'nova', group: 'aio' });
  });

  it('Ruling 438: a typed model code shows only "Search for"; no code is ever suggested', async () => {
    const sh = await import('../src/shop/SearchHistory');
    const p = base();
    const codes = {
      ...read,
      recent: ['14-ht0050tu', 'nova laptop 16gb'],
      trending: ['15-fd1458tu'],
    };
    const typedCode = render(sh.SearchHistoryPanel, { ...p, history: codes, typed: '14-ht' });
    expect(labels(typedCode)).toEqual(['Search for 14-ht']);
    press(byLabel(typedCode, 'Search for 14-ht'));
    expect(p.onPick).toHaveBeenCalledWith('14-ht');
    const empty = render(sh.SearchHistoryPanel, { ...p, history: codes });
    expect(textOf(empty)).not.toMatch(/14-ht0050tu|15-fd1458tu/);
    expect(textOf(empty)).toContain('nova laptop 16gb');
  });

  it('empty: recent, trending, popular stores A to Z and categories', async () => {
    const sh = await import('../src/shop/SearchHistory');
    const p = base();
    const tree = render(sh.SearchHistoryPanel, p);
    const heads = all(tree)
      .filter((e) => e.props['accessibilityRole'] === 'header')
      .map(textOf);
    // search redesign (owner 11-12-2026): popular brands next, as plain text chips
    expect(heads).toEqual([
      'Your recent searches',
      'Popular brands',
      'Trending',
      'Shop by category',
    ]);
    expect(labels(tree)).toContain('NOVA Store');
    expect(labels(tree).indexOf('NOVA Store')).toBeLessThan(labels(tree).indexOf('ORBIT Store'));
    expect(labels(tree).slice(-2)).toEqual(['Laptop', 'AIO']);
    press(byLabel(tree, 'Laptop'));
    expect(p.onList).toHaveBeenCalledWith({ group: 'laptop' });
  });
});
