import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BANNED_ORDER_WORDS,
  INVALIDATES,
  SEARCHES_PATH,
  type HomeRecent,
  type OrderDetail,
  type OrderSummary,
  type ProductCard,
  type SearchHistoryResponse,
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
const sk = await import('../src/ui/Skeleton');
const { skeleton } = await import('../src/theme');
const shopUi = await import('../src/shop/ui');
const acUi = await import('../src/account/ui');
const hr = await import('../src/shop/HomeRails');
const rr = await import('../src/shop/RecentRows');
const sh = await import('../src/shop/SearchHistory');
const ba = await import('../src/ordering/BuyAgain');
const ordUi = await import('../src/ordering/ui');
const os = await import('../src/ordering/OrdersScreen');
const { queryCache, wipeOffline } = await import('../src/offline/cache');
const { usage } = await import('../src/usage');

/** Composites with hooks stay leaves; every other composite is called, so its text shows. */
const LEAVES = new Set<unknown>([
  shopUi.Photo,
  shopUi.ClampedName,
  sk.SkeletonPulse,
  sk.SkeletonFade,
  ba.BuyAgainButton,
  ordUi.QuickAdd,
  ordUi.AddToCart,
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
const byLabel = (tree: unknown, l: string) =>
  all(tree).find((e) => e.props['accessibilityLabel'] === l);
const byText = (tree: unknown, t: string) =>
  all(tree).find((e) => e.props['accessibilityRole'] !== undefined && textOf(e) === t);
const press = (e: El | undefined) => {
  expect(e).toBeDefined();
  (e?.props['onPress'] as () => void)();
};
// a style may be a function of the press (Ruling 553): read it at rest
const flat = (s: unknown): Record<string, unknown> =>
  typeof s === 'function'
    ? flat((s as (x: { pressed: boolean }) => unknown)({ pressed: false }))
    : Array.isArray(s)
      ? Object.assign({}, ...s.map(flat))
      : s
        ? { ...(s as object) }
        : {};
/** The grey blocks in a tree (the pulse is a leaf, its children are still expanded). */
const greyBlocks = (tree: unknown) =>
  all(tree).filter(
    (e) =>
      e.type === 'View' &&
      ([skeleton.phoneFill, skeleton.phoneSoft] as readonly string[]).includes(
        flat(e.props['style'])['backgroundColor'] as string,
      ),
  );
const src = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

const ID = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const P2 = '1b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const card = (over: Partial<ProductCard> = {}): ProductCard => ({
  specLine: null,
  id: ID,
  name: 'Nova Book 14 i5 16GB 512GB',
  brand: 'Nova',
  model: 'NB14-I5',
  photo: null,
  isNew: false,
  bundle: null,
  offerCount: 0,
  isBestseller: false,
  isBack: false,
  ...over,
});

beforeEach(async () => {
  for (const f of Object.values(api)) f.mockReset();
  await wipeOffline();
  usage.wipe();
  queryCache.setOffline(false);
});

