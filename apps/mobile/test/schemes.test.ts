import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NEW_NOTIFICATIONS_MIN_APP_VERSION,
  appVersionBelow,
  type SchemeCard,
  type SchemePopup,
} from '@mygronext/shared';
import { flatten, rnMock } from './rn-shim';
import { t } from '@mygronext/ui';

// GroNext Schemes on the phone (owner 04-12-2026). Every code and figure is synthetic.

// Some Expo modules read React Native's dev flag when they load.
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});

vi.mock('react-native', () => ({
  ...rnMock(),
  ScrollView: 'ScrollView',
  Modal: 'Modal',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
  Rect: 'Rect',
  Circle: 'Circle',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  Stop: 'Stop',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

// The PDF control is tested in pdf.test.ts; here it is a plain host element.
vi.mock('../src/account/PdfButton', () => ({ PdfButton: 'PdfButton' }));

const store = vi.hoisted(() => ({ map: new Map<string, string>() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async (k: string) => store.map.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store.map.set(k, v),
  deleteItemAsync: async (k: string) => void store.map.delete(k),
}));
const native = vi.hoisted(() => ({
  status: { granted: false, status: 'undetermined', canAskAgain: true },
  calls: [] as string[],
}));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: () => undefined,
  getPermissionsAsync: async () => native.status,
  requestPermissionsAsync: async () => {
    native.calls.push('request');
    return (native.status = { granted: true, status: 'granted', canAskAgain: true });
  },
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setBadgeCountAsync: async () => true,
  getDevicePushTokenAsync: async () => ({ type: 'ios', data: 'AB'.repeat(32) }),
  addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
  addNotificationReceivedListener: () => ({ remove: () => undefined }),
  getLastNotificationResponseAsync: async () => null,
}));
vi.mock('expo-constants', () => ({
  default: {
    expoConfig: { version: '1.0.2', extra: { apiBaseUrl: 'https://my.gronext.in', push: true } },
  },
}));

const sc = await import('../src/schemes/SchemesScreen');
const sd = await import('../src/schemes/SchemeDetail');
const prompts = await import('../src/prompts/AppOpenPrompts');
const askSchedule = await import('../src/push/ask-schedule');
const push = await import('../src/push/push');
const photos = await import('../src/schemes/SchemePhotos');
const hintsMod = await import('../src/schemes/Hints');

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
const textOf = (n: unknown): string =>
  Array.isArray(n)
    ? n.map(textOf).join('')
    : typeof n === 'string' || typeof n === 'number'
      ? String(n)
      : n && typeof n === 'object' && 'props' in n
        ? textOf((n as El).props.children)
        : '';
const render = (c: unknown, props: object): unknown =>
  expand(createElement(c as never, props as never) as ReactElement);
const src = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');

const card = (o: Partial<SchemeCard> = {}): SchemeCard => ({
  code: 'SCH-A',
  title: 'LED TV: buy 6, get 1 free',
  kind: 'buy_x_get_y',
  status: 'active',
  brand: null,
  category: 'CE',
  validFrom: '2026-11-19',
  validTo: '2026-12-19',
  daysLeft: 15,
  headline: 'Buy 6, get 1 free',
  progress: {
    units: 14,
    value: 812000,
    blocksDone: 2,
    blocksWaitingChoice: 1,
    currentSlab: 1,
    fraction: 0.3333,
    nextGapUnits: 4,
    nextGapValue: null,
    gapText: 'Add 4 more for 1 free',
    earnedAmount: 12000,
    onHoldAmount: 0,
    adjustedAmount: 0,
    rewardChoice: null,
    rewardText: 'Reward: to be confirmed by GroNext team',
    settled: false,
    updatedAt: '2026-12-04T06:00:00.000Z',
  },
  ...o,
});

