import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cart } from '@mygronext/shared';
import { rnMock } from './rn-shim';

// Deep reviews 09-12-2026 (logic + UX): the app's fixes. Synthetic data only.
vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  FlatList: 'FlatList',
  Modal: 'Modal',
  Animated: { View: 'Animated.View', Value: class {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove() {} }),
  },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  PixelRatio: { get: () => 3 },
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
  Rect: 'Rect',
  Ellipse: 'Ellipse',
  Path: 'Path',
  Circle: 'Circle',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));
vi.mock('../src/api/client', () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      readonly status = 0,
    ) {
      super(code);
    }
  }
  return {
    ApiError,
    apiGet: vi.fn(),
    apiPost: vi.fn(),
    apiPut: vi.fn(),
    apiPatch: vi.fn(),
    apiDelete: vi.fn(),
    request: vi.fn(),
    apiGetConditional: vi.fn(() => new Promise(() => undefined)),
    PORTAL_ORIGIN: 'https://my.gronext.in',
    apiUrl: (p: string) => `https://my.gronext.in/v1${p}`,
  };
});

const client = await import('../src/api/client');
const { queryCache } = await import('../src/offline/cache');
const store = await import('../src/ordering/cart-store');
const oc = await import('../src/ordering/offline-cart');
const api = await import('../src/ordering/api');
const hero = await import('../src/home/Hero');
const push = await import('../src/push/push');
const today = await import('../src/ui/useToday');
const docs = await import('../src/account/DocumentsScreen');

const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const emptyCart = (): Cart => ({
  lines: [],
  units: 0,
  totalInclGst: '0.00',
  ready: false,
  saved: [],
});

beforeEach(async () => {
  await queryCache.clear();
  vi.mocked(client.apiPost).mockReset();
  vi.mocked(client.apiGet).mockReset();
});
afterEach(() => queryCache.setOffline(false));

describe('F1-F4: the offline cart', () => {
  it('F4: an add kept on the phone gets its id before it is sent, and keeps it for the next try', async () => {
    queryCache.set(oc.PENDING_KEY, { data: [{ kind: 'add', productId: A, units: 2 }] });
    vi.mocked(client.apiPost).mockRejectedValueOnce(new client.ApiError('network', 0));
    expect(await store.syncPendingCart()).toBe(false);
    const first = (vi.mocked(client.apiPost).mock.calls[0]?.[1] ?? {}) as { opId?: string };
    expect(first.opId).toMatch(/^[0-9a-f-]{36}$/);
    const kept = store.pendingOps()[0] as { opId?: string };
    expect(kept.opId).toBe(first.opId);
    vi.mocked(client.apiPost).mockResolvedValueOnce({ data: emptyCart(), asOf: 'x' });
    expect(await store.syncPendingCart()).toBe(true);
    const again = (vi.mocked(client.apiPost).mock.calls[1]?.[1] ?? {}) as { opId?: string };
    expect(again.opId).toBe(first.opId);
  });

  it('F4: an online add whose answer was lost is kept with the id it was sent with', async () => {
    vi.mocked(client.apiPost).mockRejectedValueOnce(new client.ApiError('network', 0));
    const r = await store.changeCart({ kind: 'add', productId: B, units: 1 });
    expect(r.note).toBe(oc.OFFLINE_SAVED_TEXT);
    const sent = (vi.mocked(client.apiPost).mock.calls[0]?.[1] ?? {}) as { opId?: string };
    expect((store.pendingOps()[0] as { opId?: string }).opId).toBe(sent.opId);
  });

  it('F3: a refused waiting change is kept for the cart to show, in words', async () => {
    store.clearRefused();
    queryCache.set(oc.PENDING_KEY, {
      data: [
        { kind: 'add', productId: A, units: 3 },
        { kind: 'remove', lineId: B },
      ],
    });
    vi.mocked(client.apiPost).mockRejectedValueOnce(new client.ApiError('cart_full', 422));
    vi.mocked(client.request).mockRejectedValueOnce(new client.ApiError('not_found', 404));
    await store.syncPendingCart();
    const refused = store.peekRefused();
    // the add is told; removing a line already gone is what the person wanted (not told)
    expect(refused.map((d) => [d.op.kind, d.code])).toEqual([['add', 'cart_full']]);
    expect(oc.refusedText(refused)).toBe(
      '1 change made offline could not be added to your cart: A cart holds at most 40 products.',
    );
    store.clearRefused();
    expect(store.peekRefused()).toEqual([]);
    expect(src('ordering/CartScreen.tsx')).toMatch(/refusedText\(refused\)/);
  });

  it('F2: an add kept on the phone says so (not "Added to cart"); a full queue is a problem', () => {
    const ui = src('ordering/ui.tsx');
    expect(ui).toMatch(/const kept = keptOnPhone\(problem\);/);
    expect(ui).toMatch(/\{ ok: kept, text: problem \}/);
    expect(src('ordering/context.tsx')).toMatch(/return r\.note;/);
  });
});

