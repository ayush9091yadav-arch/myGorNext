import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { OrderSummary } from '@mygronext/shared';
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
// The PDF control is tested in pdf.test.ts; here it is a plain host element.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const api = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status: number,
      readonly requestId?: string,
      message?: string,
      readonly details?: Record<string, unknown>,
    ) {
      super(message ?? code);
    }
  }
  return {
    ...api,
    ApiError,
    PORTAL_ORIGIN: 'https://my.gronext.in',
    apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
  };
});

const ex = await import('../src/ordering/OrdersExtras');
const os = await import('../src/ordering/OrdersScreen');
const shopUi = await import('../src/shop/ui');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([
  shopUi.Photo,
  shopUi.ClampedName,
  shopUi.SpecText,
  shopUi.ProductRail,
  ex.OrderControls,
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

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const card = (n: number) => ({
  id: id(n),
  name: `P${n}`,
  brand: 'HP',
  model: null,
  photo: { id: id(900 + n) },
  isNew: false,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
});
const order = (over: Partial<OrderSummary> = {}): OrderSummary => ({
  id: id(1),
  ref: 'MG-0A1B2C3D',
  state: 'received',
  stateAt: '2026-11-19T05:00:00.000Z',
  createdAt: '2026-11-19T05:00:00.000Z',
  units: 5,
  lineCount: 3,
  totalInclGst: '519565.00',
  placedBy: 'Asha',
  fulfilment: 'delivery',
  photos: [],
  ...over,
});

describe("owner 27-11: the app's Orders as Amazon's Your Orders", () => {
  it('Previous 1 2 3 Next; nothing for one page', () => {
    expect(all(render(ex.OrderPager, { page: 1, pages: 1, onPage: vi.fn() }))).toHaveLength(0);
    const onPage = vi.fn();
    const tree = render(ex.OrderPager, { page: 2, pages: 3, onPage });
    expect(textOf(tree)).toBe('Previous123Next');
    const next = all(tree).find((e) => e.props['accessibilityLabel'] === 'Next');
    (next?.props['onPress'] as () => void)();
    expect(onPage).toHaveBeenCalledWith(3);
  });

  it('the rails under the list: Buy it again, Related, Recommended, New launches; none when empty', () => {
    const onProduct = vi.fn();
    const tree = render(ex.OrderRailsView, {
      again: [card(1)],
      related: [card(2)],
      recommended: [],
      fresh: [card(3)],
      onProduct,
    });
    const said = textOf(tree);
    expect(said).toContain('Buy again'); // L2: one name
    expect(said).toContain('Related to items you viewed');
    expect(said).not.toContain('Recommended for you');
    expect(said).toContain('New launches');
    expect(all(tree).filter((e) => e.type === shopUi.ProductRail)).toHaveLength(3);
  });

  it('the list takes the tabs, search and period, and says what an empty filter means', () => {
    const marker = createElement('Controls');
    const tree = render(os.OrdersView, {
      items: [],
      onOpen: vi.fn(),
      controls: marker,
      emptyText: 'No orders match your search in this period.',
    });
    expect(all(tree).some((e) => e.type === 'Controls')).toBe(true);
    expect(textOf(tree)).toContain('No orders match your search in this period.');
    const hidden = render(os.OrdersView, { items: [order()], onOpen: vi.fn(), hideList: true });
    expect(textOf(hidden)).not.toContain('MG-0A1B2C3D');
    const screen = src('ordering/OrdersScreen.tsx');
    expect(screen).toMatch(/filterOrders\(items, \{ tab, q: search, period \}\)/);
    expect(screen).toMatch(/<OrderRails orders=\{items\}/);
    const extras = src('ordering/OrdersExtras.tsx');
    expect(extras).toMatch(/accessibilityLabel="Search all orders"/);
    expect(extras).toMatch(/accessibilityRole="tab"/);
  });
});
