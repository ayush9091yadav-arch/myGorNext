import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Notification } from '@mygronext/shared';
import { rnMock } from './rn-shim';

// Notifications on the phone (plan 10, Rulings 189, 195). Every firm, number and name is synthetic.

vi.mock('expo-notifications', async () => (await import('./rn-shim')).notificationsMock());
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
    // Home preview (11-12-2026): on Home in the white header (logo, Call, bell); elsewhere at the
    // search band's end (Ruling 393)
    expect(home).toMatch(
      /<HomeHeader right=\{<BellButton count=\{unread\} onPress=\{openNotifications\} \/>\} \/>/,
    );
    expect(home).toMatch(
      // native feel: on a folded Home header the bell moves beside the search
      /<ShopSearch\s+nav=\{\{ open: openShop \}\}\s+right=\{\s+tab === 'home' && !foldedHome \? undefined : \(\s+<BellButton count=\{unread\} onPress=\{openNotifications\} \/>/,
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
    // Owner 04-12-2026: no settings for partners, only the "off on this phone" line.
    expect(home).not.toMatch(/messages=\{me\.features\.messages\}/);
    const screen = src('account/NotificationsScreen.tsx');
    // Owner 08-12-2026: the line became the dismissible reminder banner.
    expect(screen).toMatch(
      /\{push && me !== undefined && \(\s*<PushReminder\s+surface="notifications"/,
    );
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

// ---- plan 15: Alerts, the phone push switch and a tapped push (Rulings 315-326)

const sw = await import('../src/push/PushSwitch');
const pend = await import('../src/push/pending');
const N1 = '5e000000-0000-4000-8000-000000000001';
const FA = '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b';
const FB = '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c';
const FX = '2d0a4c1f-5e3f-4a71-8c9d-3e4f5a6b7c8d';
const meOf = (firms = [FA]) => ({ firm: { id: FA }, firms: firms.map((id) => ({ id })) });
const view = (o: Partial<Parameters<typeof sw.PushOffView>[0]> = {}) =>
  render(sw.PushOffView, {
    label: 'Turn on',
    failed: false,
    busy: false,
    onPress: vi.fn(),
    ...o,
  });

describe('no alert settings for partners (owner 04-12-2026)', () => {
  it('the Alerts block is gone: no groups, no amounts switch, no quiet hours, no Save, no prefs call', () => {
    expect(existsSync(join(import.meta.dirname, '../src/account/MessageSettings.tsx'))).toBe(false);
    const files = [
      'account/NotificationsScreen.tsx',
      'push/PushSwitch.tsx',
      'account/AccountScreen.tsx',
      'Home.tsx',
    ];
    for (const f of files) {
      const code = src(f);
      expect(code, f).not.toMatch(/Tell me about|Show amounts|Quiet hours|MessageSettings/);
      expect(code, f).not.toMatch(/notifications\/prefs|NotifyPrefsResponse|PUSH_AMOUNTS_WORDS/);
      expect(code, f).not.toMatch(/label="Save"/);
    }
  });

  it('with push offered the screen shows only the reminder component, and nothing while push is not offered', async () => {
    const home = src('Home.tsx');
    expect(home).toMatch(/push=\{me\.features\.push\}/);
    expect(src('account/NotificationsScreen.tsx')).toMatch(
      /\{push && me !== undefined && \(\s*<PushReminder/,
    );
    // The line's own read makes no call while push is not offered.
    const { loadPush } = await import('../src/push/push');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      expect((await loadPush({ push: false })).state).toBe('hidden');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the line says "Notifications are off on this phone" and one button: Turn on, or Open settings when the phone will not ask again', () => {
    const onPress = vi.fn();
    const tree = view({ onPress });
    expect(textOf(tree)).toContain('Notifications are off on this phone');
    expect(textOf(tree)).not.toMatch(/whatsapp|quiet|amount/i);
    const buttons = all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
    expect(buttons).toHaveLength(1);
    expect(textOf(buttons[0])).toBe('Turn on');
    (buttons[0]?.props['onPress'] as () => void)();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(
      textOf(
        all(view({ label: 'Open settings' })).find(
          (e) => e.props['accessibilityRole'] === 'button',
        ),
      ),
    ).toBe('Open settings');
    expect(
      all(view({ busy: true })).find((e) => e.props['accessibilityRole'] === 'button')?.props[
        'disabled'
      ],
    ).toBe(true);
    const failed = all(view({ failed: true })).find(
      (e) => e.props['accessibilityRole'] === 'alert',
    );
    expect(textOf(failed)).toBe('That did not go through. Try again.');
    expect(src('push/PushSwitch.tsx')).toMatch(/Linking\.openSettings\(\)/);
  });

  it('tap: a notice of the open firm opens as a row tap does and is marked read', () => {
    expect(pend.noticeAction({ n: N1, firm: FA }, meOf())).toBe('open');
    const items = [note(1), note(2)];
    expect(ns.noticeToOpen(items, items[1]!.id)).toBe(items[1]);
    // The screen opens it with the same `open` a row tap uses (which marks it read).
    const screen = src('account/NotificationsScreen.tsx');
    expect(screen).toMatch(/const hit = noticeToOpen\(items, pending\.current\);/);
    expect(screen).toMatch(/if \(hit !== null\) open\(hit\);/);
    expect(screen).toMatch(/apiPost\('\/notifications\/read', \{ ids: \[i\.id\] \}/);
  });

  it('tap: a notice of my other firm switches the firm first, then opens', () => {
    expect(pend.noticeAction({ n: N1, firm: FB }, meOf([FA, FB]))).toBe('switch');
    const home = src('Home.tsx');
    expect(home).toMatch(/switchTo: \(id\) => switchRef\.current\(id\)/);
    // The pending notice is kept while the switch runs, so it survives the remount (routeNotice).
    const pendingSrc = src('push/pending.ts');
    expect(pendingSrc).toMatch(/if \(act === 'switch'\) \{\s+if \(flight === d\.firm\) return;/);
  });

  it('tap: a notice of a firm that is not mine, or one that is gone, opens the list', () => {
    expect(pend.noticeAction({ n: N1, firm: FX }, meOf([FA, FB]))).toBe('list');
    expect(ns.noticeToOpen([note(1)], N1.replace('1', '9'))).toBeNull();
    expect(ns.noticeToOpen([note(1)], null)).toBeNull();
    expect(src('push/pending.ts')).toMatch(/deps\.open\(act === 'open' \? d\.n : null\);/);
  });

  it('tap: signed out, the notice opens after the sign-in; log out forgets it', () => {
    pend.setPendingNotice({ n: N1, firm: FA });
    // Nothing takes it until the signed-in Home mounts and handles it.
    expect(pend.peekPendingNotice()).toEqual({ n: N1, firm: FA });
    expect(src('Home.tsx')).toMatch(
      /useEffect\(\(\) => \{\s+handleNotice\(\);\s+return onPendingNotice\(handleNotice\);/,
    );
    expect(src('App.tsx')).toMatch(/startTapFeed\(\s+appPush,/);
    expect(src('push/tap-feed.ts')).toMatch(/src\.initialTap\(\)/);
    expect(src('push/tap-feed.ts')).toMatch(/src\.onTap\(setPending\)/);
    const session = src('session.tsx');
    // Cleared by a log out only: a 401 or a cold start without a session keeps it for the sign-in.
    expect(session).toMatch(
      /if \(out\) \{\s+(\/\/[^\n]*\n\s+)*clearPendingNotice\(\);\s+signedOut\(\);/,
    );
    const signedOut = session.slice(
      session.indexOf('const signedOut'),
      session.indexOf('const reload'),
    );
    expect(signedOut).not.toMatch(/clearPendingNotice/);
    pend.clearPendingNotice();
    expect(pend.takePendingNotice()).toBeNull();
  });

  it('in front: a push refreshes the bell and still shows the banner', () => {
    expect(src('Home.tsx')).toMatch(/appPush\.onReceive\(askUnread\)/);
    expect(src('account/NotificationsScreen.tsx')).toMatch(/askRef\.current = ask;/);
    expect(src('push/provider.ts')).toMatch(/shouldShowBanner: true/);
  });

  it('session: sync runs after sign-in only when features.push', () => {
    // A brand login (owner 08-12-2026) never registers push: no store phone.
    expect(src('session.tsx')).toMatch(
      /if \(me\.features\.push && !brandSession\.current\) void syncPush\(\);/,
    );
  });
});