describe('a scheme card', () => {
  it('carries the title, the bar, the next step, earned, the reward status and the days left', () => {
    const onOpen = vi.fn();
    const tree = render(sc.SchemeCardRow, { card: card(), onOpen });
    const text = textOf(tree);
    for (const w of [
      'LED TV: buy 6, get 1 free',
      'Buy 6, get 1 free',
      'Add 4 more for 1 free',
      // H3 (UX review 09-12-2026): an estimate until GroNext confirms it
      'Estimated ₹12,000 (to be confirmed by GroNext team)',
      'Valid till 19-12-2026',
      '15 days left',
    ])
      expect(text).toContain(w);
    const bar = all(tree).find((e) => e.props['accessibilityRole'] === 'progressbar');
    expect(bar?.props['accessibilityValue']).toEqual({ min: 0, max: 100, now: 33 });
    const row = all(tree).find((e) => e.type === 'Pressable');
    (row?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith('SCH-A');
    expect(text).not.toMatch(/\bnlc\b|\bstock\b|credit limit|\bfirm\b|portal/i);
  });

  it('price support has no bar and reads "Special support ₹1,000 / unit"; a paused one shows a pill', () => {
    const base = card();
    const sup = render(sc.SchemeCardRow, {
      card: card({
        kind: 'price_support',
        headline: 'Special support ₹1,000 / unit',
        progress: {
          ...base.progress,
          fraction: null,
          gapText: null,
          rewardText: null,
          earnedAmount: 0,
        },
      }),
      onOpen: vi.fn(),
    });
    expect(textOf(sup)).toContain('Special support ₹1,000 / unit');
    expect(all(sup).some((e) => e.props['accessibilityRole'] === 'progressbar')).toBe(false);
    const paused = render(sc.SchemeCardRow, { card: card({ status: 'paused' }), onOpen: vi.fn() });
    expect(textOf(paused)).toContain('Paused');
    expect(all(paused).some((e) => e.props['accessibilityRole'] === 'progressbar')).toBe(false);
  });

  it('the tracking is a timeline by day, newest first; every effect named, returns in red with a minus', () => {
    const line = (o: object) => ({
      date: '2026-12-02',
      doc: 'IN 20088',
      units: 3,
      amount: null,
      effect: 'counted',
      effectLabel: 'Counted',
      ...o,
    });
    const tree = render(sd.Timeline, {
      lines: [
        line({}),
        line({
          date: '2026-12-03',
          doc: 'CN 77',
          units: 0,
          amount: 4000,
          effect: 'adjusted',
          effectLabel: 'Adjusted for return',
        }),
        line({ doc: 'GR 3012', units: 1, effect: 'returned', effectLabel: 'Returned' }),
      ],
    });
    const heads = all(tree).filter((e) => e.props['accessibilityRole'] === 'header');
    expect(heads.map((e) => textOf(e))).toEqual(['03-12-2026', '02-12-2026']);
    const rows = all(tree).filter((e) => e.props['accessible'] === true);
    expect(rows.map((e) => e.props['accessibilityLabel'])).toEqual([
      '03-12-2026, CN 77, Adjusted for return, ₹4,000',
      '02-12-2026, IN 20088, Counted, +3 units',
      '02-12-2026, GR 3012, Returned, -1 unit',
    ]);
    expect(textOf(rows[0])).toContain('−₹4,000');
    expect(textOf(rows[2])).toContain('-1 unit');
    expect(textOf(render(sd.Timeline, { lines: [] }))).toContain('Nothing counted yet');
  });
  it('Home: nothing without schemes or for a role that may not see them; three at most otherwise', () => {
    // hooks keep HomeSchemes a leaf here; the rules are checked on its source and the shared helper
    const code = src('schemes/SchemesScreen.tsx');
    expect(code).toMatch(
      /useAccountQuery\(may \? '\/schemes\?tab=active' : null, SchemesResponse\)/,
    );
    expect(code).toMatch(/if \(!may \|\| cards\.length === 0\) return null;/);
    expect(code).toMatch(/homeSchemes\(q\.data\.schemes\)/);
  });

  it("Home's compact card (owner 11-12-2026; second pass: name and next step in up to 2 lines): slim bar with the count, one next-step line, the tag; no estimate", () => {
    const onOpen = vi.fn();
    const tree = render(sc.SchemeMiniCard, { card: card(), onOpen });
    const text = textOf(tree);
    for (const w of [
      'LED TV: buy 6, get 1 free',
      '14 / 18',
      'Add 4 more for 1 free',
      '15 days left',
    ])
      expect(text).toContain(w);
    expect(text).not.toMatch(/Estimated|to be confirmed|Reach the target|Valid till/);
    const title = all(tree).find(
      (e) => e.type === 'Text' && textOf(e) === 'LED TV: buy 6, get 1 free',
    );
    expect(title?.props['numberOfLines']).toBe(2);
    const next = all(tree).find((e) => e.type === 'Text' && textOf(e) === 'Add 4 more for 1 free');
    expect(next?.props['numberOfLines']).toBe(2);
    const bar = all(tree).find((e) => e.props['accessibilityRole'] === 'progressbar');
    expect(flatten(bar?.props['style'] as never)['height']).toBe(4);
    (all(tree).find((e) => e.type === 'Pressable')?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith('SCH-A');
    // red only on the last day
    const last = render(sc.SchemeMiniCard, { card: card({ daysLeft: 0 }), onOpen });
    const tag = all(last).find((e) => e.type === 'Text' && textOf(e) === 'Last day');
    expect(flatten(tag?.props['style'] as never)['color']).toBe(t.red700);
    const soon = render(sc.SchemeMiniCard, { card: card({ daysLeft: 2 }), onOpen });
    const tag2 = all(soon).find((e) => e.type === 'Text' && textOf(e) === '2 days left');
    expect(flatten(tag2?.props['style'] as never)['color']).not.toBe(t.red700);
    // Home uses the compact cards in a sideways row
    expect(src('schemes/SchemesScreen.tsx')).toMatch(
      /<ScrollView\s+horizontal[\s\S]{0,300}<SchemeMiniCard[^>]*width=\{row\.width\}/,
    );
  });
});

describe('where Schemes sit (no fifth tab)', () => {
  it('the page is under You, opened from the You tile, the Home card, a chip, the cart, a notice and a pop-up', () => {
    const home = src('Home.tsx');
    expect(home).toMatch(/setPage\('schemes'\);\s+setTab\('account'\);/);
    expect(home).toMatch(/scheme=\{pages\.includes\('schemes'\) \? openScheme : undefined\}/);
    expect(home).toMatch(/openScheme=\{pages\.includes\('schemes'\) \? openScheme : undefined\}/);
    expect(home).toMatch(/onScheme=\{pages\.includes\('schemes'\) \? openScheme : undefined\}/);
    expect(home).toMatch(/<AppOpenPrompts me=\{me\} onScheme=\{openScheme\} \/>/);
    expect(src('account/model.ts')).toMatch(/tabsFor/);
    const tabs = readFileSync(join(import.meta.dirname, '../src/account/model.ts'), 'utf8');
    expect(tabs).toMatch(/\['home', 'shop', 'cart', 'account'\]/);
  });

  it('a notice of kind scheme or broadcast opens Home, a product, a brand store, a scheme or a letter', () => {
    const home = src('Home.tsx');
    expect(home).toMatch(/noticeDestination\(l, \{/);
    expect(home).toMatch(/if \(d\.to === 'scheme'\) openScheme\(d\.code\);/);
    expect(home).toMatch(/openShop\(\{ name: 'brand', slug: d\.slug \}\)/);
    expect(home).toMatch(/else if \(l\.page === 'letter'\) openLetter\(l\.id\);/);
    // a tapped push opens its notice by id, so the same list link decides where it goes
    expect(home).toMatch(/setOpenNotice\(n\);\s+openNotifications\(\);/);
    expect(src('push/pending.ts')).toMatch(/deps\.open\(act === 'open' \? d\.n : null\);/);
  });

  it('the cart and the product page carry the scheme line from the Schemes API', () => {
    expect(src('ordering/CartScreen.tsx')).toMatch(/<CartSchemeBanner/);
    expect(src('shop/ProductScreen.tsx')).toMatch(/<ProductSchemes id=\{p\.id\} role=\{role\}/);
    const hints = src('schemes/Hints.tsx');
    expect(hints).toMatch(/'\/schemes\/cart-hint', \{\}/);
    expect(hints).toMatch(/`\/schemes\/for-item\/\$\{id\}`/);
  });
});

describe('the product page lines (ruling 07-12-2026)', () => {
  const chip = (code: string, text: string) => ({
    code,
    title: `Scheme ${code}`,
    kind: 'price_support' as const,
    headline: text,
    chipText: text,
    fraction: null,
    daysLeft: 15,
  });
  it('two lines in the server order (biggest reward first) and "+1 more scheme" opening the list', () => {
    const onOpen = vi.fn();
    const tree = render(hintsMod.ProductSchemeLines, {
      chips: [
        chip('SCH-BIG', 'Special support ₹1,500 / unit'),
        chip('SCH-MID', 'Special support ₹400 / unit'),
        chip('SCH-LOW', 'Special support ₹100 / unit'),
      ],
      onOpen,
    });
    const text = textOf(tree);
    expect(text).toContain('₹1,500');
    expect(text).toContain('₹400');
    expect(text).not.toContain('₹100');
    const more = all(tree).find((e) => textOf(e) === '+1 more scheme' && e.props['onPress']);
    expect(more?.props['accessibilityRole']).toBe('link');
    (more!.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledWith(null);
  });
  it('two or fewer: no "more" line', () => {
    const tree = render(hintsMod.ProductSchemeLines, {
      chips: [chip('SCH-A', 'Special support ₹400 / unit')],
      onOpen: vi.fn(),
    });
    expect(textOf(tree)).not.toMatch(/more scheme/);
  });
});

describe('the pop-up (once per app open)', () => {
  const pop: SchemePopup = {
    id: 'SCH-A~m1',
    kind: 'milestone',
    schemeCode: 'SCH-A',
    schemeTitle: 'LED TV',
    title: 'Reward reached',
    body: 'LED TV. Reward: to be confirmed by GroNext team.',
    link: { page: 'scheme', code: 'SCH-A' },
  };

  it('the sheet has See scheme and Not now', () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const tree = render(prompts.SchemePopupView, { popup: pop, onOpen, onClose });
    expect(textOf(tree)).toContain('Reward reached');
    const btns = all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
    expect(btns.map((b) => textOf(b))).toEqual(['See scheme', 'Not now']);
    (btns[0]?.props['onPress'] as () => void)();
    (btns[1]?.props['onPress'] as () => void)();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asked once per open: the module gate is claimed before any call; dismissing marks it seen; the button opens the scheme', () => {
    const code = src('prompts/AppOpenPrompts.tsx');
    expect(code).toMatch(/const gate = createPopupGate\(\);/);
    expect(code).toMatch(/if \(!gate\.claim\(\)\) return;/);
    expect(code).toMatch(/popupSeenPath\(p\.id\)/);
    expect(code).toMatch(/onScheme\(popup\.link\.code\)/);
    // a firm switch remounts Home but the gate is module state, so it is never asked again
    expect(code.indexOf('gate.claim()')).toBeLessThan(code.indexOf("'/schemes/popups'"));
    expect(typeof prompts.resetPromptGate).toBe('function');
  });
});

describe('notification permission: asked once, on the first open (owner 04-12-2026)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    store.map.clear();
    native.status = { granted: false, status: 'undetermined', canAskAgain: true };
    native.calls = [];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      void url;
      return new Response(
        JSON.stringify({ data: { on: method === 'PUT', mode: 'live', vapidPublicKey: null } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('due on the first open: push offered, never shown, not registered, the system not asked yet', async () => {
    expect(await push.pushAskDue({ push: true })).toBe(true);
  });

  it('Android 13: denied but can ask again (never asked) is due, so the first open asks', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: true };
    expect(await push.pushAskDue({ push: true })).toBe(true);
  });

  it('never due where push is not offered (no call at all), when already on, or when the permission is already granted (sync registers it)', async () => {
    expect(await push.pushAskDue({ push: false })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await push.pushAskDue({ push: true }, false)).toBe(false);
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    expect(await push.pushAskDue({ push: true })).toBe(false);
  });

  it('due again after the phone said no (blocked): the ask now has an Open Settings button', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: false };
    expect(await push.pushAskDue({ push: true })).toBe(true);
  });

  it('once shown it is not due again for a day; after 5 Not now only every 7 days', async () => {
    const day = 86_400_000;
    expect(await push.pushAskDue({ push: true })).toBe(true);
    await push.markPushAsked();
    expect(JSON.parse(store.map.get('pask2') ?? '{}').count).toBe(0);
    expect(await push.pushAskDue({ push: true })).toBe(false);
    const last = JSON.parse(store.map.get('pask2') ?? '{}').last as number;
    expect(await push.pushAskDue({ push: true }, true, last + day - 1000)).toBe(false);
    expect(await push.pushAskDue({ push: true }, true, last + day + 1000)).toBe(true);
    for (let i = 0; i < 5; i++) await askSchedule.recordAskDismissed(last);
    expect(await push.pushAskDue({ push: true }, true, last + 6 * day)).toBe(false);
    expect(await push.pushAskDue({ push: true }, true, last + 7 * day + 1000)).toBe(true);
  });

  it('schedule rules are pure: 1 day, then 7 days after 5 dismissals; unreadable state is due', () => {
    const day = 86_400_000;
    expect(askSchedule.askScheduleDue({ last: 0, count: 0 }, day)).toBe(true);
    expect(askSchedule.askScheduleDue({ last: 1000, count: 4 }, 1000 + day - 1)).toBe(false);
    expect(askSchedule.askScheduleDue({ last: 1000, count: 5 }, 1000 + 6 * day)).toBe(false);
    expect(askSchedule.parseAskState('not json')).toEqual(askSchedule.EMPTY_ASK);
  });

  it('foreground re-sync registers a phone whose permission was granted in Settings, at most every 10 minutes', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    push.resetPushResync();
    await push.resyncPushOnForeground(1_000_000);
    await push.resyncPushOnForeground(1_000_000 + 60_000);
    // not registered yet: the phone is registered (PUT, owner 09-12-2026), once per 10 minutes
    const registers = () =>
      fetchMock.mock.calls.filter(
        (c) =>
          /\/push\/subscription(\/sync)?(\?|$)/.test(String(c[0])) &&
          ['PUT', 'POST'].includes(String((c[1] as RequestInit)?.method)),
      );
    expect(registers()).toHaveLength(1);
    expect((registers()[0]![1] as RequestInit).method).toBe('PUT');
    await push.resyncPushOnForeground(1_000_000 + 11 * 60_000);
    expect(registers()).toHaveLength(2);
  });

  it('Allow asks the system and registers the device with the existing turnOn', async () => {
    expect(await push.turnOn()).toBe('on');
    expect(native.calls).toContain('request');
    const put = fetchMock.mock.calls.find(
      (c) => (c[1] as RequestInit | undefined)?.method === 'PUT',
    );
    expect(put).toBeDefined();
    expect(JSON.parse(String((put?.[1] as RequestInit).body))).toEqual({
      platform: 'ios',
      token: 'ab'.repeat(32),
    });
  });

  it('the ask is one full screen: store name, three rows, yellow button, Not now and the cross; Allow calls back once', () => {
    const onAllow = vi.fn();
    const onLater = vi.fn();
    const props = {
      storeName: 'Digital World(Surat)',
      settings: false,
      busy: false,
      onAllow,
      onLater,
    };
    const tree = render(prompts.PushAskView, props);
    expect(textOf(tree)).toContain("Don't miss your orders and offers");
    expect(textOf(tree)).toContain('Turn on notifications for Digital World(Surat)');
    expect(textOf(tree)).toContain('Order approved, invoiced and delivered');
    expect(textOf(tree)).toContain('New offers and schemes the day they start');
    expect(textOf(tree)).toContain('Payments received and documents ready');
    const btns = all(tree).filter((e) => e.props['accessibilityRole'] === 'button');
    // the cross is "Not now" too
    expect(btns.map((b) => b.props['accessibilityLabel'] ?? textOf(b))).toEqual([
      'Not now',
      'Turn on notifications',
      'Not now',
    ]);
    (btns[1]?.props['onPress'] as () => void)();
    (btns[0]?.props['onPress'] as () => void)();
    (btns[2]?.props['onPress'] as () => void)();
    expect(onAllow).toHaveBeenCalledTimes(1);
    expect(onLater).toHaveBeenCalledTimes(2);
    expect(textOf(render(prompts.PushAskView, { ...props, settings: true }))).toContain(
      'Open Settings',
    );
    expect(
      all(render(prompts.PushAskView, { ...props, busy: true })).find(
        (e) =>
          e.props['accessibilityLabel'] === undefined && e.props['accessibilityRole'] === 'button',
      )?.props['disabled'],
    ).toBe(true);
  });

  it('the ask takes the open: the scheme pop-up is not asked in the same open; Settings and foreground re-check are wired', () => {
    const code = src('prompts/AppOpenPrompts.tsx');
    expect(code).toMatch(/promptPlan\(\{ pushAskDue: due, maySchemes: may \}\)/);
    expect(code).toMatch(/await markPushAsked\(\);\s+setSettings\(noMore\);\s+setAsk\(true\);/);
    expect(code).toMatch(/Linking\.openSettings\(\)/);
    expect(code).toMatch(/AppState\.addEventListener\('change'/);
    expect(code).toMatch(/reminderSessionOk\(me\)/);
    expect(code).toMatch(/void recordAskDismissed\(\)/);
    // the state is a small JSON in the keychain file only: no new storage, no new native module
    expect(src('auth/token-store.ts')).toMatch(/PUSH_ASK_STATE = 'pask2'/);
    expect(src('session.tsx')).toMatch(/resyncPushOnForeground\(\)/);
  });
});

describe('the app version for the over-the-air update (owner 04-12-2026)', () => {
  it('the version is at least 1.0.2, so the API serves the new notification kinds; the runtime is the native build’s', () => {
    const cfgSrc = readFileSync(join(import.meta.dirname, '../app.config.ts'), 'utf8');
    const version = /^\s*version: '(\d+\.\d+\.\d+)',$/m.exec(cfgSrc)?.[1] ?? '';
    expect(version).toBe('1.1.0');
    expect(appVersionBelow(version, NEW_NOTIFICATIONS_MIN_APP_VERSION)).toBe(false);
    expect(cfgSrc).toMatch(/runtimeVersion: NATIVE_RUNTIME_VERSION,/);
    expect(cfgSrc).toMatch(/NATIVE_RUNTIME_VERSION = '1\.1\.0'/);
    // expo-notifications (already in 1.0.1) is still the only push library
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies)).toContain('expo-notifications');
    expect(src('api/client.ts')).toMatch(/Constants\.expoConfig\?\.version/);
    expect(src('api/client.ts')).toMatch(/\[APP_VERSION_HEADER\]: APP_VERSION/);
  });
});

