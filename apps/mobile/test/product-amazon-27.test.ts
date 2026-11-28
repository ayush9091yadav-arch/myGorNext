import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DEV_DESK_LINES, resolveTeam, type Product, type ProductCard } from '@mygronext/shared';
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
const parts = await import('../src/shop/ProductParts');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([ui.Photo, ui.ClampedName, ui.SpecText]);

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

/** Owner 27-11-2026: the app's product page as amazon.in's (the same parts as the web). */
const id = (n: number) => `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAME = 'Laptop Nova NX1504FA-A1 (Ryzen 5 40/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)';
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: id(n),
  name: `Nova Book ${n}`,
  brand: 'Nova',
  model: `NX1504FA-${n}`,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});
const product = (over: Partial<Product> = {}): Product => ({
  ...card(1, { price: { amountInclGst: '72265.00', from: '2026-11-20' } }),
  name: NAME,
  model: 'NX1504FA-A1',
  partNo: null,
  warranty: null,
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  specs: [
    { label: 'Processor', value: 'Ryzen 5' },
    { label: 'RAM', value: '8 GB' },
    { label: 'Storage', value: '512 GB' },
    { label: 'Screen', value: '15.6"' },
  ],
  ...over,
});

describe('app product page as Amazon (owner 27-11)', () => {
  it('phone order: title, price, family, highlights, About, then the specifications', () => {
    const fam = createElement(parts.FamilyView, {
      dims: [
        {
          key: 'ram',
          label: 'Memory',
          current: '8 GB',
          values: [
            { value: '8 GB', id: id(1), current: true, exact: true, price: '72265.00' },
            { value: '16 GB', id: id(2), current: false, exact: true, price: '81815.00' },
          ],
        },
      ],
      onOpen: vi.fn(),
    });
    const text = textOf(
      render(ps.ProductView, {
        p: product(),
        role: 'owner',
        onOpen: vi.fn(),
        family: fam,
        together: createElement('Text', null, 'TOGETHER'),
      }),
    );
    const at = (s: string) => {
      const i = text.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      NAME, // owner 28-11: the whole SAP name is the title
      '72,265',
      'Memory: 8 GB',
      'Top highlights',
      'About this item',
      'Report',
      'TOGETHER',
      'Specifications',
    ];
    // Report shows only with a handler: this render passes none
    order.splice(order.indexOf('Report'), 1);
    for (let i = 1; i < order.length; i++)
      expect(at(order[i - 1]!), order[i]).toBeLessThan(at(order[i]!));
    expect(text).toContain('Windows 11 + Office 2024');
    expect(text).not.toMatch(/MRP|% off|in stock|Buy now/i);
  });

  it('family rows: "Memory: 8 GB" over its buttons; this one selected (not a link), the others open their product', () => {
    const onOpen = vi.fn();
    const dims = [
      {
        key: 'ram' as const,
        label: 'Memory',
        current: '8 GB',
        values: [
          { value: '8 GB', id: id(1), current: true, exact: true, price: '72265.00' },
          { value: '16 GB', id: id(2), current: false, exact: false, price: null },
        ],
      },
    ];
    const tree = render(parts.FamilyView, { dims, onOpen });
    expect(textOf(tree)).toContain('Memory: 8 GB');
    const btns = all(tree).filter((e) => e.type === 'Pressable');
    expect(btns).toHaveLength(2);
    expect(btns[0]!.props['disabled']).toBe(true);
    expect(btns[0]!.props['accessibilityState']).toEqual({ selected: true });
    expect(btns[1]!.props['accessibilityRole']).toBe('link');
    // one row: the button says the value and its price (a price role)
    expect(textOf(btns[0])).toBe('8 GB₹72,265');
    expect(textOf(btns[1])).toBe('16 GB');
    expect(String(btns[1]!.props['accessibilityLabel'])).toContain('also changes another option');
    (btns[1]!.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(id(2));
    expect(render(parts.FamilyView, { dims: [], onOpen })).toBeNull();
  });

  it('About this item folds after 5 points with See more / See less', () => {
    const points = ['a', 'b', 'c', 'd', 'e', 'f'];
    const closed = textOf(render(parts.AboutView, { points, open: false }));
    expect(closed).toContain('See more');
    expect(closed).not.toContain('f');
    const open = textOf(render(parts.AboutView, { points, open: true }));
    expect(open).toContain('fSee less');
    expect(textOf(render(parts.AboutView, { points: ['a', 'b'], open: false }))).not.toContain(
      'See more',
    );
  });

  it('the desk line calls the category desk', () => {
    const card0 = resolveTeam(null, DEV_DESK_LINES).byCategory.IT;
    const tree = render(parts.DeskLineView, { card: card0, category: 'IT' });
    expect(textOf(tree)).toContain('Call GroNext IT desk');
    expect(render(parts.DeskLineView, { card: undefined, category: 'IT' })).toBeNull();
  });

  it('recently viewed: never the product itself; fewer than 2: no row', () => {
    const nav = { open: vi.fn() };
    const p = product();
    const tree = render(ps.RecentlyViewedView, { p, items: [card(1), card(5), card(6)], nav });
    expect(textOf(tree)).toContain('Your recently viewed items');
    expect(render(ps.RecentlyViewedView, { p, items: [card(1), card(5)], nav })).toBeNull();
  });
});
