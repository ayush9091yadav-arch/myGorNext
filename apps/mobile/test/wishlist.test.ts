import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  SCREEN_CAPTURE_SCREENS,
  type Cart,
  type CartLine,
  type WishItem,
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

const client = await import('../src/api/client');
const wl = await import('../src/wishlist/WishlistScreen');
const cs = await import('../src/ordering/CartScreen');
const shopUi = await import('../src/shop/ui');
const { queryCache } = await import('../src/offline/cache');
const { protectedScreenFor } = await import('../src/security/screens');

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

// Ruling 400 on the phone. Synthetic products and figures only.
const PID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const ROW = '2b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const item = (over: Partial<WishItem> = {}): WishItem => ({
  id: ROW,
  product: {
    specLine: null,
    id: PID,
    name: 'Nova Book 14',
    brand: 'Nova',
    model: null,
    category: 'IT',
    photo: null,
  },
  listed: true,
  badges: [],
  price: { amountInclGst: '54990.00', from: null },
  addedAt: '2026-11-23T05:00:00.000Z',
  ...over,
});
const gone = item({
  id: '3b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
  listed: false,
  price: undefined,
  product: {
    specLine: null,
    id: null,
    name: 'Nova Mouse',
    brand: 'Nova',
    model: null,
    category: 'OTHER',
    photo: null,
  },
});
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
const view = (over: Record<string, unknown> = {}) =>
  render(wl.WishlistView, {
    list: { items: [item(), gone] },
    error: '',
    busyId: null,
    addedId: null,
    mayAdd: true,
    onOpen: vi.fn(),
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  });
const disabled = (e: El | undefined) =>
  (e?.props['accessibilityState'] as { disabled?: boolean } | undefined)?.disabled === true;

describe('Wish List screen (Ruling 400)', () => {
  it('rows: name, price, Add to cart and Remove; an unlisted one is Currently unavailable', () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    const tree = view({ onAdd, onRemove });
    const said = textOf(tree);
    expect(said).toContain('Your Wish List');
    expect(said).toContain('2 products');
    expect(said).toContain('₹54,990');
    expect(said).toContain('Currently unavailable');
    const adds = buttons(tree).filter((b) =>
      /to cart$/.test(String(b.props['accessibilityLabel'])),
    );
    expect(adds.map(disabled)).toEqual([false, true]);
    press(adds[0]);
    expect(onAdd).toHaveBeenCalledWith(item());
    press(buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Remove Nova Mouse'));
    expect(onRemove).toHaveBeenCalledWith(gone);
  });

  it('Ruling 424: a row shows the key-spec line when one was read', () => {
    const spec = item({ product: { ...item().product, specLine: 'Core i5 · 16 GB' } });
    const tree = view({ list: { items: [spec, gone] } });
    const lines = all(tree).filter((e) => e.type === shopUi.SpecText);
    expect(lines.map((e) => e.props['line'])).toEqual(['Core i5 · 16 GB']);
  });

  it('a role that cannot order: no Add to cart; without a price key no figure shows', () => {
    const tree = view({ mayAdd: false, list: { items: [item({ price: undefined })] } });
    expect(buttons(tree).some((b) => /to cart$/.test(String(b.props['accessibilityLabel'])))).toBe(
      false,
    );
    expect(textOf(tree)).not.toContain('₹');
  });

  it('empty: says how to fill it', () => {
    expect(textOf(view({ list: { items: [] } }))).toContain(
      'Tap the heart on a product to keep it here for later.',
    );
  });

  it('the product page button says what it does and fills when on the list', () => {
    const off = render(wl.WishButtonView, { on: false, busy: false, error: '', onPress: vi.fn() });
    expect(textOf(off)).toBe('Add to Wish List');
    const on = render(wl.WishButtonView, { on: true, busy: false, error: '', onPress: vi.fn() });
    expect(textOf(on)).toBe('On your Wish List');
    expect(buttons(on)[0]?.props['accessibilityLabel']).toBe('Remove from your Wish List');
  });

  it('offline a change says so and sends nothing (only cart changes wait)', async () => {
    queryCache.setOffline(true);
    try {
      await expect(wl.wishlistApi.add(PID)).rejects.toMatchObject({ code: 'network' });
      expect(client.apiPost).not.toHaveBeenCalled();
      expect(wl.wishErrorText(new client.ApiError('network', 0))).toBe(wl.OFFLINE_TEXT);
    } finally {
      queryCache.setOffline(false);
    }
  });

  it('an answer is kept as the copy (read offline later)', async () => {
    const answer = { data: { items: [item()] }, asOf: '2026-11-23T05:00:00.000Z' };
    vi.mocked(client.apiPost).mockResolvedValueOnce(answer);
    await wl.wishlistApi.add(PID);
    expect(client.apiPost).toHaveBeenCalledWith('/wishlist', { productId: PID }, expect.anything());
    expect(queryCache.peek('/wishlist')?.data).toEqual(answer);
  });

  it('the Wish List page is screenshot-protected under its own name', () => {
    expect(SCREEN_CAPTURE_SCREENS).toContain('wishlist');
    expect(protectedScreenFor('wishlist', null, undefined)).toBe('wishlist');
  });
});