describe('F5: a send whose answer never came', () => {
  it('network, 5xx and an unreadable answer are "may have gone through"', () => {
    expect(api.outcomeUnknown(new client.ApiError('network', 0))).toBe(true);
    expect(api.outcomeUnknown(new client.ApiError('http_502', 502))).toBe(true);
    expect(api.outcomeUnknown(new client.ApiError('bad_response', 201))).toBe(true);
    expect(api.outcomeUnknown(new client.ApiError('cart_changed', 409))).toBe(false);
    expect(api.ORDER_MAYBE_SENT).toMatch(/Check Your orders: it may have gone through/);
    expect(api.ORDER_MAYBE_SENT).not.toMatch(/cart is empty/i);
  });

  it('the retry sends the same hash without a new review; cart_empty then is not "empty"', () => {
    const s = src('ordering/ReviewScreen.tsx');
    expect(s).toMatch(/unsure\.current = \{ key: JSON\.stringify\(b\), hash \};/);
    expect(s).toMatch(
      /queryCache\.invalidate\(\.\.\.INVALIDATES\.orderPlaced\);\s*warning\(\);\s*setError\(ORDER_MAYBE_SENT\);/,
    );
    expect(s).toMatch(/last\.key === JSON\.stringify\(b\)\) \{\s*await submit\(b, last\.hash\);/);
    expect(s).toMatch(/errorCode\(err\) === 'cart_empty'\s*\?\s*ORDER_MAYBE_SENT/);
  });
});

