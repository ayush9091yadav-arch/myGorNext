import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Cart, CartLine, ProductCard } from '@mygronext/shared';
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
const as = await import('../src/ordering/AddedSheet');
const store = await import('../src/ordering/added-store');
const sp = await import('../src/shop/SchemeProgress');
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

const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

// Owner 27-11-2026: the app cart as Amazon's Shopping Cart, the "Added to cart" sheet (or toast)
// and the scheme slot. Synthetic data only.
const id = (n: number) => `0b8f2a9e-3c1d-4e5f-8a7b-${String(n).padStart(12, '0')}`;
const line = (n: number, over: Partial<CartLine> = {}): CartLine => ({
  id: id(500 + n),
  product: {
    id: id(n),
    name: `Nova Book ${n}`,
    brand: 'Nova',
    model: `NB-${n}`,
    category: 'IT',
    photo: null,
  },
  units: 1,
  unitPriceInclGst: '53245.00',
  lineTotalInclGst: '53245.00',
  priceWas: null,
  bundle: null,
  problem: null,
  ...over,
});
const cart = (over: Partial<Cart> = {}): Cart => ({
  lines: [line(1), line(2)],
  units: 2,
  totalInclGst: '106490.00',
  ready: true,
  saved: [],
  ...over,
});
const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: id(n),
  name: `Orbit Mouse ${n}`,
  brand: 'Orbit',
  model: null,
  photo: null,
  price: { amountInclGst: '799.00', from: null },
  isNew: false,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  specLine: null,
  ...over,
});
const base = {
  busy: false,
  error: '',
  onUnits: vi.fn(),
  onRemove: vi.fn(),
  onReview: vi.fn(),
  onOrders: vi.fn(),
  onSave: vi.fn(),
};