describe('the scheme screen v2 (owner 04-12-2026)', () => {
  const slab = (o: object = {}) => ({
    label: 'Buy 6, get 1 free',
    reward: '1 free LED TV or ₹12,000 credit note',
    fromUnits: null,
    toUnits: null,
    fromValue: null,
    supportPerUnit: null,
    blockSize: 6,
    freeUnits: 1,
    freeItemName: 'LED TV',
    rewardText: null,
    reached: false,
    ...o,
  });
  const detail = (o: object = {}) =>
    ({
      ...card(),
      terms: ['Counts by order date'],
      letterUrl: null,
      limit: { scope: 'none', units: null, counts: 'units' },
      slabs: [slab()],
      lines: [],
      items: { total: 0, page: 1, pageSize: 24, items: [] },
      ...o,
    }) as never;

  it('buy X get Y: six cells, two filled, the reward cell last, badges for rewards earned', () => {
    const tree = render(sd.Progress, { d: detail(), gap: 'Add 4 more for 1 free' });
    expect(textOf(tree)).toContain('Add 4 more for 1 free');
    const meter = all(tree).find((e) => e.props['accessibilityRole'] === 'progressbar');
    expect(meter?.props['accessibilityLabel']).toBe('This block');
    expect(meter?.props['accessibilityValue']).toEqual({
      min: 0,
      max: 6,
      now: 2,
      text: '2 of 6 units in this block. 2 rewards earned',
    });
    expect(textOf(tree)).toContain('2 of 6 in this block');
    expect(textOf(tree)).toContain('2 rewards earned');
  });

  it('target: the track with its value and the ladder, Reached and Next', () => {
    const d = detail({
      kind: 'target_slab',
      slabs: [
        slab({
          blockSize: null,
          freeUnits: null,
          fromUnits: 10,
          toUnits: 19,
          reward: '₹12,000 credit note',
          reached: true,
        }),
        slab({ blockSize: null, freeUnits: null, fromUnits: 20, reward: 'A trip' }),
      ],
      progress: { ...card().progress, units: 18, nextGapUnits: 2 },
    });
    const tree = render(sd.Progress, { d, gap: null });
    const track = all(tree).find((e) => e.props['accessibilityLabel'] === 'Slabs');
    expect(track?.props['accessibilityValue']).toEqual({
      min: 0,
      max: 100,
      now: 90,
      text: '18 units counted. 2 more units for A trip',
    });
    const rungs = all(tree)
      .filter((e) => e.props['accessible'] === true && e !== track)
      .map((e) => e.props['accessibilityLabel']);
    expect(rungs).toEqual(['10-19 units: ₹12,000 credit note, reached', '20+ units: A trip, next']);
  });

  it('a 50-slab ladder draws three readable marks on the track; the ladder lists all 50', () => {
    const slabs = Array.from({ length: 50 }, (_, i) =>
      slab({
        blockSize: null,
        freeUnits: null,
        fromUnits: i * 2 + 1,
        toUnits: i * 2 + 2,
        supportPerUnit: 100 + i * 20,
        reward: `Special support ₹${100 + i * 20} / unit`,
        reached: i < 19,
      }),
    );
    const d = detail({
      kind: 'price_support',
      slabs,
      progress: { ...card().progress, units: 37, nextGapUnits: 2 },
    });
    const tree = render(sd.Progress, { d, gap: null });
    const track = all(tree).find((e) => e.props['accessibilityLabel'] === 'Slabs')!;
    const marks = all(track).filter(
      (e) => typeof e.props.children === 'string' && /units?$/.test(e.props.children),
    );
    expect(marks.map((e) => e.props.children)).toEqual(['1 unit', '39 units', '99 units']);
    const rungs = all(tree).filter((e) => e.props['accessible'] === true && e !== track);
    expect(rungs).toHaveLength(50);
  });

  it('price support: the amount off every unit, on the bill only while active; paused says so', () => {
    const sup = (status: string) =>
      detail({
        kind: 'price_support',
        status,
        slabs: [slab({ blockSize: null, freeUnits: null, supportPerUnit: 1000 })],
      });
    const on = textOf(render(sd.Progress, { d: sup('active'), gap: null }));
    expect(on).toContain('₹1,000');
    expect(on).toContain('off every unit');
    expect(on).toContain('Already on your bill');
    const off = textOf(render(sd.Progress, { d: sup('paused'), gap: null }));
    expect(off).not.toContain('Already on your bill');
    expect(off).toContain('This scheme is paused.');
  });

  it('the screen: terms folded, the reward never chosen by the store, Shop scheme products while out of view', () => {
    const code = src('schemes/SchemeDetail.tsx');
    expect(code).toMatch(/useState\(false\);\n {2}if \(terms\.length === 0\) return null;/);
    expect(code).toMatch(/accessibilityState=\{\{ expanded: open \}\}/);
    expect(code).toMatch(/shoppable && !atItems && \(/);
    expect(code).toMatch(/SCHEME_PAGE_WORDS\.shopCta/);
    expect(code).not.toMatch(/\bchoose\b|\bfirm\b|portal|\bnlc\b/i);
    // one full-width page: no pane split
    expect(code).not.toMatch(/TWO_PANES|SplitView/);
  });
});

describe('scheme photos (06-12-2026)', () => {
  const ph = (n: number, caption: string | null = null) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    caption,
    w: 1200,
    h: 800,
  });
  const H = { Authorization: 'Bearer x' };
  const gallery = (list: ReturnType<typeof ph>[], index = 0, o: object = {}) =>
    render(photos.GalleryView, {
      photos: list,
      title: 'LED TV',
      index,
      width: 390,
      headers: H,
      onLayoutWidth: () => undefined,
      onPage: () => undefined,
      onOpen: () => undefined,
      onDot: () => undefined,
      ...o,
    });
  const uris = (tree: unknown) =>
    all(tree)
      .filter((e) => e.type === 'Image')
      .map((e) => (e.props['source'] as { uri: string }).uri);

  it('a thumbnail asks the scoped photo route with the session headers; nothing without a photo or a session', () => {
    const tree = render(photos.SchemeThumbView, { photo: ph(1), headers: H });
    const img = all(tree).find((e) => e.type === 'Image')!;
    expect(img.props['source']).toMatchObject({
      uri: 'https://my.gronext.in/v1/schemes/photos/00000000-0000-4000-8000-000000000001?size=thumb',
      headers: H,
    });
    expect(render(photos.SchemeThumbView, { photo: null, headers: H })).toBeNull();
    expect(render(photos.SchemeThumbView, { photo: undefined, headers: H })).toBeNull();
    expect(render(photos.SchemeThumbView, { photo: ph(1), headers: null })).toBeNull();
  });

  it('the gallery shows N photos, a dot for each, the caption of the current one; a tap opens it', () => {
    const open = vi.fn();
    const tree = gallery([ph(1, 'First'), ph(2, 'Second'), ph(3)], 1, { onOpen: open });
    expect(uris(tree)).toHaveLength(3);
    expect(uris(tree)[0]).toContain(
      '/v1/schemes/photos/00000000-0000-4000-8000-000000000001?size=full',
    );
    const tabs = all(tree).filter((e) => e.props['accessibilityRole'] === 'tab');
    expect(tabs.map((x) => x.props['accessibilityLabel'])).toEqual([
      'Photo 1 of 3',
      'Photo 2 of 3',
      'Photo 3 of 3',
    ]);
    expect(
      tabs.map((x) => (x.props['accessibilityState'] as { selected: boolean }).selected),
    ).toEqual([false, true, false]);
    expect(textOf(tree)).toBe('Second');
    const pics = all(tree).filter((e) => e.props['accessibilityRole'] === 'imagebutton');
    expect(pics).toHaveLength(3);
    (pics[2]?.props['onPress'] as () => void)();
    expect(open).toHaveBeenCalledWith(2);
  });

  it('one photo: no dots; with a caption it sits under the photo; no photos: nothing at all', () => {
    const one = gallery([ph(1, 'Winter poster')]);
    expect(all(one).filter((e) => e.props['accessibilityRole'] === 'tab')).toHaveLength(0);
    expect(textOf(one)).toBe('Winter poster');
    expect(textOf(gallery([ph(1)]))).toBe('');
    expect(gallery([])).toBeNull();
  });

  it('a list card with photos carries a thumbnail; Home asks for the first photo across the top; none: no picture', () => {
    const open = () => undefined;
    const raw = (c: SchemeCard, photo?: 'thumb' | 'top') =>
      all(sc.SchemeCardRow({ card: c, onOpen: open, ...(photo ? { photo } : {}) })).filter(
        (e) => e.type === photos.SchemeThumb,
      );
    const withPhotos = card({ photos: [ph(1), ph(2)] });
    const list = raw(withPhotos);
    expect(list).toHaveLength(1);
    expect(list[0]?.props['size']).toBe('thumb');
    expect((list[0]?.props['photo'] as { id: string }).id).toBe(ph(1).id);
    expect(raw(withPhotos, 'top')[0]?.props['size']).toBe('full');
    expect(raw(card())).toHaveLength(0);
    expect(raw(card({ photos: [] }), 'top')).toHaveLength(0);
  });

  it('the pop-up shows the first photo in place of the icon; without one the icon stays', () => {
    const base: SchemePopup = {
      id: 'SCH-A~m1',
      kind: 'milestone',
      schemeCode: 'SCH-A',
      schemeTitle: 'LED TV',
      title: 'Reward reached',
      body: 'LED TV.',
      link: { page: 'scheme', code: 'SCH-A' },
    };
    const call = (p: SchemePopup) =>
      all(prompts.SchemePopupView({ popup: p, onOpen: () => undefined, onClose: () => undefined }));
    expect(
      call({ ...base, photo: ph(1) }).filter((e) => e.type === photos.SchemeThumb),
    ).toHaveLength(1);
    expect(call(base).filter((e) => e.type === photos.SchemeThumb)).toHaveLength(0);
    expect(
      call({ ...base, photo: null }).filter((e) => e.type === photos.SchemeThumb),
    ).toHaveLength(0);
  });

  it('the scheme page puts the gallery above the title band, and the viewer has a close button and a pinch', () => {
    const code = src('schemes/SchemeDetail.tsx');
    expect(code.indexOf('<SchemeGallery')).toBeGreaterThan(0);
    expect(code.indexOf('<SchemeGallery')).toBeLessThan(code.indexOf('<Band style={m.band}>'));
    const v = src('schemes/SchemePhotos.tsx');
    expect(v).toMatch(/accessibilityLabel="Close photo"/);
    expect(v).toMatch(/touchDist\(ts\)/);
    expect(v).toMatch(/MAX_ZOOM/);
  });
});
