import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { catalogueBannedWords, type Product } from '@mygronext/shared';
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
vi.mock('../src/api/client', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  request: vi.fn(),
  ApiError: class extends Error {},
  PORTAL_ORIGIN: 'https://my.gronext.in',
  apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
}));

const shopUi = await import('../src/shop/ui');
const bt = await import('../src/ordering/BoughtTogether');
const ui = await import('../src/ordering/ui');

// "Frequently bought together" on the phone. Synthetic products and figures only.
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
const role = (tree: unknown, r: string) =>
  all(tree).filter((e) => e.props['accessibilityRole'] === r);

const PID = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const price = (a: string | null) => ({
  price: { amountInclGst: a, from: a === null ? null : '2026-11-01' },
});
const card = (n: number, name: string, over: object = price('900.00')) => ({
  id: PID(n),
  name,
  brand: 'Lumen',
  model: null,
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
  ...over,
});
const product = (over: Partial<Product> = {}): Product => ({
  ...card(1, 'Lumen Book 14', price('52000.00')),
  partNo: null,
  warranty: null,
  category: 'IT',
  group: { slug: 'laptops', name: 'Laptops' },
  photos: [],
  offers: [],
  boughtTogether: [
    card(11, 'Lumen Laptop Bag'),
    card(12, 'Lumen Keyboard Combo', price('1100.00')),
  ],
  ...over,
});
const ALL = new Set([PID(1), PID(11), PID(12)]);
const view = (p: Product, o: object = {}) =>
  render(bt.BoughtTogetherView, {
    p,
    buy: true,
    ticked: ALL,
    onToggle: vi.fn(),
    onAdd: vi.fn(),
    onOpen: vi.fn(),
    ...o,
  });

describe('Frequently bought together (phone)', () => {
  it('price role: every product ticked, the total and Add all 3', () => {
    const tree = view(product());
    const text = textOf(tree);
    expect(text).toContain('Frequently bought together');
    expect(text).toContain('This item: Lumen Book 14');
    expect(text).toContain('Total price: ₹54,000 incl. GST');
    const boxes = role(tree, 'checkbox');
    expect(boxes.map((b) => b.props['accessibilityLabel'])).toEqual([
      'Lumen Book 14',
      'Lumen Laptop Bag',
      'Lumen Keyboard Combo',
    ]);
    expect(
      boxes.every((b) => (b.props['accessibilityState'] as { checked: boolean }).checked),
    ).toBe(true);
    const btn = all(tree).find((e) => e.type === ui.Btn || textOf(e) === 'Add all 3 to cart');
    expect(btn).toBeDefined();
    expect(text).not.toMatch(catalogueBannedWords(true));
  });

  it('ticks change the words and the total; a tick and a name press call back', () => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    const tree = view(product(), { ticked: new Set([PID(1), PID(12)]), onToggle, onOpen });
    const text = textOf(tree);
    expect(text).toContain('Add selected to cart');
    expect(text).toContain('Total price: ₹53,100');
    (role(tree, 'checkbox')[1]!.props['onPress'] as () => void)();
    expect(onToggle).toHaveBeenCalledWith(PID(11));
    (role(tree, 'link')[0]!.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(PID(11));
    expect(textOf(view(product(), { ticked: new Set() }))).toContain('Add to cart');
  });

  it('Accounts and Viewer: products and names only, no tick, figure or button', () => {
    const plain = (c: ReturnType<typeof card>) => {
      const { price: _p, ...rest } = c as ReturnType<typeof card> & { price?: unknown };
      void _p;
      return rest;
    };
    const { price: _p, ...p } = product({
      boughtTogether: [
        plain(card(11, 'Lumen Laptop Bag')),
        plain(card(12, 'Lumen Keyboard Combo')),
      ],
    });
    void _p;
    const tree = view(p as Product, { buy: false, ticked: new Set() });
    expect(textOf(tree)).toContain('Lumen Laptop Bag');
    expect(role(tree, 'checkbox')).toEqual([]);
    expect(role(tree, 'button')).toEqual([]);
    expect(textOf(tree)).not.toMatch(/₹|Total/);
  });

  it('hidden with fewer than 2 suggestions, or none from an older API', () => {
    expect(view(product({ boughtTogether: [card(11, 'Bag')] }))).toBeNull();
    const { boughtTogether: _b, ...old } = product();
    void _b;
    expect(view(old as Product)).toBeNull();
  });

  it('a product on price request has no tick and is never added', () => {
    const p = product(price(null));
    const entries = bt.boughtTogetherEntries(p, true);
    expect(entries.map((e) => e.amount)).toEqual([null, '900.00', '1100.00']);
    const tree = view(p, { ticked: new Set([PID(11), PID(12)]) });
    expect(role(tree, 'checkbox')).toHaveLength(2);
    expect(textOf(tree)).toContain('Add both to cart');
  });

  it('addEach adds one unit of each in order and stops at the first problem', async () => {
    const add = vi.fn(async () => null);
    expect(await bt.addEach([PID(1), PID(11)], add)).toEqual({ added: 2, problem: null });
    expect(add.mock.calls).toEqual([
      [PID(1), 1],
      [PID(11), 1],
    ]);
    const failing = vi.fn(async (id: string) => (id === PID(11) ? 'Your cart is full' : null));
    expect(await bt.addEach([PID(1), PID(11), PID(12)], failing)).toEqual({
      added: 1,
      problem: 'Your cart is full',
    });
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