describe("app cart as Amazon's Shopping Cart (owner 27-11)", () => {
  it('Shopping Cart, the subtotal on one line with incl. GST under it, and under the lines', () => {
    const t = render(cs.CartView, { ...base, cart: cart() });
    const said = textOf(t);
    expect(said).toContain('Shopping Cart');
    expect(said).toContain('Subtotal (2 items): ₹1,06,49000incl. GST');
    expect(said).toContain('Subtotal (2 items): ₹1,06,490');
    // cart redesign (owner 11-12-2026): the model under the name, as Home's tile
    expect(said).toContain('NB-1');
    expect(said).not.toMatch(/MRP|% off|in stock|credit limit|NLC/i);
  });

  // Ruling 551 (owner 09-12): See more like this and Share left the cart line
  it('a line: Delete and Save for later only (no See more like this, no Share); a bin at 1 deletes', () => {
    const onRemove = vi.fn();
    const t = render(cs.CartView, {
      ...base,
      onRemove,
      // the old props, if a caller still passed them, show nothing
      ...({ onSeeMore: vi.fn(), onShare: vi.fn() } as object),
      cart: cart({ lines: [line(1)] }),
    });
    const labels = buttons(t).map((b) => b.props['accessibilityLabel']);
    expect(labels).toEqual(
      expect.arrayContaining([
        'Remove Nova Book 1 from cart',
        'Delete Nova Book 1',
        'Save Nova Book 1 for later',
      ]),
    );
    expect(labels.filter((l) => /^(See more like|Share) /.test(String(l)))).toEqual([]);
    expect(textOf(t)).not.toMatch(/See more like this|Share/);
    press(buttons(t).find((b) => b.props['accessibilityLabel'] === 'Remove Nova Book 1 from cart'));
    expect(onRemove).toHaveBeenCalledWith(line(1).id);
    // two units: the − is a − again
    const two = render(cs.CartView, { ...base, cart: cart({ lines: [line(1, { units: 2 })] }) });
    expect(buttons(two).map((b) => b.props['accessibilityLabel'])).toContain('One unit less');
  });

  // Ruling 547 (amended 09-12): the Undo is a light row in the removed line's place
  it('a removal shows "<name> was removed from your cart." and Undo where the line was', () => {
    const onUndo = vi.fn();
    const removed = { lineId: id(509), productId: id(9), units: 2, name: 'Nova Book 9', at: 1 };
    const t = render(cs.CartView, { ...base, cart: cart(), removed, onUndo });
    const said = textOf(t);
    expect(said).toContain('Nova Book 9 was removed from your cart.');
    // between the first and the second line
    expect(said.indexOf('Nova Book 1')).toBeLessThan(said.indexOf('Nova Book 9 was removed'));
    expect(said.indexOf('Nova Book 9 was removed')).toBeLessThan(said.indexOf('Nova Book 2'));
    press(
      buttons(t).find(
        (b) => b.props['accessibilityLabel'] === 'Undo, put Nova Book 9 back in the cart',
      ),
    );
    expect(onUndo).toHaveBeenCalled();
    // the last line removed: the row stays over the empty cart
    const empty = render(cs.CartView, {
      ...base,
      cart: cart({ lines: [], units: 0, totalInclGst: '0.00' }),
      removed: { ...removed, at: 0 },
      onUndo,
    });
    expect(textOf(empty)).toContain('Nova Book 9 was removed from your cart.');
    expect(textOf(empty)).toContain('Your myGroNext Cart is empty');
  });

  // Ruling 551: a full-width list of rows like the cart lines (no grid), Move to cart a white pill
  it('Saved for later (N items) as a list of rows with Move to cart', () => {
    const t = render(cs.CartView, { ...base, cart: cart({ saved: [line(3), line(4)] }) });
    expect(textOf(t)).toContain('Saved for later (2 items)');
    expect(textOf(t)).not.toMatch(/See more like this|Share/);
    const cards = all(t).filter((e) =>
      ['Nova Book 3', 'Nova Book 4'].includes(String(e.props['accessibilityLabel'])),
    );
    expect(cards).toHaveLength(2);
    // no grid cell: a row like a cart line, 96 photo, no percent width
    const flat = (s: unknown): Record<string, unknown> =>
      Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : ((s as Record<string, unknown>) ?? {});
    for (const card of cards) {
      expect(flat(card.props['style'])['flexDirection']).toBe('row');
      expect(String(flat(card.props['style'])['width'] ?? '')).not.toContain('%');
    }
    const head = all(t).find(
      (e) => e.props['accessibilityRole'] === 'header' && /^Saved/.test(textOf(e)),
    );
    expect(head?.props['accessibilityLabel']).toBe('Saved for later, 2 items');
    expect(
      buttons(t).some((b) => b.props['accessibilityLabel'] === 'Move Nova Book 3 to cart'),
    ).toBe(true);
  });

  it('the screen adds the carousels under the cart, empty or not', () => {
    const s = src('ordering/CartScreen.tsx');
    expect(s).toContain('<CartExtras key="extras"');
    const x = src('ordering/CartExtras.tsx');
    for (const title of [
      'Customers who bought these also bought',
      'Products related to items in your cart',
      'Buy it again',
      'Your recently viewed items',
      'New launches',
    ])
      expect(x).toContain(title);
  });
});