describe('Saved for later (Ruling 400)', () => {
  const props = (cart: Cart) => ({
    cart,
    busy: false,
    error: '',
    onUnits: vi.fn(),
    onRemove: vi.fn(),
    onReview: vi.fn(),
    onOrders: vi.fn(),
    onSave: vi.fn(),
    onMove: vi.fn(),
    onDeleteSaved: vi.fn(),
  });

  it('each cart line has Save for later; saved lines show units, Move to cart and Delete', () => {
    const saved = line({ id: '4b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', units: 3 });
    const p = props({
      lines: [line()],
      units: 2,
      totalInclGst: '109980.00',
      ready: true,
      saved: [saved],
    });
    const tree = render(cs.CartView, p);
    const said = textOf(tree);
    expect(said).toContain('Saved for later (1 item)');
    expect(said).toContain('3 units');
    press(
      buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Save Nova Book 14 for later'),
    );
    expect(p.onSave).toHaveBeenCalledWith(line().id);
    press(buttons(tree).find((b) => b.props['accessibilityLabel'] === 'Move Nova Book 14 to cart'));
    expect(p.onMove).toHaveBeenCalledWith(saved.id);
    // the saved card's Delete (the cart line's own Delete pill comes first)
    press(
      buttons(tree)
        .filter((b) => b.props['accessibilityLabel'] === 'Delete Nova Book 14')
        .at(-1),
    );
    expect(p.onDeleteSaved).toHaveBeenCalledWith(saved.id);
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
  });

  // Ruling 551: no greyed Move to cart that can never be pressed; Delete only, the note says why
  it('a saved product no longer offered has Delete only; an empty cart still shows its saved lines', () => {
    const saved = line({ problem: 'not_listed', unitPriceInclGst: null, lineTotalInclGst: null });
    const tree = render(
      cs.CartView,
      props({ lines: [], units: 0, totalInclGst: '0.00', ready: false, saved: [saved] }),
    );
    expect(textOf(tree)).toContain('Your myGroNext Cart is empty');
    expect(textOf(tree)).toContain('No longer offered by GroNext.');
    const move = buttons(tree).find(
      (b) => b.props['accessibilityLabel'] === 'Move Nova Book 14 to cart',
    );
    expect(move).toBeUndefined();
    expect(buttons(tree).some((b) => b.props['accessibilityLabel'] === 'Delete Nova Book 14')).toBe(
      true,
    );
    expect(textOf(tree)).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('price on request: Delete only; prices held: Move to cart and Delete (Ruling 551)', () => {
    const labels = (problem: 'price_on_request' | 'price_held') =>
      buttons(
        render(
          cs.CartView,
          props({
            lines: [],
            units: 0,
            totalInclGst: '0.00',
            ready: false,
            saved: [line({ problem, unitPriceInclGst: null, lineTotalInclGst: null })],
          }),
        ),
      ).map((b) => b.props['accessibilityLabel']);
    expect(labels('price_on_request')).not.toContain('Move Nova Book 14 to cart');
    expect(labels('price_on_request')).toContain('Delete Nova Book 14');
    expect(labels('price_held')).toContain('Move Nova Book 14 to cart');
  });
});

describe('Ruling 408: badges on the Wish List (phone)', () => {
  it('Ruling 441: a listed row shows its first badge on the photo and says it; a gone row none', () => {
    const tree = view({
      list: { items: [item({ badges: ['new', 'back', 'offer'] }), gone] },
    });
    const texts = all(tree)
      .filter((e) => e.type === 'Text')
      .map((e) => textOf(e));
    // review P0 point 5: the customer offer is last, so it is the one left off
    expect(texts).toContain('New');
    expect(texts).not.toContain('Back in stock');
    expect(texts).not.toContain('Customer offer');
    const link = all(tree).find((e) => String(e.props['accessibilityLabel']).startsWith('Open '));
    expect(String(link?.props['accessibilityLabel'])).toContain(', New launch');
    expect(String(link?.props['accessibilityLabel'])).not.toContain('Back in stock');
  });
});
