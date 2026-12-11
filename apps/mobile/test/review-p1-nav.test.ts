import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

// Review P1 Part C (Ruling 432): the frame, You, login and errors on the phone (points 12, 58,
// 59, 64, 66 and the busy screen's Try again). Synthetic data only.
const shopUi = await import('../src/shop/ui');
const es = await import('../src/ui/EmptyState');
const ui = await import('../src/account/ui');
const top = await import('../src/home/TopBar');
const login = await import('../src/login/ui');
const model = await import('../src/account/model');
const { t } = await import('../src/theme');
const { BUSY_TEXT } = await import('@mygronext/shared');

const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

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
/** A Pressable's style, pressed or not, flattened. */
const styleOf = (e: El | undefined, pressed = false) => {
  const st = e?.props['style'];
  return flatten((typeof st === 'function' ? st({ pressed }) : st) as never);
};

beforeEach(() => api.apiGet.mockReset());

describe('review P1 point 12: the "Deliver to" row only where the firm decides', () => {
  const v = (over: Partial<Parameters<typeof top.phoneView>[0]>) => ({
    tab: 'home' as const,
    page: null,
    orderTop: undefined,
    notifying: false,
    reporting: false,
    ...over,
  });

  it('Home, Cart, checkout (review), the orders, Outstanding and Documents', () => {
    expect(top.phoneShowsStrip(v({}))).toBe(true);
    expect(top.phoneShowsStrip(v({ tab: 'cart' }))).toBe(true);
    expect(top.phoneView(v({ orderTop: { name: 'review' } }))).toBe('checkout');
    expect(top.phoneShowsStrip(v({ orderTop: { name: 'review' } }))).toBe(true);
    expect(top.phoneShowsStrip(v({ tab: 'shop', orderTop: { name: 'orders' } }))).toBe(true);
    expect(top.phoneShowsStrip(v({ orderTop: { name: 'order', id: 'x' } }))).toBe(true);
    expect(top.phoneView(v({ orderTop: { name: 'sent', id: 'x', ref: 'R' } }))).toBe('ordered');
    expect(top.phoneShowsStrip(v({ tab: 'account', page: 'outstanding' }))).toBe(true);
    expect(top.phoneShowsStrip(v({ tab: 'account', page: 'documents' }))).toBe(true);
  });

  it('not on Shop, You, the Wish List, Letters, Report or Notifications', () => {
    expect(top.phoneShowsStrip(v({ tab: 'shop' }))).toBe(false);
    expect(top.phoneShowsStrip(v({ tab: 'account' }))).toBe(false);
    expect(top.phoneShowsStrip(v({ tab: 'account', page: 'wishlist' }))).toBe(false);
    expect(top.phoneShowsStrip(v({ tab: 'account', page: 'letters' }))).toBe(false);
    expect(top.phoneShowsStrip(v({ tab: 'account', reporting: true }))).toBe(false);
    expect(top.phoneShowsStrip(v({ notifying: true }))).toBe(false);
  });

  it('elsewhere the firm is one 12 pt line, no Switch firm; the bell stays where needed', () => {
    const tree = render(top.FirmLine, { name: 'Shah Traders' });
    expect(textOf(tree)).toBe('Shah Traders');
    const text = all(tree).find((e) => e.type === 'Text');
    expect(flatten(text?.props['style'] as never)['fontSize']).toBe(12);
    expect(all(tree).some((e) => e.type === 'Pressable')).toBe(false);
    expect(flatten((tree as El).props['style'] as never)['minHeight']).toBe(22);
    const withBell = render(top.FirmLine, { name: 'Shah Traders', right: 'Bell' });
    expect(flatten((withBell as El).props['style'] as never)['minHeight']).toBe(44);
    const home = src('Home.tsx');
    expect(home).toMatch(
      /const strip = phoneShowsStrip\(\{ tab, page, orderTop, notifying, reporting \}\);/,
    );
    // Ruling 433: the strip is the "Ordering for:" line (it replaced "Deliver to")
    expect(home).toMatch(/\{strip \? \(\s*<OrderingForRow/);
    expect(home).toMatch(/<FirmLine\s+name=\{me\.firm\.name\}/);
    // static on the phone: hiding on scroll would need every screen's scroll wired to the frame
    expect(src('home/TopBar.tsx')).toMatch(/so it is static/);
  });
});

describe('review P1 point 58: the tab says You', () => {
  it('as on the web (shared YOU_LABEL)', () => {
    expect(model.TAB_LABEL.account).toBe('You');
  });
});

describe('review P1 point 64: one error block', () => {
  it('icon circle, "We could not load this", one reason line, the yellow Try again', () => {
    const onRetry = vi.fn();
    const tree = render(es.ErrorState, { what: 'Your orders', onRetry });
    const text = textOf(tree);
    expect(text).toContain('We could not load this');
    expect(text).toContain('Your orders could not be loaded.');
    const circle = all(tree).find((e) => styleOf(e)['borderRadius'] === 48);
    expect(styleOf(circle)['width']).toBe(96);
    const btn = all(tree).find((e) => e.type === 'Pressable');
    expect(textOf(btn)).toBe('Try again');
    expect(styleOf(btn)['backgroundColor']).toBe(t.btnPrimary);
    expect(styleOf(btn, true)['backgroundColor']).toBe(t.btnPrimaryPressed);
    expect(styleOf(btn)['minHeight']).toBeGreaterThanOrEqual(44);
    (btn?.props['onPress'] as () => void)();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('busy says busy; the account and catalogue notices use the block', () => {
    const retry = vi.fn();
    const busy = render(ui.Notice, { q: { state: 'error', code: 'rate_limited', retry } });
    expect(textOf(busy)).toContain(BUSY_TEXT);
    expect(textOf(busy)).toContain('We could not load this');
    expect(textOf(busy)).not.toMatch(/connection/i);
    const acct = render(ui.Notice, { q: { state: 'error', retry } });
    expect(textOf(acct)).toContain('Your account figures could not be loaded.');
    const cat = render(shopUi.CatalogueNotice, { q: { state: 'error', retry } });
    expect(textOf(cat)).toContain('We could not load this');
    expect(textOf(cat)).toContain('The catalogue could not be loaded.');
  });

  it('Home keeps each module box; Orders uses the block', () => {
    const rails = src('shop/HomeRails.tsx');
    expect(rails).toMatch(
      /q\.state === 'error'\)\s*return \(\s*<Sheet label="Shop">\s*<SectionHeader title="Shop" \/>\s*<ErrorState what="The catalogue"/,
    );
    expect(src('account/HomeScreen.tsx')).toMatch(
      /<Sheet label="Total Receivable">\s*<SectionHeader accent title="Total Receivable" \/>\s*<Notice q=\{q\} \/>/,
    );
    const orders = src('ordering/OrdersScreen.tsx');
    expect(orders).toMatch(/<ErrorState what="Your orders"/);
    expect(orders).toMatch(/<ErrorState what="This order"/);
    expect(orders).not.toMatch(/could not be loaded/);
  });
});

describe('review P1 point 66 and the busy screen: the standard yellow main button', () => {
  it('the login Button is #F49A0F (btnPrimary, the logo orange, owner 11-12), pressed #DC8A0C, never the logo gold', () => {
    const tree = render(login.Button, { label: 'Get code', onPress: vi.fn() });
    const btn = all(tree).find((e) => e.type === 'Pressable');
    expect(styleOf(btn)['backgroundColor']).toBe('#F49A0F');
    expect(styleOf(btn, true)['backgroundColor']).toBe('#DC8A0C');
    const label = all(tree).find((e) => e.type === 'Text');
    expect(flatten(label?.props['style'] as never)['color']).toBe(t.btnText);
    expect(src('login/ui.tsx')).not.toMatch(/ink\.yellow|#F7A70B/);
  });

  it('the busy screen Try again is that Button, full width up to 320 pt', () => {
    const busy = src('security/BusyScreen.tsx');
    expect(busy).toMatch(/<Button label="Try again" onPress=\{onRetry\} style=\{s\.main\} \/>/);
    expect(busy).toMatch(/main: \{ width: '100%', maxWidth: 320 \}/);
    expect(busy).not.toMatch(/<Pressable/);
  });
});
