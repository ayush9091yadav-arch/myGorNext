import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  Role,
  SCREEN_CAPTURE_SCREENS,
  catalogueBannedWords,
  type Cart,
  type CartLine,
  type Me,
  type OrderDetail,
  type OrderReview,
  type OrderSummary,
  type Product,
  type ShipTo,
} from '@mygronext/shared';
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
const m = await import('../src/ordering/model');
const oapi = await import('../src/ordering/api');
const ui = await import('../src/ordering/ui');
const cs = await import('../src/ordering/CartScreen');
const rs = await import('../src/ordering/ReviewScreen');
const os = await import('../src/ordering/OrdersScreen');
const oh = await import('../src/ordering/OrderHelp');
const shopUi = await import('../src/shop/ui');
const ps = await import('../src/shop/ProductScreen');
const { protectedScreenFor } = await import('../src/security/screens');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const askPrice = await import('../src/shop/AskPrice');
const LEAVES = new Set<unknown>([
  askPrice.AskPrice,
  shopUi.Photo,
  shopUi.ClampedName,
  shopUi.SpecText,
  ui.AddToCart,
  ui.QuickAdd,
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
const buttons = (tree: unknown) =>
  all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
const byText = (tree: unknown, t: string) =>
  all(tree).find((e) => e.props['accessibilityRole'] !== undefined && textOf(e) === t);
const press = (e: El | undefined) => (e?.props['onPress'] as () => void)();

const ID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const line = (over: Partial<CartLine> = {}): CartLine => ({
  id: '1b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
  product: {
    id: ID,
    name: 'Nova Book 14 i5 16GB 512GB',
    brand: 'Nova',
    model: 'NB14-I5',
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
const cart = (over: Partial<Cart> = {}): Cart => ({
  lines: [line()],
  units: 2,
  totalInclGst: '109980.00',
  ready: true,
  saved: [],
  ...over,
});
const shipTo: ShipTo[] = [
  { id: ID, name: 'Ship To', lines: ['12 Market Road', 'Ahmedabad – 380001'], isDefault: true },
  {
    id: '2b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b',
    // SAP's name, kept exactly; shown tidied (Ruling 341).
    name: 'Ship To-Godown,',
    lines: ['Plot 4, GIDC', 'Behind Test Bank', 'Ring Road', 'Ahmedabad – 380015', 'Gujarat'],
    isDefault: false,
  },
];
const review = (over: Partial<OrderReview> = {}): OrderReview => ({
  lines: [line()],
  units: 2,
  totalInclGst: '109980.00',
  fulfilment: 'delivery',
  shipTo: shipTo[0]!,
  pickup: null,
  remarks: null,
  partnerRef: null,
  payloadHash: 'a'.repeat(64),
  ...over,
});
const summary: OrderSummary = {
  id: ID,
  ref: 'MG-0B8F2A9E',
  state: 'approved',
  stateAt: '2026-11-22T06:00:00.000Z',
  createdAt: '2026-11-22T05:00:00.000Z',
  units: 2,
  lineCount: 1,
  totalInclGst: '109980.00',
  placedBy: 'Partner One',
  fulfilment: 'delivery',
  photos: [],
};
const detail = (over: Partial<OrderDetail> = {}): OrderDetail => ({
  ...summary,
  lines: [
    {
      lineNo: 1,
      productId: ID,
      itemName: 'Nova Book 14 i5 16GB 512GB',
      brand: 'Nova',
      units: 2,
      unitPriceInclGst: '54990.00',
      lineTotalInclGst: '109980.00',
      bundle: null,
      outcome: 'declined',
      approvedUnits: null,
      approvedUnitPriceInclGst: null,
    },
  ],
  shipTo: { name: 'Ship To-Main shop,', lines: ['12 Market Road', 'Surat – 395009', 'Gujarat'] },
  pickup: null,
  remarks: 'Please send by Monday',
  partnerRef: 'PO 17',
  invoices: [{ number: '20456', date: '2026-11-23', documentId: null }],
  requests: [],
  canRequest: true,
  history: [
    { state: 'received', at: '2026-11-22T05:00:00.000Z' },
    { state: 'approved', at: '2026-11-22T06:00:00.000Z' },
    { state: 'approved', at: '2026-11-22T06:00:00.000Z' },
  ],
  ...over,
});
const me = (role: Role, ordering: boolean): Pick<Me, 'role' | 'features'> => ({
  role,
  features: { deliveries: false, messages: false, ordering, push: false },
});

describe('who sees ordering (Rulings 241, 260)', () => {
  it('only Owner and Purchaser, and only while ordering is on', () => {
    for (const r of Role.options) {
      expect(m.mayOrder(me(r, false)), r).toBe(false);
      expect(m.mayViewOrders(me(r, false)), r).toBe(false);
    }
    expect(Role.options.filter((r) => m.mayOrder(me(r, true)))).toEqual(['owner', 'purchaser']);
    expect(Role.options.filter((r) => m.mayViewOrders(me(r, true)))).toEqual([
      'owner',
      'purchaser',
    ]);
  });

  it('Home shows the cart, the ordering screens and order notices only through mayOrder', () => {
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home).toMatch(/useOrderingState\(mayOrder\(me\), openOrdering\)/);
    // Ruling 348: the cart is the Cart tab (tabsFor with mayOrder), shown only with a context
    expect(home).toMatch(/tabsFor\(me\.role, mayOrder\(me\)\)/);
    expect(home).toMatch(/tab === 'cart' && ordering && \(\s*<CartScreen/);
    // Ruling 388: under the ordering screens the cart is mounted only while a swipe reveals it.
    expect(home).toMatch(/lazy: tab === 'cart'/);
    expect(home).not.toMatch(/<CartButton/);
    expect(home).toMatch(/if \(!mayViewOrders\(me\)\) return;/);
    const ctx = readFileSync(join(import.meta.dirname, '../src/ordering/context.tsx'), 'utf8');
    // Ruling 396: the cart comes through the query cache, read only while ordering is on.
    expect(ctx).toMatch(/on\s*\?\s*\{\s*units: \(cart\?\.units \?\? 0\) \+ waitingAdds,/);
    expect(ctx).toMatch(/:\s*null,\s*\[on, cart/);
    const store = readFileSync(join(import.meta.dirname, '../src/ordering/cart-store.ts'), 'utf8');
    expect(store).toMatch(/useAccountQuery\(on \? CART_KEY : null, CartResponse\)/);
    expect(store).toMatch(/if \(!on\) return;/);
    // the Shop's add controls render only when the screen hands them a context
    for (const f of ['ProductScreen.tsx', 'ShopScreens.tsx', 'OffersScreens.tsx']) {
      const src = readFileSync(join(import.meta.dirname, '../src/shop', f), 'utf8');
      expect(src, f).toMatch(/useContext\(OrderingContext\)/);
    }
  });

  it('with ordering off the product page and the cards are as before', async () => {
    const p: Product = {
      specLine: null,
      id: ID,
      name: 'Nova Book 14',
      brand: 'Nova',
      model: null,
      photo: null,
      isNew: false,
      bundle: null,
      offerCount: 0,
      isBestseller: false,
      isBack: false,
      partNo: null,
      warranty: null,
      category: 'IT',
      group: { slug: 'laptops', name: 'Laptops' },
      photos: [],
      offers: [],
      price: { amountInclGst: '54990.00', from: '2026-11-01' },
    };
    const off = render(ps.ProductView, { p, role: 'owner', onOffer: vi.fn() });
    expect(textOf(off)).not.toMatch(catalogueBannedWords(false));
    expect(all(off).some((e) => e.type === ui.AddToCart)).toBe(false);
    // product page redesign (owner 11-12-2026): the add bar is its own fixed bar over the nav
    const bars = await import('../src/ordering/ProductBars');
    const on = render(bars.AddBarView, {
      units: 1,
      onUnits: vi.fn(),
      onAdd: vi.fn(),
      busy: false,
      problem: null,
    });
    expect(textOf(on)).toContain('Add to cart');
    expect(textOf(on)).not.toMatch(catalogueBannedWords(true));
    // the page itself never carries an add block
    expect(textOf(render(ps.ProductView, { p, role: 'owner', onOffer: vi.fn() }))).not.toContain(
      'Add to cart',
    );
    const grid = render(shopUi.ProductGrid, {
      items: [{ ...p, price: undefined }],
      onOpen: vi.fn(),
      addable: true,
    });
    expect(all(grid).some((e) => e.type === ui.QuickAdd)).toBe(false);
    const priced = render(shopUi.ProductGrid, { items: [p], onOpen: vi.fn(), addable: true });
    expect(all(priced).some((e) => e.type === ui.QuickAdd)).toBe(true);
    expect(
      all(render(shopUi.ProductGrid, { items: [p], onOpen: vi.fn() })).some(
        (e) => e.type === ui.QuickAdd,
      ),
    ).toBe(false);
  });
});

describe('the ordering stack and screenshot protection (Ruling 264)', () => {
  it('push, pop, sent replaces the review, a notice opens the order', () => {
    let st = m.pushOrder([], m.CART_ROUTE);
    st = m.pushOrder(st, { name: 'review' });
    st = m.pushOrder(st, { name: 'review' });
    expect(st).toEqual([{ name: 'cart' }, { name: 'review' }]);
    st = m.pushOrder(st, { name: 'sent', id: ID, ref: 'MG-0B8F2A9E' });
    expect(st).toEqual([{ name: 'sent', id: ID, ref: 'MG-0B8F2A9E' }]);
    expect(m.popOrder(st)).toEqual([]);
    expect(m.noticeRoute({ page: 'order', id: ID })).toEqual([{ name: 'order', id: ID }]);
    expect(m.noticeRoute({ page: 'deliveries' })).toBeNull();
    expect(m.orderBackLabel(undefined, 'Shop')).toBe('Shop');
    expect(m.orderBackLabel({ name: 'orders' }, 'Shop')).toBe('Your orders');
  });

  it('every ordering screen is protected under its own name, even over Notifications', () => {
    const names = [
      m.orderCaptureScreen({ name: 'cart' }),
      m.orderCaptureScreen({ name: 'review' }),
      m.orderCaptureScreen({ name: 'sent', id: ID, ref: 'MG-0B8F2A9E' }),
      m.orderCaptureScreen({ name: 'orders' }),
      m.orderCaptureScreen({ name: 'order', id: ID }),
    ];
    expect(names).toEqual(['cart', 'order_review', 'order_sent', 'orders', 'order']);
    for (const n of names) {
      expect(SCREEN_CAPTURE_SCREENS).toContain(n);
      expect(protectedScreenFor('home', 'notifications', undefined, n)).toBe(n);
      expect(protectedScreenFor('account', 'report', undefined, n)).toBe(n);
    }
    // without an ordering screen nothing changes
    expect(protectedScreenFor('home', 'notifications', undefined)).toBe('home');
    expect(protectedScreenFor('home', null, undefined, null)).toBe('home');
    const home = readFileSync(join(import.meta.dirname, '../src/Home.tsx'), 'utf8');
    expect(home).toMatch(/orderTop \? orderCaptureScreen\(orderTop\) : null/);
  });
});

describe('cart (Rulings 242-246)', () => {
  it('units stay 1 to 50; the badge shows units', () => {
    expect([0, 1, 49.6, 51, Number.NaN].map(m.clampUnits)).toEqual([1, 1, 50, 50, 1]);
    expect([0, 3, 120].map(m.cartBadge)).toEqual([null, '3', '99+']);
    const at1 = buttons(render(ui.Stepper, { units: 1, onUnits: vi.fn() }));
    expect(
      at1.map((b) => (b.props['accessibilityState'] as { disabled: boolean }).disabled),
    ).toEqual([true, false]);
    const onUnits = vi.fn();
    const at50 = buttons(render(ui.Stepper, { units: 50, onUnits }));
    expect((at50[1]?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(true);
    press(at50[0]);
    expect(onUnits).toHaveBeenCalledWith(49);
  });

  it('lines, subtotal and Proceed; a line that cannot go says why, never a stock word', () => {
    const onReview = vi.fn();
    const ok = render(cs.CartView, {
      cart: cart(),
      busy: false,
      error: '',
      onUnits: vi.fn(),
      onRemove: vi.fn(),
      onReview,
      onOrders: vi.fn(),
    });
    // owner 27-11 (Amazon cart): "Subtotal (N items)", "incl. GST" on its own line; each line
    // shows its total and "each incl. GST"
    expect(textOf(ok)).toContain('Subtotal (2 items): ₹1,09,98000incl. GST');
    // cart redesign (owner 11-12-2026): the line's total "incl. GST"; "₹X each" from 2 units
    expect(textOf(ok)).toContain('incl. GST');
    const pills = all(ok).filter(
      (e) =>
        e.props['accessibilityRole'] === 'button' &&
        /^(Delete|Save) /.test(String(e.props['accessibilityLabel'])),
    );
    // owner 27-11 (Amazon app): small pills, 36 tall with a 4 pt hit slop above and below (44)
    expect(pills.length).toBeGreaterThanOrEqual(1);
    expect(pills.every((e) => (e.props['hitSlop'] as { top?: number })?.top === 4)).toBe(true);
    press(byText(ok, 'Place order'));
    expect(onReview).toHaveBeenCalled();
    const bad = render(cs.CartView, {
      cart: cart({
        ready: false,
        lines: [
          line({ problem: 'price_on_request', unitPriceInclGst: null, lineTotalInclGst: null }),
          line({ id: '3b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', priceWas: '52990.00' }),
        ],
      }),
      busy: false,
      error: '',
      onUnits: vi.fn(),
      onRemove: vi.fn(),
      onReview: vi.fn(),
      onOrders: vi.fn(),
    });
    const said = textOf(bad);
    expect(said).toContain('Price on request. Contact GroNext team for this product.');
    expect(said).toContain('The price changed from ₹52,990 since you added it.');
    const proceed = byText(bad, 'Place order');
    expect((proceed?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(true);
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
    const empty = render(cs.CartView, {
      cart: cart({ lines: [], units: 0, totalInclGst: '0.00', ready: false }),
      busy: false,
      error: '',
      onUnits: vi.fn(),
      onRemove: vi.fn(),
      onReview: vi.fn(),
      onOrders: vi.fn(),
    });
    expect(textOf(empty)).toContain('Your myGroNext Cart is empty');
  });

  it('a cart change reads the cart again when the answer is not a cart', async () => {
    const fresh = { data: cart({ units: 5 }), asOf: '2026-11-22T05:00:00.000Z' };
    vi.mocked(client.apiPost).mockResolvedValueOnce({ ok: true });
    vi.mocked(client.apiGet).mockResolvedValueOnce(fresh);
    expect((await oapi.orderingApi.add(ID, 2)).units).toBe(5);
    expect(vi.mocked(client.apiPost).mock.calls.at(-1)?.slice(0, 2)).toEqual([
      '/cart/lines',
      { productId: ID, units: 2, opId: expect.any(String) },
    ]);
    vi.mocked(client.apiPatch).mockResolvedValueOnce(fresh);
    expect((await oapi.orderingApi.setUnits(line().id, 5)).units).toBe(5);
    expect(vi.mocked(client.apiPatch).mock.calls.at(-1)?.[0]).toBe(`/cart/lines/${line().id}`);
    expect(oapi.errorText(new client.ApiError('cart_full', 422))).toBe(
      'A cart holds at most 40 products.',
    );
  });
});

describe('review and sent (Rulings 247-253)', () => {
  const reviewProps = (over: object = {}) => ({
    review: review(),
    shipTos: shipTo,
    shipToId: ID,
    onShipTo: vi.fn(),
    remarks: '',
    onRemarks: vi.fn(),
    partnerRef: '',
    onRef: vi.fn(),
    busy: false,
    error: '',
    onSend: vi.fn(),
    ...over,
  });

  it('offline: Send order request is disabled with the words; the order is never kept (Ruling 396)', () => {
    const onSend = vi.fn();
    const tree = render(rs.ReviewView, reviewProps({ onSend, offline: true, stage: 'review' }));
    const send = byText(tree, 'Send order request');
    expect((send?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(true);
    expect(send?.props['disabled']).toBe(true);
    expect(textOf(tree)).toContain('Connect to the internet to place the order');
    const online = render(rs.ReviewView, reviewProps({ onSend, stage: 'review' }));
    expect(textOf(online)).not.toContain('Connect to the internet');
    expect(
      (byText(online, 'Send order request')?.props['accessibilityState'] as { disabled: boolean })
        .disabled,
    ).toBe(false);
    // The screen returns before sending when offline, and nothing queues an order.
    const src = readFileSync(join(import.meta.dirname, '../src/ordering/ReviewScreen.tsx'), 'utf8');
    expect(src).toMatch(/if \(busy \|\| offline\) return;/);
    for (const f of ['cart-store.ts', 'offline-cart.ts']) {
      const o = readFileSync(join(import.meta.dirname, '../src/ordering', f), 'utf8');
      expect(o).not.toMatch(/submit\(|\/orders['`]|apiPost\('\/orders/);
    }
  });

  it('offline: the cart may change but Proceed to review is disabled with the words (Ruling 396)', () => {
    const onReview = vi.fn();
    const props = {
      cart: cart(),
      busy: false,
      error: '',
      onUnits: vi.fn(),
      onRemove: vi.fn(),
      onReview,
      onOrders: vi.fn(),
    };
    const off = render(cs.CartView, { ...props, offline: true, waitingAdds: 2 });
    // cart redesign (owner 11-12-2026): "Place order" (it opens the review, as before)
    const go = byText(off, 'Place order');
    expect((go?.props['accessibilityState'] as { disabled: boolean }).disabled).toBe(true);
    expect(textOf(off)).toContain('Connect to the internet to place the order');
    expect(textOf(off)).toContain('2 units added on this phone will show here once you’re online.');
    // The steppers and Remove still work offline.
    const remove = all(off).find((e) => String(e.props['accessibilityLabel']).startsWith('Delete'));
    expect(remove?.props['disabled']).toBe(false);
    // Online with changes still being sent: wait for them.
    const saving = render(cs.CartView, { ...props, pending: 1 });
    expect(textOf(saving)).toContain('Saving your cart changes…');
    expect(
      (byText(saving, 'Place order')?.props['accessibilityState'] as { disabled: boolean })
        .disabled,
    ).toBe(true);
  });

  it('ship-to from SAP only, remarks capped, no code however big the order (owner 23-11-2026)', () => {
    const onShipTo = vi.fn();
    const onSend = vi.fn();
    // owner 28-11: only the chosen address shows, with Change; Change opens the whole list
    const closed = render(rs.ReviewView, reviewProps({ onShipTo, onSend, onAddrOpen: vi.fn() }));
    expect(all(closed).filter((e) => e.props['accessibilityRole'] === 'radio')).toEqual([]);
    expect(textOf(closed)).toContain('Change');
    const tree = render(rs.ReviewView, reviewProps({ onShipTo, onSend, addrOpen: true }));
    const radios = all(tree).filter((e) => e.props['accessibilityRole'] === 'radio');
    expect(
      radios.map((r) => (r.props['accessibilityState'] as { checked: boolean }).checked),
    ).toEqual([true, false]);
    press(radios[1]);
    expect(onShipTo).toHaveBeenCalledWith(shipTo[1]!.id);
    const inputs = all(tree).filter((e) => e.type === 'TextInput');
    expect(inputs.map((i) => i.props['maxLength'])).toEqual([300, 30]);
    const said = textOf(tree);
    // Ruling 341: every SAP address line, the name tidied.
    expect(said).toContain('Main address');
    expect(said).toContain('Godown');
    for (const l of shipTo[1]!.lines) expect(said).toContain(l);
    expect(said).not.toMatch(/Ship To/);
    // No code to place an order (owner 23-11-2026): Review sends the order straight away.
    expect(said).not.toMatch(/fresh code|WhatsApp/);
    const review = render(rs.ReviewView, reviewProps({ onSend, stage: 'review' }));
    const send = byText(review, 'Send order request');
    expect(send).toBeDefined();
    press(send);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(textOf(review)).not.toMatch(/fresh code|WhatsApp/);
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
    expect(said).not.toMatch(/pay now|payment terms|cash discount|\bCD\b|credit limit/i);
  });

  it('Ruling 446: items with photos and their own Change; the total and Send in a bar at the foot', () => {
    const onEditCart = vi.fn();
    const tree = render(rs.ReviewView, reviewProps({ onEditCart, stage: 'review' }));
    // each item: its photo, brand · model, units × price
    const photos = all(tree).filter((e) => e.type === shopUi.Photo);
    expect(photos.length).toBe(review().lines.length);
    expect(textOf(tree)).toContain('Nova · NB14-I5');
    const change = all(tree).find(
      (e) => e.props['accessibilityLabel'] === 'Change the items in your cart',
    );
    press(change);
    expect(onEditCart).toHaveBeenCalledTimes(1);
    // without a way back to the cart there is no Change
    expect(
      all(render(rs.ReviewView, reviewProps({ stage: 'review' }))).find(
        (e) => e.props['accessibilityLabel'] === 'Change the items in your cart',
      ),
    ).toBeUndefined();
    // the bar: the order total beside the one orange button, after the scrolled content
    const bar = all(tree).find((e) =>
      /^Order total ₹/.test(String(e.props['accessibilityLabel'] ?? '')),
    );
    expect(bar?.props['accessibilityLabel']).toMatch(/^Order total ₹.* incl\. GST$/);
    const said = textOf(tree);
    expect(said.lastIndexOf('Order total')).toBeLessThan(said.indexOf('Send order request'));
    expect(said.indexOf(rs.NEXT_STEP_TEXT)).toBeLessThan(said.lastIndexOf('Order total'));
    // the photo has no label of its own (the name is read once)
    expect(photos.every((p) => p.props['label'] === undefined)).toBe(true);
    // while the keyboard is up the bar steps aside and leaves no room behind
    const typing = render(
      rs.ReviewView,
      reviewProps({ keyboardOpen: true, barHeight: 120, stage: 'review' }),
    );
    const barOf = (t: unknown) => all(t).find((e) => typeof e.props['onLayout'] === 'function');
    const flat = (e: El | undefined) =>
      Object.assign({}, ...[e?.props['style']].flat(3).filter(Boolean)) as Record<string, unknown>;
    expect(flat(barOf(typing))['display']).toBe('none');
    expect(flat(barOf(tree))['display']).toBeUndefined();
  });

  it('sent: the MG reference and the way to the order', () => {
    const onOrder = vi.fn();
    const tree = render(rs.SentView, { orderRef: 'MG-0B8F2A9E', onOrder, onShop: vi.fn() });
    expect(textOf(tree)).toContain('Order request sent');
    expect(textOf(tree)).toContain('MG-0B8F2A9E');
    press(byText(tree, 'View order'));
    expect(onOrder).toHaveBeenCalled();
  });
});

describe('orders (Rulings 254-258)', () => {
  it('the list: firm-wide with who placed it', () => {
    const onOpen = vi.fn();
    const tree = render(os.OrdersView, { items: [summary], onOpen });
    expect(textOf(tree)).toContain('MG-0B8F2A9E');
    expect(textOf(tree)).toContain('Approved');
    expect(textOf(tree)).toContain('By Partner One');
    press(all(tree).find((e) => e.props['accessibilityLabel'] === 'Order MG-0B8F2A9E'));
    expect(onOpen).toHaveBeenCalledWith(ID);
    expect(textOf(render(os.OrdersView, { items: [], onOpen }))).toContain(
      'No order requests yet.',
    );
  });

  it('Ruling 452: one list of orders, no card edge; the state a dot and words in its tone', () => {
    const row = (state: OrderSummary['state']) =>
      render(os.OrdersView, { items: [{ ...summary, state }], onOpen: vi.fn() });
    for (const state of ['approved', 'declined', 'on_hold', 'received'] as const) {
      const tree = row(state);
      // no element draws a coloured left edge (Ruling 430's card edge is gone)
      expect(
        all(tree).some((e) => {
          const st = [e.props['style']].flat(3) as Record<string, unknown>[];
          return st.some((x) => x && typeof x === 'object' && x['borderLeftWidth'] !== undefined);
        }),
      ).toBe(false);
    }
    const dotOf = (state: OrderSummary['state']) => {
      const chip = all(row(state)).find((e) => String(e.props['testID'] ?? '').startsWith('chip-'));
      const dot = all(chip).find((e) => {
        const st = Object.assign({}, ...([e.props['style']].flat(3) as object[]));
        return (st as Record<string, unknown>)['borderRadius'] === 4;
      });
      return Object.assign({}, ...([dot?.props['style']].flat(3) as object[]))['backgroundColor'];
    };
    expect(dotOf('approved')).toBe('#067D62');
    expect(dotOf('declined')).toBe('#B12704');
    expect(dotOf('on_hold')).toBe('#FFA41C');
    expect(dotOf('received')).toBe('#DDDDDD');
  });

  it('detail: past steps once, the outcome words, invoices to Documents, requests and buy again', () => {
    const onDocument = vi.fn();
    const onRequest = vi.fn();
    const onBuyAgain = vi.fn();
    const props = { d: detail(), onDocument, onRequest, onBuyAgain, busy: false, note: null };
    const tree = render(os.OrderView, props);
    const said = textOf(tree);
    expect(
      all(tree)
        .filter(
          (e) =>
            typeof e.props['testID'] === 'string' && String(e.props['testID']).startsWith('step-'),
        )
        .map((e) => e.props['accessibilityLabel'] as string)
        .map((x) => x.split(',').slice(0, 2).join(',')),
    ).toEqual(['Received, done', 'Approved, done', 'Order confirmed, not yet', 'Billed, not yet']);
    expect(said).toContain('GroNext approved your order request.');
    expect(said).toContain('Updates from GroNext can take up to 5 minutes to show here.');
    expect(said).toContain('Declined by GroNext');
    expect(said).not.toMatch(/Billed in part|Dispatched|Delivered/);
    // Ruling 341: the address name tidied, every line shown.
    expect(said).toContain('Main shop12 Market RoadSurat – 395009Gujarat');
    expect(said).not.toMatch(/Ship To/);
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
    press(
      all(tree).find(
        (e) => e.props['accessibilityRole'] === 'link' && textOf(e).includes('IN 20456'),
      ),
    );
    expect(onDocument).toHaveBeenCalledWith('20456');
    press(byText(tree, 'Request to cancel'));
    expect(onRequest).toHaveBeenCalledWith('cancel');
    // review P1 point 49: not billed yet, so no "Buy all again"
    expect(byText(tree, 'Buy all again')).toBeUndefined();
    expect(byText(tree, 'Buy again')).toBeUndefined();
    const billed = render(os.OrderView, {
      ...props,
      d: detail({ state: 'billed', canRequest: false }),
    });
    expect(byText(billed, 'Request to cancel')).toBeUndefined();
    expect(byText(billed, 'Request a change')).toBeUndefined();
    press(byText(billed, 'Buy all again'));
    expect(onBuyAgain).toHaveBeenCalled();
    expect(textOf(billed)).not.toMatch(/can take up to 5 minutes/);
  });

  it.each([
    ['received', 'grey', ['done', 'todo', 'todo', 'todo']],
    ['part_approved', 'amber', ['done', 'part', 'todo', 'todo']],
    ['approved', 'green', ['done', 'done', 'todo', 'todo']],
    ['confirmed', 'green', ['done', 'done', 'done', 'todo']],
    ['on_hold', 'amber', ['done', 'part', 'todo', 'todo']],
    ['part_billed', 'billed', ['done', 'done', 'done', 'part']],
    ['billed', 'billed', ['done', 'done', 'done', 'done']],
    ['declined', 'red', ['done', 'stop']],
  ] as const)(
    'Ruling 397: %s has a %s chip and its tracker, no approval detail',
    (state, tone, steps) => {
      const d = detail({
        state,
        history: [
          { state: 'received', at: '2026-11-22T05:50:00.000Z' },
          { state, at: '2026-11-22T06:10:00.000Z' },
        ],
      });
      const props = {
        d,
        onDocument: vi.fn(),
        onRequest: vi.fn(),
        onBuyAgain: vi.fn(),
        busy: false,
        note: null,
      };
      const tree = render(os.OrderView, props);
      expect(all(tree).some((e) => e.props['testID'] === `chip-${tone}`)).toBe(true);
      expect(
        all(tree)
          .map((e) => e.props['testID'])
          .filter((x): x is string => typeof x === 'string' && x.startsWith('step-'))
          .map((x) => x.slice(5)),
      ).toEqual([...steps]);
      const said = textOf(tree);
      if (state === 'part_approved') {
        expect(said).toContain('Being approved');
        expect(said).toContain("Some approvals are done. We'll update you soon.");
      }
      if (state === 'declined') expect(said).toContain('GroNext team will call you');
      expect(said).not.toMatch(/credit|price check|category approval|pending|approver|reason/i);
      expect(said).not.toMatch(BANNED_ORDER_WORDS);
      const list = render(os.OrdersView, { items: [{ ...summary, state }], onOpen: vi.fn() });
      expect(all(list).some((e) => e.props['testID'] === `chip-${tone}`)).toBe(true);
    },
  );

  it('a request form names what it is; a cancel needs no text', () => {
    const tree = render(os.RequestView, {
      type: 'change',
      text: '',
      onText: vi.fn(),
      busy: false,
      error: '',
      onSend: vi.fn(),
      onClose: vi.fn(),
    });
    expect(textOf(tree)).toContain('Say what to change');
    expect(all(tree).find((e) => e.type === 'TextInput')?.props['maxLength']).toBe(300);
  });
});

describe('ordering words', () => {
  const dir = join(import.meta.dirname, '../src/ordering');
  const files = readdirSync(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')] as const);
  const words = (src: string) =>
    [...src.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<>{}]+)</g)]
      .map((x) => x[1] ?? x[2] ?? x[3] ?? '')
      .join(' | ');
  it('never stock, availability, a credit limit, payment terms, a discount or Pay now', () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const [f, src] of files) {
      expect(words(src), f).not.toMatch(BANNED_ORDER_WORDS);
      expect(words(src), f).not.toMatch(
        /pay now|payment terms|cash discount|\bcd\b|coming soon|buy now|order now|whatsapp:/i,
      );
    }
  });
});

describe('a role word is never shown as a person (byName)', () => {
  it('drops raw and capitalised role words, keeps real names', async () => {
    const { byName } = await import('../src/ordering/model');
    for (const w of ['owner', 'Owner', 'purchaser', 'accounts', 'viewer', 'Partner', '', '  '])
      expect(byName(w)).toBe('');
    expect(byName('Asha Shah')).toBe(' by Asha Shah');
  });

  it('the firm band and switcher render no role', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/Home.tsx', import.meta.url).pathname, 'utf8');
    expect(src).not.toMatch(/ROLE_NAME/);
  });
});

describe('help with this order (Ruling 405)', () => {
  const issue = (over: Record<string, unknown> = {}) =>
    ({
      id: '5c000000-0000-4000-8000-000000000001',
      ref: 'PH-5C000000',
      orderId: ID,
      orderRef: 'MG-0B8F2A9E',
      type: 'damaged_item',
      note: 'One box was torn',
      photoCount: 2,
      status: 'open',
      handover: 'received',
      raisedBy: 'Partner One',
      createdAt: '2026-11-23T05:00:00.000Z',
      updatedAt: '2026-11-23T05:00:00.000Z',
      replies: [],
      ...over,
    }) as never;

  it('the form offers the 6 choices, a capped note, and says it is not a return', () => {
    const onType = vi.fn();
    const onSend = vi.fn();
    const tree = render(oh.OrderHelpFormView, {
      type: 'wrong_item',
      onType,
      note: '',
      onNote: vi.fn(),
      busy: false,
      error: '',
      onSend,
      onClose: vi.fn(),
    });
    const radios = all(tree).filter((e) => e.props['accessibilityRole'] === 'radio');
    expect(radios.map(textOf)).toEqual([
      'Missing item',
      'Damaged item',
      'Wrong item',
      'Delivery delay',
      'Invoice / price question',
      'Other',
    ]);
    expect(
      radios
        .filter((e) => (e.props['accessibilityState'] as { checked: boolean }).checked)
        .map(textOf),
    ).toEqual(['Wrong item']);
    press(radios[0]);
    expect(onType).toHaveBeenCalledWith('missing_item');
    expect(all(tree).find((e) => e.type === 'TextInput')?.props['maxLength']).toBe(500);
    expect(textOf(tree)).toContain('This is not a return request.');
    press(byText(tree, 'Send to GroNext'));
    expect(onSend).toHaveBeenCalled();
  });

  it('the order shows status, replies from GroNext and the hand-over; never asks on a lost order', () => {
    const tree = render(oh.OrderHelpView, {
      issues: [
        issue({
          status: 'closed',
          replies: [{ text: 'A replacement goes out today.', at: '2026-11-23T05:30:00.000Z' }],
        }),
        issue({ id: '5c000000-0000-4000-8000-000000000002', handover: 'not_received', note: null }),
      ],
      canAsk: true,
      sentRef: null,
      onAsk: vi.fn(),
    });
    const said = textOf(tree);
    expect(said).toContain('Closed');
    expect(said).toContain('GroNext replied');
    expect(said).toContain('A replacement goes out today.');
    expect(said).toContain('2 photos');
    expect(said).toContain('Not received by GroNext. Please contact GroNext team.');
    expect(byText(tree, 'Ask about something else')).toBeDefined();
    expect(
      render(oh.OrderHelpView, { issues: [], canAsk: false, sentRef: null, onAsk: vi.fn() }),
    ).toBeNull();
  });

  it('the API calls: read, raise and the account list', async () => {
    api.apiGet.mockResolvedValueOnce({ data: { items: [] }, asOf: '2026-11-23T05:00:00.000Z' });
    await oapi.orderingApi.issues(ID);
    expect(api.apiGet.mock.calls.at(-1)?.[0]).toBe(`/orders/${ID}/issues`);
    api.apiGet.mockResolvedValueOnce({ data: { items: [] }, asOf: '2026-11-23T05:00:00.000Z' });
    await oapi.orderingApi.myIssues();
    expect(api.apiGet.mock.calls.at(-1)?.[0]).toBe('/order-issues');
    api.apiPost.mockResolvedValueOnce({ data: issue() });
    expect((await oapi.orderingApi.raiseIssue(ID, { type: 'other' })).ref).toBe('PH-5C000000');
    expect(api.apiPost.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      `/orders/${ID}/issues`,
      { type: 'other' },
    ]);
  });

  it('the account list opens the order', () => {
    const onOrder = vi.fn();
    const tree = render(oh.MyOrderIssuesView, { issues: [issue()], onOrder });
    press(all(tree).find((e) => e.props['accessibilityLabel'] === 'Order MG-0B8F2A9E'));
    expect(onOrder).toHaveBeenCalledWith(ID);
    expect(textOf(render(oh.MyOrderIssuesView, { issues: [], onOrder }))).toContain(
      'No requests for help in the last 6 months.',
    );
  });
});

describe('self-pickup (Ruling 402)', () => {
  const OPTS = {
    branches: [
      { code: 'SRT', name: 'Surat' },
      { code: 'AHM', name: 'Ahmedabad' },
      { code: 'BARODA', name: 'Baroda' },
    ],
    days: [
      { date: '2026-11-23', slots: [{ code: '12-14', label: '12–2 PM' }] },
      {
        date: '2026-11-25',
        slots: [
          { code: '10-12', label: '10 AM–12 PM' },
          { code: '12-14', label: '12–2 PM' },
        ],
      },
    ],
  };
  const NOW = Date.parse('2026-11-23T03:30:00.000Z');
  const base = (over: object = {}) => ({
    review: review(),
    shipTos: shipTo,
    shipToId: ID,
    onShipTo: vi.fn(),
    remarks: '',
    onRemarks: vi.fn(),
    partnerRef: '',
    onRef: vi.fn(),
    busy: false,
    error: '',
    onSend: vi.fn(),
    ...over,
  });
  const radio = (tree: unknown, label: string) =>
    all(tree).find(
      (e) => e.props['accessibilityRole'] === 'radio' && e.props['accessibilityLabel'] === label,
    );

  it('delivery is the default: the SAP addresses show under it', async () => {
    const { emptyDeliveryDraft } = await import('@mygronext/shared');
    const onDraft = vi.fn();
    const tree = render(
      rs.ReviewView,
      base({ how: { draft: emptyDeliveryDraft(), onDraft, options: null, now: NOW } }),
    );
    expect(
      (radio(tree, 'Delivery to my shop')?.props['accessibilityState'] as { checked: boolean })
        .checked,
    ).toBe(true);
    expect(textOf(tree)).toContain('How do you want it?');
    expect(textOf(tree)).toContain('Main address');
    press(radio(tree, "I'll collect"));
    expect(onDraft).toHaveBeenCalledWith(expect.objectContaining({ fulfilment: 'pickup' }));
  });

  it('the "How do you want it?" rows: a radio group, equal 44pt+ plain rows, the chosen one marked by its ink edge (owner 27-11, 11-12)', async () => {
    const { emptyDeliveryDraft } = await import('@mygronext/shared');
    const tree = render(
      rs.ReviewView,
      base({
        addrOpen: true,
        how: { draft: emptyDeliveryDraft(), onDraft: vi.fn(), options: null, now: NOW },
      }),
    );
    const group = all(tree).find(
      (e) =>
        e.props['accessibilityRole'] === 'radiogroup' &&
        e.props['accessibilityLabel'] === 'How do you want it?',
    );
    expect(group).toBeDefined();
    const cards = all(group).filter((e) => e.props['accessibilityRole'] === 'radio');
    expect(cards.map((c) => c.props['accessibilityLabel'])).toEqual([
      'Delivery to my shop',
      "I'll collect",
    ]);
    expect(cards.map((c) => c.props['accessibilityHint'])).toEqual([
      'GroNext delivers to your address',
      'Pick it up at a GroNext branch',
    ]);
    const flat = (e: El) => flatten(e.props['style'] as never); // at rest (Ruling 553)
    const [on, off] = cards.map(flat) as [Record<string, unknown>, Record<string, unknown>];
    // owner 28-11: every option is a card with the same edge and radius; the chosen one gets the
    // accent edge (home-hero redesign 11-12-2026: an ink edge, no tint)
    expect(on).toMatchObject({
      borderWidth: 1,
      backgroundColor: '#FFFFFF',
      borderColor: '#171717',
    });
    expect(on['borderColor']).not.toBe(off['borderColor']);
    expect(off).toMatchObject({ borderWidth: 1, backgroundColor: '#FFFFFF' });
    expect(off['borderColor']).not.toBe('transparent');
    expect(on['borderRadius']).toBe(off['borderRadius']);
    expect(on['minHeight']).toBe(off['minHeight']);
    expect(on['minHeight'] as number).toBeGreaterThanOrEqual(44);
    // each row: the radio mark and the words, no icon (owner 27-11)
    for (const c of cards) expect(all(c).some((e) => e.type === 'Svg')).toBe(false);
    expect(textOf(cards[0])).toBe('Delivery to my shopGroNext delivers to your address');
    // the delivery addresses are radio cards in a group too
    const addr = all(tree).find(
      (e) =>
        e.props['accessibilityRole'] === 'radiogroup' &&
        e.props['accessibilityLabel'] === 'Deliver to',
    );
    const addrCards = all(addr).filter((e) => e.props['accessibilityRole'] === 'radio');
    expect(addrCards.length).toBe(shipTo.length);
    expect(flat(addrCards[0]!)).toMatchObject({ borderWidth: 1, backgroundColor: '#FFFFFF' });
    expect(textOf(addrCards[0])).toContain(shipTo[0]!.lines.join(', '));
  });

  it("I'll collect: branch, day chips (Today first), time chips, who collects; the booking line once complete", async () => {
    const { emptyDeliveryDraft } = await import('@mygronext/shared');
    const onDraft = vi.fn();
    const draft = {
      ...emptyDeliveryDraft(),
      fulfilment: 'pickup' as const,
      branch: 'SRT',
      date: '2026-11-25',
    };
    const tree = render(rs.ReviewView, base({ how: { draft, onDraft, options: OPTS, now: NOW } }));
    const said = textOf(tree);
    expect(said).not.toContain('Main address');
    expect(said).toContain('Surat branch');
    expect(radio(tree, 'Today 23 Nov')).toBeDefined();
    expect(radio(tree, 'Wed 25 Nov')).toBeDefined();
    press(radio(tree, '12–2 PM'));
    expect(onDraft).toHaveBeenCalledWith(expect.objectContaining({ slot: '12-14' }));
    expect(said).toContain('Who will collect? (optional)');
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
    // Continue is not held back by the address once collecting
    expect(
      (byText(tree, 'Continue')?.props['accessibilityState'] as { disabled: boolean }).disabled,
    ).toBe(false);
    const full = render(
      rs.ReviewView,
      base({
        shipToId: null,
        how: {
          draft: {
            ...draft,
            slot: '12-14',
            collector: { name: 'Ramesh', phone: '', vehicle: 'gj05 ab 1234' },
          },
          onDraft,
          options: OPTS,
          now: NOW,
        },
        stage: 'review',
      }),
    );
    expect(textOf(full)).toContain('Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM');
    expect(textOf(full)).toContain('Who collects: Ramesh · GJ05 AB 1234');
  });

  it('the order shows the pickup, Ready for pickup and its steps; never an approval detail', () => {
    const d = detail({
      state: 'ready_for_pickup',
      fulfilment: 'pickup',
      shipTo: null,
      pickup: {
        branch: 'SRT',
        branchName: 'Surat',
        date: '2026-11-25',
        slot: '12-14',
        slotLabel: '12–2 PM',
        collector: null,
        state: 'ready',
        stateAt: '2026-11-24T06:00:00.000Z',
      },
      history: [
        { state: 'received', at: '2026-11-23T03:25:00.000Z' },
        { state: 'approved', at: '2026-11-23T05:00:00.000Z' },
        { state: 'billed', at: '2026-11-24T05:00:00.000Z' },
        { state: 'ready_for_pickup', at: '2026-11-24T06:00:00.000Z' },
      ],
    });
    const tree = render(os.OrderView, {
      d,
      onDocument: vi.fn(),
      onRequest: vi.fn(),
      onBuyAgain: vi.fn(),
      busy: false,
      note: null,
    });
    const said = textOf(tree);
    expect(said).toContain('Ready for pickup');
    expect(said).toContain('Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM');
    expect(said).toContain('Collected');
    expect(said).not.toMatch(/Delivered|Deliver to|approval|approver/i);
    expect(said).not.toMatch(BANNED_ORDER_WORDS);
    const delivery = textOf(
      render(os.OrderView, {
        d: detail(),
        onDocument: vi.fn(),
        onRequest: vi.fn(),
        onBuyAgain: vi.fn(),
        busy: false,
        note: null,
      }),
    );
    expect(delivery).toContain('Delivery to: Main shop, 12 Market Road, Surat – 395009, Gujarat');
  });
});

describe('review P1: the phone checkout (points 39, 45, 48, P0 leftovers a and b)', () => {
  const props = (over: object = {}) => ({
    review: review(),
    shipTos: shipTo,
    shipToId: ID,
    onShipTo: vi.fn(),
    remarks: '',
    onRemarks: vi.fn(),
    partnerRef: '',
    onRef: vi.fn(),
    busy: false,
    error: '',
    onSend: vi.fn(),
    ...over,
  });
  const style = (e: El | undefined): Record<string, unknown> => {
    const raw = e?.props['style'];
    const v = typeof raw === 'function' ? (raw as (x: object) => unknown)({ pressed: false }) : raw;
    return Object.assign({}, ...[v ?? []].flat(3).filter(Boolean)) as Record<string, unknown>;
  };

  it('an honest step marker: Cart, Delivery, then Review your order (owner 28-11)', () => {
    const tree = render(rs.ReviewView, props());
    const steps = all(tree).find((e) => e.props['accessibilityLabel'] === 'Step 2 of 3: Delivery');
    expect(textOf(steps)).toBe('1Cart2Delivery3Review');
    const second = render(rs.ReviewView, props({ stage: 'review' }));
    expect(textOf(second)).toContain('Review your order');
    expect(
      all(second).find((e) => e.props['accessibilityLabel'] === 'Step 3 of 3: Review'),
    ).toBeDefined();
    expect(textOf(second)).toContain('Order summary');
    expect(textOf(second)).not.toMatch(/Review and send/);
  });

  it('the next step is said above Send order request, the same yellow button as Add to cart', () => {
    const tree = render(rs.ReviewView, props({ stage: 'review' }));
    const said = textOf(tree);
    const next = said.indexOf(rs.NEXT_STEP_TEXT);
    expect(rs.NEXT_STEP_TEXT).toBe(
      'GroNext team confirms the order. You will see each step in Orders.',
    );
    expect(next).toBeGreaterThan(-1);
    expect(next).toBeLessThan(said.indexOf('Send order request'));
    const send = byText(tree, 'Send order request');
    expect(style(send)['backgroundColor']).toBe(
      style(byText(render(ui.Btn, { label: 'x', onPress: vi.fn(), tone: 'gold' }), 'x'))[
        'backgroundColor'
      ],
    );
    // the default (Proceed to order, View order, Send request …) is the yellow one
    const plainDefault = byText(render(ui.Btn, { label: 'Go', onPress: vi.fn() }), 'Go');
    const gold = byText(render(ui.Btn, { label: 'Go', onPress: vi.fn(), tone: 'gold' }), 'Go');
    expect(style(plainDefault)['backgroundColor']).toBe(style(gold)['backgroundColor']);
    expect(style(plainDefault)['backgroundColor']).toBe(style(send)['backgroundColor']);
    // Continue on the delivery step is yellow too
    expect(style(byText(render(rs.ReviewView, props()), 'Continue'))['backgroundColor']).toBe(
      style(send)['backgroundColor'],
    );
  });

  it('the review and the cart show the taxable value and GST as two rows when known', () => {
    const gst = { taxable: '93203.39', gst: '16776.61', pct: 18 };
    const tree = render(rs.ReviewView, props({ gst, stage: 'review' }));
    expect(textOf(tree)).toContain('Taxable value₹93,203.39GST (18%)₹16,776.61');
    expect(textOf(render(rs.ReviewView, props({ stage: 'review' })))).not.toContain(
      'Taxable value',
    );
    const c = render(cs.CartView, {
      cart: cart(),
      busy: false,
      error: '',
      onUnits: vi.fn(),
      onRemove: vi.fn(),
      onReview: vi.fn(),
      onOrders: vi.fn(),
      gst: { ...gst, pct: null },
    });
    expect(textOf(c)).toContain('Subtotal (2 items): ₹1,09,98000incl. GST');
    expect(textOf(c)).toContain('Taxable value₹93,203.39GST₹16,776.61');
  });
});
