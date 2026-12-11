import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Product, ProductCard, ProductsResponse, SimilarResponse } from '@mygronext/shared';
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

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const ord = await import('../src/ordering/ui');
const LEAVES = new Set<unknown>([ui.Photo, ui.ClampedName, ui.SpecText, ord.QuickAdd]);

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

/** Ruling 387: the fuller product page on the phone (About this item, specs, rails). */
const id = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAME = 'Laptop Nova 15-AB12 (Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Silver)';
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: id(n),
  name: `Nova Book ${n}`,
  brand: 'Nova',
  model: `NB-${n}`,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const priced = (n: number, a: string, over: Partial<ProductCard> = {}) =>
  card(n, { price: { amountInclGst: a, from: '2026-11-01' }, ...over });
const product = (over: Partial<Product> = {}): Product => ({
  ...priced(1, '64000.00'),
  name: NAME,
  partNo: '',
  warranty: '#',
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  ...over,
});
const like = (
  items: SimilarResponse['data']['items'],
  basis: SimilarResponse['data']['basis'] = 'specs',
): SimilarResponse['data'] => ({ basis, items });
const list = (items: ProductCard[]): ProductsResponse['data'] => ({
  items,
  nextCursor: null,
  total: items.length,
  facets: { brands: [{ slug: 'nova', name: 'Nova', count: 9 }], categories: [], groups: [] },
});
const headers = (tree: unknown) =>
  all(tree)
    .filter(
      (e) =>
        e.props['accessibilityLabel'] &&
        e.type === 'View' &&
        'children' in e.props &&
        e.props['testID'] !== 'price',
    )
    .map((e) => e.props['accessibilityLabel']);

describe('product page on the phone (Ruling 387)', () => {
  it('About this item from the name; no "#" warranty or empty part number', () => {
    const tree = render(ps.ProductView, { p: product(), role: 'owner', onOpen: vi.fn() });
    const text = textOf(tree);
    expect(text).toContain('About this item');
    for (const x of ['Core 3 100U', '8Gb', '512Gb Ssd', '15.6" FHD', 'Silver'])
      expect(text).toContain(x);
    expect(text).toContain('Specifications');
    expect(text).not.toContain('Warranty');
    expect(text).not.toContain('Part number');
    expect(text).not.toContain('#');
    const real = textOf(
      render(ps.ProductView, {
        p: product({ warranty: '1+10 Yrs' }),
        role: 'owner',
        onOpen: vi.fn(),
      }),
    );
    expect(real).toContain('1+10 Yrs');
  });

  it('price role: similar (the API spec match, in its order), brand rail, never the product itself', () => {
    const p = product();
    const tree = render(ps.ProductRailsView, {
      p,
      role: 'owner',
      nav: { open: vi.fn() },
      group: list([priced(1, '64000.00')]),
      like: like([
        { ...priced(4, '65000.00'), why: 'Core 3 · 8 GB · 512 GB · 15.6"' },
        { ...priced(3, '90000.00'), why: null },
        { ...priced(2, '64500.00', { brand: 'Orbit' }), why: 'Core 3 · 8 GB · 256 GB · 15.6"' },
      ]),
      seen: {
        brand: [priced(1, '1.00'), priced(7, '7.00', { name: 'Nova Tab 7' }), priced(3, '3.00')],
        'group-offers': [priced(1, '1.00'), priced(2, '2.00')],
      },
    });
    const text = textOf(tree);
    expect(text).toContain('Similar products');
    expect(text).toContain('More from Nova');
    expect(text).not.toContain('Customer offers in Laptops');
    expect(text).not.toContain('Nova Book 1');
    expect(text.indexOf('Nova Book 4')).toBeLessThan(text.indexOf('Nova Book 3'));
    expect(text.indexOf('Nova Book 3')).toBeLessThan(text.indexOf('Nova Book 2'));
    expect(text).toContain('₹65,000');
    // Ruling 424: the spec line (SpecText, cut only between specs)
    expect(all(tree).map((e) => e.props['line'])).toContain('Core 3 · 8 GB · 256 GB · 15.6"');
    expect(text).not.toContain('Matched by product type');
    expect(headers(tree)).toEqual(['Similar products', 'More from Nova']);
  });

  it('a role without prices: the same rails, no figure', () => {
    const plain = (n: number) => card(n);
    const tree = render(ps.ProductRailsView, {
      p: product({ price: undefined }),
      role: 'viewer',
      nav: { open: vi.fn() },
      group: list([plain(1)]),
      like: like([plain(2), plain(3)].map((c) => ({ ...c, why: null }))),
      seen: { brand: [plain(1), plain(2)], 'group-offers': [plain(5), plain(6)] },
    });
    const text = textOf(tree);
    // review P1 point 38: no "Customer offers in <group>" rail at the foot
    expect(headers(tree)).toEqual(['Similar products']);
    expect(text).not.toMatch(/₹|Buy for/);
    const view = textOf(
      render(ps.ProductView, { p: product({ price: undefined }), role: 'viewer', onOpen: vi.fn() }),
    );
    expect(view).toContain('About this item');
    expect(view).toContain('Prices are not shown on this login');
  });
});

describe('similar products and spec chips on the phone (Ruling 415)', () => {
  it('owner 27-11: the key specs as Top highlights (no chips); none when nothing was read', () => {
    const chips = [
      { label: 'Capacity', value: '187 L' },
      { label: 'Cooling', value: 'Direct cool' },
      { label: 'Door', value: 'Single door' },
      { label: 'Energy', value: '3 star' },
    ];
    const tree = render(ps.ProductView, {
      p: product({ specs: chips }),
      role: 'owner',
      onOpen: vi.fn(),
    });
    expect(all(tree).some((e) => e.props['accessibilityLabel'] === 'Key specs')).toBe(false);
    const box = all(tree).find((e) => e.props['accessibilityLabel'] === 'Top highlights');
    expect(textOf(box)).toBe(
      'Top highlights187 L capacityDirect coolSingle door3 Star energy rating',
    );
    const none = render(ps.ProductView, { p: product(), role: 'owner', onOpen: vi.fn() });
    expect(all(none).some((e) => e.props['accessibilityLabel'] === 'Top highlights')).toBe(false);
  });

  it('a lower-confidence match says so; fewer than 2 cards: no row', () => {
    const low = render(ps.ProductRailsView, {
      p: product(),
      nav: { open: vi.fn() },
      group: list([card(1)]),
      like: like(
        [card(2), card(3)].map((c) => ({ ...c, why: null })),
        'group',
      ),
      seen: {},
    });
    expect(textOf(low)).toContain('Matched by product type, not by specs');
    const none = render(ps.ProductRailsView, {
      p: product(),
      nav: { open: vi.fn() },
      group: list([card(1)]),
      like: like([{ ...card(2), why: 'x' }]),
      seen: {},
    });
    expect(headers(none)).not.toContain('Similar products');
  });
});