describe('app: Added to cart (owner 27-11)', () => {
  const groups = [
    { key: 'mouse', title: 'Mouse', count: 3, items: [card(11), card(12)], group: 'mouse' },
    {
      key: 'bag',
      title: 'Laptop Bag',
      count: 1,
      items: [card(13, { name: 'Nova Sleeve' })],
      group: 'bag',
    },
  ];
  const props = (over: object = {}) => ({
    line: line(1),
    cart: cart({ lines: [line(1)], units: 5, totalInclGst: '50157.02' }),
    title: 'Recommended products with this laptop',
    groups,
    added: new Set<string>(),
    busy: null,
    error: null,
    onClose: vi.fn(),
    onCart: vi.fn(),
    onReview: vi.fn(),
    onAdd: vi.fn(),
    onProduct: vi.fn(),
    onSeeMore: vi.fn(),
    ...over,
  });

  it('✓ Added to cart, the cart subtotal, Cart and Proceed, groups with + Add and See more', () => {
    const p = props();
    const t = render(as.AddedSheetView, p);
    const said = textOf(t);
    expect(said).toContain('Added to cart');
    expect(said).toContain('Cart subtotal (5 items): ₹50,15702 incl. GST');
    expect(said).toContain('Recommended products with this laptop');
    // Ruling 480: a plain subheading, no count
    expect(said).toContain('with this laptopMouseOrbit');
    expect(said).toContain('See moreLaptop BagNova');
    expect(said).not.toContain('(3)');
    expect(said).not.toMatch(/MRP|% off|protect|in stock/i);
    press(buttons(t).find((b) => textOf(b) === 'Cart'));
    expect(p.onCart).toHaveBeenCalled();
    press(buttons(t).find((b) => textOf(b) === 'Proceed to order'));
    expect(p.onReview).toHaveBeenCalled();
    press(buttons(t).find((b) => b.props['accessibilityLabel'] === 'Add Orbit Mouse 11 to cart'));
    expect(p.onAdd).toHaveBeenCalledWith(card(11));
    press(all(t).find((e) => e.props['accessibilityRole'] === 'link' && textOf(e) === 'See more'));
    expect(p.onSeeMore).toHaveBeenCalledWith(groups[0]);
    press(buttons(t).find((b) => b.props['accessibilityLabel'] === 'Close'));
    expect(p.onClose).toHaveBeenCalled();
  });

  it('an added suggestion says Added; no price, no + Add', () => {
    const t = render(as.AddedSheetView, props({ added: new Set([id(11)]) }));
    expect(buttons(t).some((b) => b.props['accessibilityLabel'] === 'Orbit Mouse 11 added')).toBe(
      true,
    );
    const noPrice = render(
      as.AddedSheetView,
      props({ groups: [{ ...groups[0]!, items: [card(14, { price: undefined })] }] }),
    );
    expect(
      buttons(noPrice).some((b) => String(b.props['accessibilityLabel']).startsWith('Add Orbit')),
    ).toBe(false);
  });

  it('the toast says Added to cart and takes no touch', () => {
    const t = render(as.AddedToast, {});
    expect(textOf(t)).toBe('Added to cart');
    expect((t as El).props['pointerEvents']).toBe('none');
  });

  it('the store: an add shows it, a close hides it; the add wires it only once the server has it', () => {
    store.showAdded(id(1));
    expect(store.peekAdded()?.productId).toBe(id(1));
    store.closeAdded();
    expect(store.peekAdded()).toBeNull();
    expect(src('ordering/context.tsx')).toMatch(/if \(r\.cart !== null\) showAdded\(productId\);/);
    expect(src('Home.tsx')).toContain('<AddedSheet');
    // Ruling 553 (review B1): the shared sheet (its own rise and exit, Reduce Motion a fade, the
    // Modal never slides), kept on screen by a presence so every close plays the exit
    expect(src('ordering/AddedSheet.tsx')).toContain('<SheetModal onRequestClose={closeAdded}');
    expect(src('ordering/AddedSheet.tsx')).toContain('<SheetPresence show={added !== null}>');
    expect(src('ui/Sheet.tsx')).toContain('animationType="none"');
    // Ruling 497: wide, a full-height panel from the right
    expect(src('ordering/AddedSheet.tsx')).toContain("edge={wide ? 'right' : 'bottom'}");
  });
});

describe('app SchemeProgress (owner 27-11: the slot for GroNext schemes)', () => {
  it('nothing without real data; else the title, the bar and the sub-line', () => {
    expect(render(sp.SchemeProgress, { scheme: null })).toBeNull();
    const t = render(sp.SchemeProgress, {
      scheme: { title: 'Buy 4 more for 1 free', progress: 0.25, sub: '1 of 5' },
    });
    expect(textOf(t)).toBe('Buy 4 more for 1 free1 of 5');
    const bar = all(t).find((e) => e.props['accessibilityRole'] === 'progressbar');
    expect(bar?.props['accessibilityValue']).toEqual({ min: 0, max: 100, now: 25 });
  });
});