describe('skeletons (Ruling 406)', () => {
  it('pulse: down to pulseMin and back, the whole cycle pulseMs', () => {
    const steps = sk.pulseSteps();
    expect(steps.map((s) => s.toValue)).toEqual([skeleton.phonePulseMin, 1]);
    expect(steps.reduce((n, s) => n + s.duration, 0)).toBe(skeleton.pulseMs);
  });

  it('the pulse runs on the native driver and stops for Reduce Motion; one "Loading" only', () => {
    const s = src('ui/Skeleton.tsx');
    expect(s).toMatch(/useNativeDriver: true/);
    expect(s).toMatch(/const reduce = useReduceMotion\(\);/);
    expect(s).toMatch(/if \(reduce\) return;/);
    expect(s).toMatch(/accessibilityElementsHidden/);
    expect(s).toMatch(/importantForAccessibility="no-hide-descendants"/);
    expect(s).toMatch(/accessibilityLabel=\{label\}/);
    // the Reduce Motion hook follows the setting while the app runs
    expect(src('nav/StackView.tsx')).toMatch(/addEventListener\('reduceMotionChanged'/);
  });

  it.each([
    ['card rail', sk.SkeletonCardRail, { cardWidth: 150, rails: 2 }],
    ['product grid', sk.SkeletonProductGrid, {}],
    ['product page', sk.SkeletonProductPage, {}],
    ['list rows', sk.SkeletonListRows, {}],
    ['outstanding', sk.SkeletonOutstanding, {}],
  ] as const)('%s: grey blocks in one pulse, no words', (_, C, props) => {
    const tree = render(C, props);
    const pulses = all(tree).filter((e) => e.type === sk.SkeletonPulse);
    expect(pulses).toHaveLength(1);
    expect(greyBlocks(tree).length).toBeGreaterThan(3);
    // every block is inside the one pulse, hidden from screen readers there
    expect(greyBlocks(pulses[0]!.props.children)).toHaveLength(greyBlocks(tree).length);
    expect(textOf(tree)).toBe('');
  });

  it('two Home rails share one pulse (one "Loading" for a screen reader)', () => {
    const tree = render(hr.HomeRailsLoading, { cardWidth: 150 });
    expect(all(tree).filter((e) => e.type === sk.SkeletonPulse)).toHaveLength(1);
    expect(greyBlocks(tree).length).toBeGreaterThan(8);
  });

  it('a first load shows the screen’s skeleton in place of the line; a held copy never does', () => {
    const retry = vi.fn();
    const shape = createElement(sk.SkeletonProductGrid);
    const loading = render(shopUi.CatalogueNotice, {
      q: { state: 'loading', retry },
      loading: shape,
    });
    expect(textOf(loading)).toBe('');
    expect(all(loading).some((e) => e.type === sk.SkeletonPulse)).toBe(true);
    expect(
      render(shopUi.CatalogueNotice, { q: { state: 'ok', retry }, loading: shape }),
    ).toBeNull();
    const acc = render(acUi.Notice, { q: { state: 'loading', retry }, loading: shape });
    expect(all(acc).some((e) => e.type === sk.SkeletonPulse)).toBe(true);
    // without a shape the calm line stays
    expect(textOf(render(acUi.Notice, { q: { state: 'loading', retry } }))).toMatch(/Loading/);
  });

  it('every listed screen uses a skeleton, not a spinner or a Loading line', () => {
    expect(src('shop/HomeRails.tsx')).toMatch(/q\.state === 'loading'\) return <HomeRailsLoading/);
    const screens = src('shop/ShopScreens.tsx');
    expect(screens).not.toMatch(/Loading the catalogue…|>Loading…</);
    expect(screens.match(/<SkeletonProductGrid/g)?.length).toBeGreaterThanOrEqual(4);
    expect(src('shop/ProductScreen.tsx')).toMatch(/loading=\{<SkeletonProductPage \/>\}/);
    const orders = src('ordering/OrdersScreen.tsx');
    expect(orders).not.toMatch(/Loading your orders…|Loading the order…/);
    expect(orders).toMatch(/!items && !failed && <SkeletonListRows/);
    expect(src('account/OutstandingScreen.tsx')).toMatch(/loading=\{<SkeletonOutstanding \/>\}/);
    for (const f of [
      'shop/HomeRails.tsx',
      'shop/ShopScreens.tsx',
      'shop/Results.tsx',
      'shop/ProductScreen.tsx',
      'ordering/OrdersScreen.tsx',
      'account/OutstandingScreen.tsx',
    ])
      expect(src(f), f).not.toMatch(/ActivityIndicator|RefreshControl/);
  });
});