describe('F9: the long lists are virtualised', () => {
  it('Documents, Outstanding and Notifications draw through EdgeList (FlatList)', () => {
    for (const f of [
      'account/DocumentsScreen.tsx',
      'account/OutstandingScreen.tsx',
      'account/NotificationsScreen.tsx',
    ])
      expect(src(f)).toMatch(/<EdgeList/);
    expect(src('ui/Bleed.tsx')).toMatch(
      /<FlatList \{\.\.\.useEdgeScrollProps\(props\)\} ref=\{ref\} \/>/,
    );
  });

  it("Documents: each month's head, then its rows", () => {
    const row = (id: string, date: string) =>
      ({ id, date, code: 'IN', cancelled: false, total: '100.00' }) as never;
    const items = docs.docListItems([row('a', '2026-12-02'), row('b', '2026-11-20')]);
    expect(items.map((i) => i.kind)).toEqual(['head', 'row', 'head', 'row']);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
});

describe('notes: Home\'s "today" moves at IST midnight', () => {
  it('the time to the next IST midnight', () => {
    // 18:29:00 UTC is 23:59 IST: one minute to go
    expect(today.msToIstMidnight(Date.parse('2026-12-09T18:29:00Z'))).toBe(60_000);
    expect(today.msToIstMidnight(Date.parse('2026-12-09T18:30:00Z'))).toBe(86_400_000);
    expect(src('Home.tsx')).toMatch(/const today = useIstToday\(\);/);
  });
});

describe('H6: the due card says what it shows, in paise', () => {
  it('two figures, no float', () => {
    const c = {
      key: 'due',
      title: 'Outstanding due',
      dueThisWeek: '1095912.04',
      overdue: '980000.01',
    } as const;
    expect(hero.dueFigures(c)).toEqual({ overdue: '980000.01', soon: '115912.03' });
    expect(hero.cardLabel(c)).toBe('Outstanding due: ₹9.8 lakh overdue, ₹1.2 lakh due in 7 days');
    expect(hero.dueFigures({ dueThisWeek: '0.10', overdue: '0.00' })).toEqual({
      overdue: null,
      soon: '0.10',
    });
    expect(src('home/Hero.tsx')).not.toMatch(/Number\(c\.dueThisWeek\)/);
  });
});

describe('M9: one push-state read at a time', () => {
  it('two reads at once are one GET', async () => {
    let done: (v: unknown) => void = () => undefined;
    vi.mocked(client.apiGet).mockReturnValueOnce(new Promise((ok) => (done = ok)) as never);
    const a = push.readPushState();
    const b = push.readPushState();
    done({ data: { on: false, mode: 'fake' } });
    await Promise.all([a, b]);
    expect(client.apiGet).toHaveBeenCalledTimes(1);
    vi.mocked(client.apiGet).mockResolvedValueOnce({ data: { on: true, mode: 'fake' } } as never);
    expect((await push.readPushState()).on).toBe(true); // a later read asks again
  });
});

describe('UX words and loose ends (source)', () => {
  it('H5: Buy again on a row only when the order is done with', () => {
    expect(src('ordering/OrdersScreen.tsx')).toMatch(/buyAgain && buyAgainOnRow\(x\.state\)/);
  });
  it('M2: the opening cheques line has no "No." in front', () => {
    expect(src('account/AccountScreen.tsx')).toMatch(/c\.number === OPENING_CHEQUES_LABEL/);
  });
  it('M3: the final-price line, the salesperson line, no scheme nudge without Add', () => {
    expect(src('ordering/ReviewScreen.tsx')).toMatch(
      /<Text style=\{o\.sub\}>\{FINAL_PRICE_TEXT\}<\/Text>/,
    );
    expect(src('shop/AskPrice.tsx')).toMatch(/Ask your GroNext salesperson for the price/);
    expect(src('shop/ProductScreen.tsx')).toMatch(
      /onScheme && priceView\(p\)\?\.kind === 'price' && \(\s*<ProductSchemes/,
    );
  });
  it('M6: store words; the switcher\'s "Business Partner" is left for the owner (Ruling 450)', () => {
    expect(src('shop/OffersScreens.tsx')).toMatch(/Note for stores/);
    expect(src('shop/SearchHistory.tsx')).toMatch(/Popular brands/);
    expect(src('shop/SearchHistory.tsx')).not.toMatch(/>\s*Popular stores/);
    expect(src('home/FirmSwitch.tsx')).toMatch(/Business Partner/);
  });
  it('M11: no SAP on store screens; the item-group filter is "Product type"', () => {
    const dd = src('account/DocumentDetail.tsx');
    expect(dd).toMatch(/Your registered address with GroNext\./);
    expect(dd).toMatch(/GroNext cancelled this document\. It is not due\./);
    expect(dd).not.toMatch(/in SAP\./);
    expect(src('shop/Filters.tsx')).toMatch(/<Section title="Product type">/);
  });
  it('L1: the Cart tab counts units, as the cart does', () => {
    expect(src('Home.tsx')).toMatch(/cartUnits=\{ordering\?\.units \?\? 0\}/);
  });
  it('L4: the bell reaches 48 pt', () => {
    expect(src('account/NotificationsScreen.tsx')).toMatch(
      /hitSlop=\{4\}\s*style=\{\(\{ pressed \}\) => \[n\.bell/,
    );
  });
  it('L7: the Added sheet closes when the Cart tab opens; L8: no bare dash', () => {
    expect(src('Home.tsx')).toMatch(/if \(to === 'cart'\) closeAdded\(\);/);
    expect(src('home/Hero.tsx')).toMatch(/note="Nothing dispatched yet"/);
  });
});

describe('M8: the iPad rail tabs keep their height on the web build', () => {
  it('no flex: 0 (a 0% basis) on the rail tab', () => {
    const t = src('account/TabBar.tsx');
    expect(t).toMatch(/tabRail: \{ flexGrow: 0, flexShrink: 0, flexBasis: 64, height: 64 \}/);
    expect(t).not.toMatch(/tabRail: \{ flex: 0/);
  });
});
