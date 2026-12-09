import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Cart, CartLine } from '@mygronext/shared';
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

const cs = await import('../src/ordering/CartScreen');
const shopUi = await import('../src/shop/ui');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([shopUi.Photo, shopUi.ClampedName, shopUi.SpecText]);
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
const buttons = (tree: unknown) =>
  all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();
const sm = await import('../src/shop/model');
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');

// Owner 25-11: in the cart, a line's photo and name open the product (Amazon). The stepper,
// Remove, Save for later, Move to cart, Delete and the price keep their own taps. Synthetic data.
const PID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const line = (over: Partial<CartLine> = {}): CartLine => ({
  id: '1b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
  product: {
    id: PID,
    name: 'Nova Book 14',
    brand: 'Nova',
    model: null,
    category: 'IT',
    photo: null,
  },
  units: 2,
  unitPriceInclGst: '54990.00',
  lineTotalInclGst: '109980.00',
  priceWas: null,
  bundle: null,
  problem: null,
  ...over,
});
const SAVED_PID = '5b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const savedLine = (over: Partial<CartLine> = {}) =>
  line({
    id: '4b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
    product: { ...line().product, id: SAVED_PID, name: 'Nova Mouse M2' },
    ...over,
  });
const gone = { problem: 'not_listed' as const, unitPriceInclGst: null, lineTotalInclGst: null };
const props = (cart: Partial<Cart>, onProduct?: (id: string) => void) => ({
  cart: { lines: [], units: 2, totalInclGst: '109980.00', ready: true, saved: [], ...cart },
  busy: false,
  error: '',
  onUnits: vi.fn(),
  onRemove: vi.fn(),
  onReview: vi.fn(),
  onOrders: vi.fn(),
  onSave: vi.fn(),
  onMove: vi.fn(),
  onDeleteSaved: vi.fn(),
  onProduct,
});
const links = (tree: unknown) => all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
// a style may be a function of the press (Ruling 553): read it at rest
const flat = (s: unknown): Record<string, unknown> =>
  typeof s === 'function'
    ? flat((s as (x: { pressed: boolean }) => unknown)({ pressed: false }))
    : Array.isArray(s)
      ? Object.assign({}, ...s.map(flat))
      : (s as Record<string, unknown>) || {};

describe('Cart: the photo and the name open the product (owner 25-11)', () => {
  it('a cart line: photo and name are links "Open <name>" to the product', () => {
    const onProduct = vi.fn();
    const tree = render(cs.CartView, props({ lines: [line()] }, onProduct));
    const open = links(tree).filter((l) => l.props['accessibilityLabel'] === 'Open Nova Book 14');
    expect(open).toHaveLength(2);
    for (const l of open) press(l);
    expect(onProduct).toHaveBeenCalledTimes(2);
    expect(onProduct).toHaveBeenCalledWith(PID);
    // the photo's own label is not read twice inside the link
    expect(textOf(open[1])).toContain('Nova Book 14');
  });

  it('the stepper, Delete, Save for later and the price are outside the links', () => {
    const tree = render(cs.CartView, props({ lines: [line()] }, vi.fn()));
    for (const l of links(tree).filter((x) =>
      String(x.props['accessibilityLabel']).startsWith('Open'),
    )) {
      const inner = all(l.props.children);
      expect(inner.some((e) => e.props['accessibilityRole'] === 'button')).toBe(false);
      expect(textOf(l)).not.toContain('₹');
      expect(textOf(l)).not.toContain('Remove');
    }
    const labels = buttons(tree).map((b) => b.props['accessibilityLabel']);
    expect(labels).toEqual(
      expect.arrayContaining(['Delete Nova Book 14', 'Save Nova Book 14 for later']),
    );
  });

  it('each link is a 44 pt target', () => {
    const tree = render(cs.CartView, props({ lines: [line()], saved: [savedLine()] }, vi.fn()));
    const open = links(tree).filter((l) =>
      String(l.props['accessibilityLabel']).startsWith('Open '),
    );
    expect(open).toHaveLength(4);
    for (const l of open) {
      const st = flat(l.props['style']);
      expect(
        Math.max(Number(st['minHeight'] ?? 0), Number(st['height'] ?? 0)),
      ).toBeGreaterThanOrEqual(44);
    }
  });

  it('a saved line opens its product too; Move to cart and Delete stay buttons', () => {
    const onProduct = vi.fn();
    const p = props({ lines: [line()], saved: [savedLine()] }, onProduct);
    const tree = render(cs.CartView, p);
    const open = links(tree).filter((l) => l.props['accessibilityLabel'] === 'Open Nova Mouse M2');
    expect(open).toHaveLength(2);
    press(open[0]);
    expect(onProduct).toHaveBeenCalledWith(SAVED_PID);
    press(
      buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Move Nova Mouse M2 to cart'),
    );
    press(buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Delete Nova Mouse M2'));
    expect(p.onMove).toHaveBeenCalled();
    expect(p.onDeleteSaved).toHaveBeenCalled();
    expect(onProduct).toHaveBeenCalledTimes(1);
  });

  it('a product no longer offered is not a link (cart or saved) and shows no error', () => {
    const onProduct = vi.fn();
    const tree = render(
      cs.CartView,
      props({ lines: [line(gone)], saved: [savedLine(gone)], ready: false }, onProduct),
    );
    expect(
      links(tree).filter((l) => String(l.props['accessibilityLabel']).startsWith('Open ')),
    ).toHaveLength(0);
    expect(all(tree).some((e) => e.props['accessibilityRole'] === 'alert')).toBe(false);
  });

  it('without a product route (a role without Shop) nothing is a link', () => {
    const tree = render(cs.CartView, props({ lines: [line()], saved: [savedLine()] }));
    expect(
      links(tree).filter((l) => String(l.props['accessibilityLabel']).startsWith('Open ')),
    ).toHaveLength(0);
  });

  it('Home opens the Shop product page from the cart, and Back returns to the cart', () => {
    expect(sm.backLabel({ name: 'shop' }, 'home', 'Cart')).toBe('Cart');
    expect(sm.backLabel({ name: 'shop' }, 'home')).toBe('Home');
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home).toMatch(/<CartScreen[\s\S]*?onProduct=/);
    expect(home).toMatch(/setFrom\('cart'\)/);
    expect(home).toMatch(/outsideLabel=\{from === 'cart' \? 'Cart' : undefined\}/);
    expect(home).toMatch(/setTab\(from === 'cart' \? 'cart' : 'home'\)/);
    const stack = readFileSync(
      join(import.meta.dirname, '../src/ordering/OrderingStack.tsx'),
      'utf8',
    );
    expect(stack).toMatch(/onProduct=\{onProduct\}/);
  });
});
