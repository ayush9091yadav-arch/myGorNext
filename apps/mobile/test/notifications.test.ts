import { readFileSync } from 'node:fs';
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
    expect(screen).toMatch(
      /\{\(messages \|\| push\) && <MessageSettings messages=\{messages\} push=\{push\} \/>\}/,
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
const view = (o: Partial<Parameters<typeof sw.PushSwitchView>[0]> = {}) =>
  render(sw.PushSwitchView, {
    on: false,
    busy: false,
    note: null,
    showSettings: false,
    onToggle: vi.fn(),
    onOpenSettings: vi.fn(),
    ...o,
  });

describe('Show amounts in notifications (Ruling 457)', () => {
  it('the switch carries the label and the hint, is off by default and reports a change', async () => {
    const ms = await import('../src/account/MessageSettings');
    const onChange = vi.fn();
    const v = render(ms.AmountsSwitch, { value: false, onChange });
    expect(textOf(v)).toContain('Show amounts in notifications');
    expect(textOf(v)).toContain(
      'Off: a notification names only the document. On an iPhone, Settings › Notifications › Show Previews › When Unlocked keeps notifications off the locked screen.',
    );
    const sw1 = all(v).find((e) => e.props['accessibilityRole'] === 'switch');
    expect(sw1?.props['value']).toBe(false);
    (sw1?.props['onValueChange'] as (v: boolean) => void)(true);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('the screen shows it only while the answer carries amounts, and saves it only then', () => {
    const settings = src('account/MessageSettings.tsx');
    expect(settings).toMatch(/setAmounts\(x\.data\.amounts \?\? null\)/);
    expect(settings).toMatch(
      /\{amounts !== null && <AmountsSwitch value=\{amounts\} onChange=\{setAmounts\} \/>\}/,
    );
    expect(settings).toMatch(/\.\.\.\(amounts !== null && \{ amounts \}\)/);
  });
});

describe('Alerts on the phone (plan 15)', () => {
  it('alerts: no switch, no settings and no call when neither messages nor push is offered', async () => {
    const home = src('Home.tsx');
    expect(home).toMatch(/push=\{me\.features\.push\}/);
    const screen = src('account/NotificationsScreen.tsx');
    expect(screen).toMatch(/\{\(messages \|\| push\) && <MessageSettings/);
    // The switch's own read makes no call while push is not offered.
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

  it('alerts: with push only the switch and groups show and WhatsApp is not named', () => {
    const settings = src('account/MessageSettings.tsx');
    expect(settings).toMatch(/<SectionHeader title="Alerts" \/>/);
    expect(settings).toMatch(/\{push && <PushSwitch features=\{PUSH_ON\} \/>\}/);
    expect(settings).toMatch(/Tell me about/);
    // The only WhatsApp words sit inside `{messages && (...)}`.
    const at = settings.indexOf('WhatsApp message for');
    expect(at).toBeGreaterThan(0);
    expect(settings.lastIndexOf('{messages && (', at)).toBeGreaterThan(
      settings.lastIndexOf(')}', at),
    );
    expect((settings.match(/WhatsApp/g) ?? []).length).toBe(2); // the comment and the paragraph
    expect(textOf(view())).not.toMatch(/whatsapp/i);
  });

  it('push switch: on asks once and shows on; a refusal shows the phone-settings line and the Open settings button only when it cannot ask again', () => {
    const onToggle = vi.fn();
    const off = all(view({ onToggle }));
    const sw1 = off.find((e) => e.props['accessibilityRole'] === 'switch');
    expect(sw1?.props['accessibilityLabel']).toBe('Notifications on this phone');
    expect(sw1?.props['value']).toBe(false);
    (sw1?.props['onValueChange'] as (v: boolean) => void)(true);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(
      all(view({ on: true })).find((e) => e.props['accessibilityRole'] === 'switch')?.props[
        'value'
      ],
    ).toBe(true);
    const busy = all(view({ busy: true })).find((e) => e.props['accessibilityRole'] === 'switch');
    expect(busy?.props['disabled']).toBe(true);
    const blockedAsk = textOf(view({ note: 'blocked', showSettings: false }));
    expect(blockedAsk).toContain("Notifications are off for myGroNext in your phone's settings.");
    expect(blockedAsk).not.toContain('Open settings');
    const onOpenSettings = vi.fn();
    const blocked = all(view({ note: 'blocked', showSettings: true, onOpenSettings }));
    const btn = blocked.find((e) => e.props['accessibilityRole'] === 'button');
    expect(textOf(btn)).toBe('Open settings');
    (btn?.props['onPress'] as () => void)();
    expect(onOpenSettings).toHaveBeenCalled();
    const failed = all(view({ note: 'failed' })).find(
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
    expect(home).toMatch(/if \(act === 'switch'\) \{\s+void switchRef\.current\(d\.firm\)/);
    // The pending notice is only peeked before the switch, so it survives the remount.
    expect(home.indexOf('peekPendingNotice()')).toBeLessThan(home.indexOf('takePendingNotice()'));
  });

  it('tap: a notice of a firm that is not mine, or one that is gone, opens the list', () => {
    expect(pend.noticeAction({ n: N1, firm: FX }, meOf([FA, FB]))).toBe('list');
    expect(ns.noticeToOpen([note(1)], N1.replace('1', '9'))).toBeNull();
    expect(ns.noticeToOpen([note(1)], null)).toBeNull();
    expect(src('Home.tsx')).toMatch(/setOpenNotice\(act === 'open' \? d\.n : null\);/);
  });

  it('tap: signed out, the notice opens after the sign-in; log out forgets it', () => {
    pend.setPendingNotice({ n: N1, firm: FA });
    // Nothing takes it until the signed-in Home mounts and handles it.
    expect(pend.peekPendingNotice()).toEqual({ n: N1, firm: FA });
    expect(src('Home.tsx')).toMatch(
      /useEffect\(\(\) => \{\s+handleNotice\(\);\s+return onPendingNotice\(handleNotice\);/,
    );
    expect(src('App.tsx')).toMatch(/appPush\.initialTap\(\)/);
    expect(src('App.tsx')).toMatch(/return appPush\.onTap\(setPendingNotice\);/);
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

  it('in front: a push refreshes the bell and shows nothing', () => {
    expect(src('Home.tsx')).toMatch(/appPush\.onReceive\(askUnread\)/);
    expect(src('account/NotificationsScreen.tsx')).toMatch(/askRef\.current = ask;/);
    expect(src('push/provider.ts')).toMatch(/shouldShowBanner: false/);
  });

  it('session: sync runs after sign-in only when features.push', () => {
    expect(src('session.tsx')).toMatch(/if \(me\.features\.push\) void syncPush\(\);/);
  });
});
