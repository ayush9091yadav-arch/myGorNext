import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Notification } from '@mygronext/shared';
import { rnMock } from './rn-shim';

// Notifications on the phone (plan 10, Rulings 189, 195). Every firm, number and name is synthetic.

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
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

const ns = await import('../src/account/NotificationsScreen');

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: object) => unknown)(el.props));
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
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

const note = (n: number, over: Partial<Notification> = {}): Notification => ({
  id: `5e000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  kind: 'invoice',
  title: `Invoice IN 500${n} raised`,
  body: 'Dated 21-11-2026. See it in Documents.',
  at: '2026-11-22T05:00:00.000Z',
  read: false,
  link: { page: 'documents', number: `500${n}` },
  ...over,
});

describe('the bell (Ruling 195)', () => {
  it('shows the count, 9+ past 9, and no badge at 0', () => {
    const at = (count: number) => render(ns.BellButton, { count, onPress: vi.fn() });
    const label = (tree: unknown) => all(tree)[0]?.props['accessibilityLabel'];
    expect(label(at(0))).toBe('Notifications');
    expect(textOf(at(0))).toBe('');
    expect(label(at(3))).toBe('Notifications, 3 unread');
    expect(textOf(at(3))).toBe('3');
    expect(textOf(at(42))).toBe('9+');
    expect(label(at(42))).toBe('Notifications, more than 9 unread');
  });

  it('sits beside the search on Home, at the end of the Deliver to row elsewhere (Ruling 350)', () => {
    const home = src('Home.tsx');
    // Ruling 393: inside the search band itself, at its end.
    expect(home).toMatch(
      /<ShopSearch\s+nav=\{\{ open: openShop \}\}\s+right=\{<BellButton count=\{unread\} onPress=\{openNotifications\} \/>\}/,
    );
    const ui = src('shop/ui.tsx');
    expect(ui).toMatch(/\{right\}\s*<\/View>\s*\);/);
    expect(home).toMatch(
      /right=\{[\s\S]*?<BellButton count=\{unread\} onPress=\{openNotifications\} \/>/,
    );
    // Ruling 388: the notices are a screen on the Home tab's stack, over Home.
    expect(home).toMatch(
      /\.\.\.\(notifying\s*\?\s*\[\s*\{\s*key: 'notifications',\s*node: \(\s*<NotificationsScreen/,
    );
    expect(home).toMatch(/if \(notifying\) \{\s+setNotifying\(false\);\s+return true;/);
    // Settings only when the API says message alerts are on.
    expect(home).toMatch(/messages=\{me\.features\.messages\}/);
    const screen = src('account/NotificationsScreen.tsx');
    expect(screen).toMatch(/\{messages && <MessageSettings \/>\}/);
    expect(screen).toMatch(/setInterval\(ask, BELL_POLL_MS\)/);
    expect(screen).toMatch(/AppState\.currentState !== 'active'/);
    expect(ns.BELL_POLL_MS).toBe(60_000);
  });
});

describe('the list (Ruling 189)', () => {
  it('title, words and time; unread ones named so; opening calls back with the notice', () => {
    const onOpen = vi.fn();
    const items = [
      note(1),
      note(2, {
        kind: 'offer',
        title: 'New brand offer from Lumen',
        body: 'Lumen card cashback · Valid to 30-11-2026',
        link: { page: 'offer', id: '6f000000-0000-4000-8000-000000000001' },
        read: true,
      }),
    ];
    const tree = render(ns.NotificationList, { items, onOpen, firmName: 'Shree Traders' });
    const rows = all(tree).filter((e) => e.props['accessibilityRole'] === 'link');
    expect(rows.map((r) => r.props['accessibilityLabel'])).toEqual([
      'Unread: Invoice IN 5001 raised. Dated 21-11-2026. See it in Documents.',
      'New brand offer from Lumen. Lumen card cashback · Valid to 30-11-2026',
    ]);
    expect(textOf(rows[0])).toContain('22-11-2026, 10:30');
    (rows[1]?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(items[1]);
    expect(textOf(tree)).not.toMatch(/₹|http|stock|available|dealer|coming soon/i);
  });

  it('an empty list says so plainly', () => {
    expect(
      textOf(
        render(ns.NotificationList, { items: [], onOpen: vi.fn(), firmName: 'Shree Traders' }),
      ),
    ).toBe('Nothing new for Shree Traders. New invoices, credit notes and brand news show here.');
  });
});