describe('Home: Keep shopping for, Your recently viewed items (Ruling 406)', () => {
  const data: HomeRecent = {
    keepShopping: [
      {
        group: { slug: 'laptops', name: 'Laptops' },
        products: [
          { id: ID, name: 'Nova Book 14', photo: null },
          { id: P2, name: 'Nova Book 16', photo: { id: P2 } },
        ],
      },
    ],
    recentlyViewed: [card(), card({ id: P2, name: 'Toshiba 43 TV', model: null })],
  };

  it('nothing when both are empty or the read is not there', () => {
    expect(render(rr.RecentRowsView, { data: undefined, open: vi.fn() })).toBeNull();
    const empty = render(rr.RecentRowsView, {
      data: { keepShopping: [], recentlyViewed: [] },
      open: vi.fn(),
    });
    expect(all(empty)).toHaveLength(0);
  });

  it('Keep shopping for: the card opens its group; real photos only, never a blank tile', () => {
    const open = vi.fn();
    const tree = render(rr.RecentRowsView, { data: { ...data, recentlyViewed: [] }, open });
    const said = textOf(tree);
    expect(said).toContain('Keep shopping for');
    expect(said).toContain('Laptops');
    expect(said).not.toContain('Your recently viewed items');
    press(byLabel(tree, 'Keep shopping for Laptops'));
    expect(open).toHaveBeenLastCalledWith({ name: 'products', query: { group: 'laptops' } });
    // owner 24-11: the product without a photo is left out (no blank or placeholder tile)
    expect(all(tree).filter((e) => e.type === shopUi.Photo)).toHaveLength(1);
    const links = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    for (const l of links) {
      const st = flat(l.props['style']);
      expect(
        Math.max(Number(st['minHeight'] ?? 0), Number(st['height'] ?? 0)),
      ).toBeGreaterThanOrEqual(44);
    }
  });

  it('Ruling 433 (point 78): four products are four photos; three are one photo filling the card', () => {
    const ph = (n: number) => `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const group = (n: number) => ({
      group: { slug: `g${n}`, name: `Group ${n}` },
      products: Array.from({ length: n }, (_, i) => ({
        id: ph(10 * n + i),
        name: `Item ${i}`,
        photo: { id: ph(10 * n + i) },
      })),
    });
    const tree = render(rr.RecentRowsView, {
      data: { keepShopping: [group(4), group(3)], recentlyViewed: [] },
      open: vi.fn(),
    });
    const ids = all(tree)
      .filter((e) => e.type === shopUi.Photo)
      .map((e) => e.props['id']);
    expect(ids).toEqual([ph(40), ph(41), ph(42), ph(43), ph(30)]);
  });

  it('Keep shopping for is balanced: 1 spans the width, 2 share it, 3+ scroll; no holes', () => {
    expect(rr.keepLayout(1, 390)).toEqual({ card: 358, area: 72, row: true });
    const two = rr.keepLayout(2, 390);
    expect(two.card * 2 + 10).toBe(358);
    // phone height: padding + name row + photo square stays within 160-200
    expect(10 + 24 + 6 + two.area + 10).toBeLessThanOrEqual(200);
    expect(10 + 24 + 6 + two.area + 10).toBeGreaterThanOrEqual(160);
    expect(rr.keepLayout(4, 390).card).toBeLessThan(two.card);
    // the mosaic always fills its square: 1 fills it, 2 halves, 3 tall + two, 4 a 2 x 2
    const area = (ts: { w: number; h: number }[]) => ts.reduce((s, t) => s + t.w * t.h, 0);
    for (const n of [1, 2, 3, 4]) {
      const ts = rr.mosaic(n, 140, false);
      expect(ts).toHaveLength(n);
      const half = 67;
      const full =
        n === 1
          ? 140 * 140
          : n === 2
            ? 2 * half * 140
            : n === 3
              ? half * 140 + 2 * half * half
              : 4 * half * half;
      expect(area(ts)).toBeCloseTo(full, 5);
    }
  });

  it('Your recently viewed items: the Home rails’ cards; no price key, no price shown', () => {
    const open = vi.fn();
    const tree = render(rr.RecentRowsView, { data: { ...data, keepShopping: [] }, open });
    expect(textOf(tree)).toContain('Your recently viewed items');
    expect(src('shop/RecentRows.tsx')).toMatch(
      /<ProductRail\s+home\s+items=\{data\.recentlyViewed\}/,
    );
    expect(textOf(tree)).not.toMatch(/₹/);
    press(byLabel(tree, 'Toshiba 43 TV'));
    expect(open).toHaveBeenLastCalledWith({ name: 'product', id: P2 });
    expect(textOf(tree)).not.toMatch(BANNED_ORDER_WORDS);
  });

  it('on Home right after the catalogue rails, before the account card (Ruling 419 moved the cards above the rails)', () => {
    const home = src('account/HomeScreen.tsx');
    const at = (x: string) => home.indexOf(x);
    expect(at('<RecentRows open={shop} />')).toBeGreaterThan(at('<CatalogueRails open={shop} />'));
    // Home preview (11-12-2026): the Total Receivable card is the last block of Home
    expect(at('<RecentRows open={shop} />')).toBeLessThan(at('<ReceivableCard'));
    expect(src('shop/RecentRows.tsx')).toMatch(
      /useAccountQuery\(RECENT_PATH, HomeRecentResponse\)/,
    );
  });

  it('when Home shows: waiting views are sent first, then the read is asked again', async () => {
    const spy = vi.spyOn(queryCache, 'invalidate');
    // nothing waiting: no flush, no second read
    rr.refreshRecent();
    expect(api.apiPost).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    // offline: nothing sent now
    usage.record('product_view', ID);
    queryCache.setOffline(true);
    rr.refreshRecent();
    expect(api.apiPost).not.toHaveBeenCalled();
    queryCache.setOffline(false);
    api.apiPost.mockResolvedValue(undefined);
    rr.refreshRecent();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(...INVALIDATES.productViewed));
    expect(api.apiPost).toHaveBeenCalledWith('/events', expect.anything(), expect.anything());
    spy.mockRestore();
  });
});

describe('search history (Ruling 406)', () => {
  const history = {
    recent: ['nova book', 'midea ac 1.5 ton'],
    trending: ['toshiba tv', 'hp laptop'],
  };
  const props = () => ({
    history,
    onPick: vi.fn(),
    onRemove: vi.fn(),
    onClear: vi.fn(),
  });

  it('Ruling 424: typing a brand suggests "HP Store" (one a brand, aliases too); no history', () => {
    const brands = [
      { slug: 'hp', name: 'HP' },
      { slug: 'dell', name: 'DELL' },
      { slug: 'dell-commercial', name: 'DELL COMMERCIAL' },
    ];
    const onStore = vi.fn();
    const tree = render(sh.SearchHistoryPanel, {
      ...props(),
      history: { ...history, brands },
      typed: 'dell comm',
      onStore,
    });
    const links = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(links.map((e) => e.props['accessibilityLabel'])).toEqual(['Dell Store']);
    expect(textOf(tree)).not.toContain('Your recent searches');
    press(links[0]);
    expect(onStore).toHaveBeenCalledWith({ slug: 'dell', name: 'Dell' });
    // Ruling 435: no store for a word that is not a brand; nothing matches: no panel
    const none = render(sh.SearchHistoryPanel, {
      ...props(),
      history: { ...history, brands },
      typed: 'zzq',
      onStore,
    });
    expect(none).toBeNull();
  });

  it('recent first (remove one, clear all), then trending; a tap searches it', () => {
    const p = props();
    const tree = render(sh.SearchHistoryPanel, p);
    const heads = all(tree)
      .filter((e) => e.props['accessibilityRole'] === 'header')
      .map(textOf);
    expect(heads).toEqual(['Your recent searches', 'Trending']);
    press(byLabel(tree, 'Search midea ac 1.5 ton'));
    expect(p.onPick).toHaveBeenLastCalledWith('midea ac 1.5 ton');
    press(byLabel(tree, 'Search toshiba tv'));
    expect(p.onPick).toHaveBeenLastCalledWith('toshiba tv');
    press(byLabel(tree, 'Remove nova book from your searches'));
    expect(p.onRemove).toHaveBeenCalledWith('nova book');
    press(byText(tree, 'Clear all'));
    expect(p.onClear).toHaveBeenCalled();
    // every control is at least 44 pt
    for (const b of all(tree).filter((e) => e.props['accessibilityRole'] === 'button')) {
      const st = flat(b.props['style']);
      expect(
        Math.max(Number(st['minHeight'] ?? 0), Number(st['height'] ?? 0)),
      ).toBeGreaterThanOrEqual(44);
    }
  });

  // amended by Ruling 439: it fills the full-screen search (no max height)
  it('in flow, fills the search screen, keeps taps while the keyboard is up', () => {
    const tree = render(sh.SearchHistoryPanel, props()) as El;
    expect(tree.type).toBe('ScrollView');
    expect(tree.props['keyboardShouldPersistTaps']).toBe('handled');
    const st = flat(tree.props['style']);
    expect(st['position']).toBeUndefined();
    expect(st['maxHeight']).toBeUndefined();
    expect(st['flex']).toBe(1);
  });

  it('a section with nothing is hidden; nothing at all when both are empty', () => {
    const onlyTrending = render(sh.SearchHistoryPanel, {
      ...props(),
      history: { recent: [], trending: ['hp laptop'] },
    });
    expect(textOf(onlyTrending)).not.toMatch(/Your recent searches|Clear all/);
    expect(textOf(onlyTrending)).toContain('Trending');
    const onlyRecent = render(sh.SearchHistoryPanel, {
      ...props(),
      history: { recent: ['nova'], trending: [] },
    });
    expect(textOf(onlyRecent)).not.toContain('Trending');
    expect(
      render(sh.SearchHistoryPanel, { ...props(), history: { recent: [], trending: [] } }),
    ).toBeNull();
    expect(render(sh.SearchHistoryPanel, { ...props(), history: undefined })).toBeNull();
  });

  it('offline: the saved copy shows; Remove and Clear all are off', () => {
    const p = props();
    const tree = render(sh.SearchHistoryPanel, { ...p, offline: true });
    expect(textOf(tree)).toContain('nova book');
    const remove = byLabel(tree, 'Remove nova book from your searches');
    expect(remove?.props['disabled']).toBe(true);
    expect(byText(tree, 'Clear all')?.props['disabled']).toBe(true);
    // a search still runs (the results screen says if it cannot load)
    press(byLabel(tree, 'Search nova book'));
    expect(p.onPick).toHaveBeenCalledWith('nova book');
  });

  const body = (recent: string[]): SearchHistoryResponse => ({
    data: { recent, trending: ['hp laptop'], brands: [], phrases: [], groups: [] },
    asOf: '2026-11-23T10:00:00.000Z',
  });

  it('a search made goes first in the held copy at once, and the history is read again', () => {
    queryCache.set(SEARCHES_PATH, { data: body(['a', 'b']), asOf: body([]).asOf });
    const spy = vi.spyOn(queryCache, 'invalidate');
    sh.noteSearch('b');
    expect(queryCache.peek<SearchHistoryResponse>(SEARCHES_PATH)?.data.data.recent).toEqual([
      'b',
      'a',
    ]);
    expect(spy).toHaveBeenCalledWith(...INVALIDATES.searched);
    spy.mockRestore();
    // nothing held: only the re-read
    queryCache.remove(SEARCHES_PATH);
    sh.noteSearch('c');
    expect(queryCache.peek(SEARCHES_PATH)).toBeUndefined();
  });

  it('Remove and Clear all keep the server’s answer as the copy at once', async () => {
    queryCache.set(SEARCHES_PATH, { data: body(['a', 'b']) });
    api.apiPost.mockResolvedValue(body(['b']));
    await sh.removeSearch('a');
    expect(api.apiPost).toHaveBeenCalledWith(
      '/catalogue/searches/remove',
      { q: 'a' },
      expect.anything(),
    );
    expect(queryCache.peek<SearchHistoryResponse>(SEARCHES_PATH)?.data.data.recent).toEqual(['b']);
    api.request.mockResolvedValue(body([]));
    await sh.clearSearches();
    expect(api.request).toHaveBeenCalledWith('DELETE', '/catalogue/searches', expect.anything());
    expect(queryCache.peek<SearchHistoryResponse>(SEARCHES_PATH)?.data.data.recent).toEqual([]);
  });

  // amended by Ruling 424: while typing, the panel suggests brand stores instead of the history
  // amended by Ruling 439: the panel lives in the full-screen search, open while it shows
  it('the panel shows only while the search screen is open; the app never posts a search', () => {
    const s = src('shop/ShopScreens.tsx');
    expect(s).toMatch(/\{open && \(\s*<SearchScreen[\s\S]*?<SearchHistoryRows\s+typed=\{text\}/);
    // the brand alone opens its store instead of a list
    expect(s).toMatch(
      /const store = exactStore\(q\);\s*if \(store !== null\) return openStore\(store\);/,
    );
    expect(s).toMatch(/onBack=\{close\}/);
    // a pick runs exactly as a sent search
    expect(s).toMatch(/onPick=\{\(q\) => \{[\s\S]*?search\(q\);/);
    expect(s).toMatch(/onSubmit=\{\(\) => search\(text\)\}/);
    const h = src('shop/SearchHistory.tsx');
    expect(h).not.toMatch(/apiPost\(SEARCHES_PATH/);
    expect(h).not.toMatch(/RefreshControl|position: 'absolute'/);
  });
});

describe('Buy again (Ruling 406)', () => {
  const answer = (added: number, skipped: number) => ({
    data: {
      lines: [],
      saved: [],
      units: added,
      totalInclGst: '0.00',
      ready: false,
      added,
      skipped,
    },
    asOf: '2026-11-23T10:00:00.000Z',
  });

  it('the call takes a whole order, one line or an invoice; the cart is kept; the summary', async () => {
    const setCart = vi.fn();
    api.apiPost.mockResolvedValue(answer(4, 1));
    const n = await ba.runBuyAgain({ orderId: ID }, { setCart });
    expect(api.apiPost).toHaveBeenLastCalledWith(
      '/cart/buy-again',
      { orderId: ID },
      expect.anything(),
    );
    expect(setCart).toHaveBeenCalledWith(answer(4, 1).data);
    expect(n).toEqual({ ok: true, text: '4 items added · 1 no longer listed' });
    await ba.runBuyAgain({ orderId: ID, lineNo: 2 }, { setCart });
    expect(api.apiPost).toHaveBeenLastCalledWith(
      '/cart/buy-again',
      { orderId: ID, lineNo: 2 },
      expect.anything(),
    );
    api.apiPost.mockResolvedValue(answer(0, 2));
    expect(await ba.runBuyAgain({ documentId: ID }, { setCart })).toEqual({
      ok: false,
      text: 'Nothing added · 2 no longer listed',
    });
    expect(api.apiPost).toHaveBeenLastCalledWith(
      '/cart/buy-again',
      { documentId: ID },
      expect.anything(),
    );
    api.apiPost.mockRejectedValue(new client.ApiError('network', 0));
    expect(await ba.runBuyAgain({ orderId: ID }, { setCart })).toEqual({
      ok: false,
      text: 'myGroNext can’t be reached right now. Check your internet, or try again in a minute.',
    });
  });

  it('the button: the summary and "Go to cart" after something was added', () => {
    const onPress = vi.fn();
    const onCart = vi.fn();
    const idle = render(ba.BuyAgainView, { busy: false, note: null, onPress, onCart });
    press(byText(idle, 'Buy again'));
    expect(onPress).toHaveBeenCalled();
    expect(byText(idle, 'Go to cart')).toBeUndefined();
    const done = render(ba.BuyAgainView, {
      busy: false,
      note: { ok: true, text: '4 items added · 1 no longer listed' },
      onPress,
      onCart,
    });
    expect(textOf(done)).toContain('4 items added · 1 no longer listed');
    press(byText(done, 'Go to cart'));
    expect(onCart).toHaveBeenCalled();
    const failed = render(ba.BuyAgainView, {
      busy: false,
      note: { ok: false, text: 'Nothing added · 2 no longer listed' },
      onPress,
      onCart,
    });
    expect(byText(failed, 'Go to cart')).toBeUndefined();
    expect(textOf(failed)).not.toMatch(BANNED_ORDER_WORDS);
    const busy = render(ba.BuyAgainView, {
      busy: true,
      note: null,
      onPress,
      onCart,
      compact: true,
    });
    const btn = all(busy).find((e) => e.props['accessibilityRole'] === 'button');
    expect(btn?.props['disabled']).toBe(true);
    expect(textOf(busy)).toContain('Adding…');
    for (const t of [idle, busy]) {
      const b = all(t).find((e) => e.props['accessibilityRole'] === 'button');
      const st: unknown = b?.props['style'];
      expect(
        flat(typeof st === 'function' ? (st as (x: object) => unknown)({ pressed: false }) : st)[
          'minHeight'
        ],
      ).toBeGreaterThanOrEqual(44);
    }
  });

  it('only while ordering is on (OrderingContext)', () => {
    expect(src('ordering/BuyAgain.tsx')).toMatch(
      /const ordering = useContext\(OrderingContext\);[\s\S]*if \(!ordering\) return null;/,
    );
  });

  const summary: OrderSummary = {
    id: ID,
    ref: 'MG-0B8F2A9E',
    state: 'billed',
    stateAt: '2026-11-22T06:00:00.000Z',
    createdAt: '2026-11-22T05:00:00.000Z',
    units: 2,
    lineCount: 2,
    totalInclGst: '109980.00',
    placedBy: 'Partner One',
    photos: [],
    fulfilment: 'delivery',
  };
  const line = (lineNo: number, productId: string | null) => ({
    lineNo,
    productId,
    itemName: `Item ${lineNo}`,
    brand: 'Nova',
    units: 1,
    unitPriceInclGst: '54990.00',
    lineTotalInclGst: '54990.00',
    bundle: null,
    outcome: 'accepted' as const,
    approvedUnits: null,
    approvedUnitPriceInclGst: null,
  });
  const detail: OrderDetail = {
    ...summary,
    lines: [line(1, ID), line(2, null)],
    shipTo: { name: 'Main shop', lines: ['12 Market Road'] },
    pickup: null,
    remarks: null,
    partnerRef: null,
    invoices: [],
    requests: [],
    canRequest: false,
    history: [{ state: 'received', at: '2026-11-22T05:00:00.000Z' }],
  };

  it('the orders list: a Buy again on each row, beside (not inside) the row’s link', () => {
    const buyAgain = vi.fn(() => createElement('Marker'));
    const tree = render(os.OrdersView, { items: [summary], onOpen: vi.fn(), buyAgain });
    expect(buyAgain).toHaveBeenCalledWith(summary);
    const link = byLabel(tree, 'Order MG-0B8F2A9E');
    expect(all(link?.props.children).some((e) => e.type === 'Marker')).toBe(false);
    expect(all(tree).some((e) => e.type === 'Marker')).toBe(true);
    // without ordering: none
    const plain = render(os.OrdersView, { items: [summary], onOpen: vi.fn() });
    expect(all(plain).some((e) => e.type === 'Marker')).toBe(false);
  });

  it('owner 27-11: a row names its first product with its photo and how many more', () => {
    const PH = '7b7b7b7b-0000-4000-8000-0000000000aa';
    const x: OrderSummary = {
      ...summary,
      lineCount: 3,
      preview: [
        { name: 'Nova Book 14', brand: 'NOVA', productId: ID, photoId: PH, units: 2 },
        { name: 'Nova Bag', brand: 'NOVA', productId: null, photoId: null, units: 1 },
      ],
    };
    const tree = render(os.OrdersView, { items: [x], onOpen: vi.fn() });
    const t = textOf(tree);
    expect(t).toContain('Nova Book 14');
    expect(t).toContain('+2 more');
    expect(t).toContain('MG-0B8F2A9E');
    expect(all(tree).some((e) => e.props['id'] === PH)).toBe(true);
    // an older API (no preview): the counts and who sent it, as before
    const old = textOf(render(os.OrdersView, { items: [summary], onOpen: vi.fn() }));
    expect(old).toContain('By ');
    expect(old).toMatch(/\d+ products?/);
  });

  it('the order: no Buy again per line (review P1 point 49); the summary', () => {
    const base = {
      d: detail,
      onDocument: vi.fn(),
      onRequest: vi.fn(),
      onBuyAgain: vi.fn(),
      busy: false,
      onCart: vi.fn(),
    };
    // billed: one "Buy all again" at the foot and nothing else
    expect(textOf(render(os.OrderView, { ...base, note: null })).match(/again/g)).toEqual([
      'again',
    ]);
    const done = render(os.OrderView, {
      ...base,
      note: { ok: true, text: '1 item added · 1 no longer listed', cart: true },
    });
    expect(textOf(done)).toContain('1 item added · 1 no longer listed');
    press(byText(done, 'Go to cart'));
    expect(base.onCart).toHaveBeenCalled();
    // a request's note is not a cart note
    const req = render(os.OrderView, {
      ...base,
      note: { ok: true, text: 'Your request is with GroNext team.' },
    });
    expect(byText(req, 'Go to cart')).toBeUndefined();
    const screen = src('ordering/OrdersScreen.tsx');
    expect(screen).not.toMatch(/lineNo \}\}/);
    expect(screen).toMatch(/body=\{\{ orderId: x\.id \}\}/);
    expect(screen).not.toMatch(/ordering\?\.open\(\{ name: 'cart' \}\)/);
  });

  it('the invoice: Buy again for all its lines, the per-line buttons kept', () => {
    const d = src('account/DocumentDetail.tsx');
    expect(d).toMatch(
      /\{mayBuy && d\.lines\.some\(\(l\) => l\.productId !== null\) && \([\s\S]*?<BuyAgainButton\s+body=\{\{ documentId: doc\.id \}\}/,
    );
    expect(d).toMatch(/Buy it again/);
    expect(d).toMatch(/const mayBuy = ordering !== null && doc\.code === 'IN' && !doc\.cancelled;/);
  });
});

describe('brand search opens the store (Ruling 424, app)', () => {
  it('the brand alone, any case and trimmed, is an exact store; "hp laptop" is not', async () => {
    const { queryCache } = await import('../src/offline/cache');
    queryCache.set(SEARCHES_PATH, {
      data: {
        data: {
          recent: [],
          trending: [],
          brands: [
            { slug: 'hp', name: 'HP' },
            { slug: 'dell-commercial', name: 'DELL COMMERCIAL' },
          ],
        },
        asOf: '2026-11-24T05:00:00.000Z',
      },
      asOf: '2026-11-24T05:00:00.000Z',
    });
    expect(sh.exactStore('  Hp ')).toEqual({ slug: 'hp', name: 'HP', exact: true });
    expect(sh.exactStore('dell commercial')?.slug).toBe('dell-commercial');
    expect(sh.exactStore('hp laptop')).toBeNull();
  });
  it('"Visit the HP Store" over the results opens the store', async () => {
    const ss = await import('../src/shop/ShopScreens');
    const onOpen = vi.fn();
    const tree = render(ss.StoreCard, { store: { slug: 'hp', name: 'HP' }, onOpen });
    const link = all(tree).find((e) => e.props['accessibilityRole'] === 'link');
    expect(link?.props['accessibilityLabel']).toBe('Visit the HP Store');
    press(link);
    expect(onOpen).toHaveBeenCalledWith({ slug: 'hp', name: 'HP' });
  });
});
