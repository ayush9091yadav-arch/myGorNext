import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_APP_TOKEN_PREFIX, LEGACY_PUSH_CHANNEL, PUSH_CHANNELS } from '@mygronext/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rnMock } from './rn-shim';

// Plan 15 (Rulings 313, 315, 320, 324, 328): push on this phone. expo-notifications is mocked;
// no native call, no token leaves the test.
const N = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
const FIRM = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
const IOS_TOKEN = 'AB'.repeat(32);

const native = vi.hoisted(() => ({
  handler: null as null | { handleNotification: () => Promise<Record<string, boolean>> },
  tap: null as null | ((r: unknown) => void),
  receive: null as null | (() => void),
  status: { granted: false, status: 'undetermined', canAskAgain: true },
  calls: [] as string[],
}));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: (h: typeof native.handler) => {
    native.handler = h;
  },
  getPermissionsAsync: async () => {
    native.calls.push('getPermissions');
    return native.status;
  },
  requestPermissionsAsync: async () => {
    native.calls.push('request');
    return native.status;
  },
  setNotificationChannelAsync: async (id: string) => {
    native.calls.push(`channel:${id}`);
    return null;
  },
  deleteNotificationChannelAsync: async (id: string) => {
    native.calls.push(`delete:${id}`);
  },
  setBadgeCountAsync: async (n: number) => {
    native.calls.push(`badge:${n}`);
    return true;
  },
  unregisterForNotificationsAsync: async () => {
    native.calls.push('unregister');
  },
  getDevicePushTokenAsync: async () => {
    native.calls.push('token');
    return { type: 'ios', data: IOS_TOKEN };
  },
  addNotificationResponseReceivedListener: (cb: (r: unknown) => void) => {
    native.tap = cb;
    return { remove: () => (native.tap = null) };
  },
  addNotificationReceivedListener: (cb: () => void) => {
    native.receive = cb;
    return { remove: () => (native.receive = null) };
  },
  getLastNotificationResponseAsync: async () => null,
  clearLastNotificationResponseAsync: async () => undefined,
}));
vi.mock('react-native', () => rnMock());
const constants = vi.hoisted(() => ({
  extra: { apiBaseUrl: 'https://my.gronext.in', push: true },
}));
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return { version: '0.2.0', extra: constants.extra };
    },
  },
}));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'W',
  getItemAsync: async () => 'sid-1',
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

const push = await import('../src/push/push');
const provider = await import('../src/push/provider');
await import('../src/push/fake-provider');
await import('../src/push/pending');

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
let sent: Sent[] = [];
let mode: 'live' | 'fake' = 'live';
let serverOn = false;
beforeEach(() => {
  sent = [];
  mode = 'live';
  serverOn = false;
  native.calls = [];
  native.status = { granted: false, status: 'undetermined', canAskAgain: true };
  constants.extra = { apiBaseUrl: 'https://my.gronext.in', push: true };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const path = new URL(url).pathname.replace(/^\/v1/, '');
      sent.push({
        method,
        path,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      const data = { on: method === 'PUT' ? true : serverOn, mode, vapidPublicKey: null };
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const of = (method: string, path: string) =>
  sent.filter((s) => s.method === method && s.path === path);

describe('app push (plan 15)', () => {
  it('push: only src/push/provider.ts imports expo-notifications', () => {
    const src = join(import.meta.dirname, '../src');
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /expo-notifications/.test(readFileSync(join(src, f), 'utf8')));
    expect(users).toEqual([join('push', 'provider.ts')]);
  });

  it('push: nothing asks for permission until turnOn', async () => {
    await push.loadPush({ push: true });
    await push.syncPush();
    expect(native.calls).not.toContain('request');
    expect(native.calls).not.toContain('token');
    await push.turnOn();
    expect(native.calls).toContain('request');
  });

  it('push: turnOn asks, gets the token and PUTs it with the platform; a refusal answers blocked and PUTs nothing', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    expect(await push.turnOn()).toBe('on');
    // iPhone: the APNs token as lowercase hex.
    expect(of('PUT', '/push/subscription').map((s) => s.body)).toEqual([
      { platform: 'ios', token: IOS_TOKEN.toLowerCase() },
    ]);
    sent = [];
    native.status = { granted: false, status: 'denied', canAskAgain: false };
    expect(await push.turnOn()).toBe('blocked');
    expect(of('PUT', '/push/subscription')).toEqual([]);
    expect((await push.loadPush({ push: true })).state).toBe('blocked');
    expect(await push.canAskAgain('live')).toBe(false);
  });

  it('push: hidden when features.push is false, and when the build cannot do push in live mode', async () => {
    expect((await push.loadPush({ push: false })).state).toBe('hidden');
    expect(sent).toEqual([]);
    constants.extra = {
      apiBaseUrl: 'https://my.gronext.in',
      push: false,
    } as typeof constants.extra;
    expect((await push.loadPush({ push: true })).state).toBe('hidden');
    serverOn = true;
    constants.extra = { apiBaseUrl: 'https://my.gronext.in', push: true };
    expect((await push.loadPush({ push: true })).state).toBe('on');
  });

  it('push: in fake mode the fake provider is used and no native call is made', async () => {
    mode = 'fake';
    constants.extra = {
      apiBaseUrl: 'https://my.gronext.in',
      push: false,
    } as typeof constants.extra;
    expect((await push.loadPush({ push: true })).state).toBe('off');
    expect(await push.turnOn()).toBe('on');
    const put = of('PUT', '/push/subscription')[0]?.body as { platform: string; token: string };
    expect(put.platform).toBe('ios');
    expect(put.token.startsWith(FAKE_APP_TOKEN_PREFIX)).toBe(true);
    expect(put.token).toMatch(/^[0-9a-f]{64}$/);
    await push.syncPush();
    expect(native.calls).toEqual([]);
  });

  it('push: sync sends the token when permission is already granted, none when it is not, and never asks', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    serverOn = true; // registered already: sync refreshes the token
    await push.syncPush();
    native.status = { granted: false, status: 'denied', canAskAgain: true };
    await push.syncPush();
    expect(of('POST', '/push/subscription/sync').map((s) => s.body)).toEqual([
      { platform: 'ios', token: IOS_TOKEN.toLowerCase() },
      { none: true },
    ]);
    expect(native.calls).not.toContain('request');
  });

  it('permission: Android 13 reports denied but can ask again (never asked): undetermined, so the switch is off, not blocked', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: true };
    expect(await provider.realProvider.permission()).toBe('undetermined');
    expect((await push.loadPush({ push: true })).state).toBe('off');
    expect(await push.canAskAgain('live')).toBe(true);
  });

  it('permission: denied and cannot ask again is denied: blocked, the card says Open Settings', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: false };
    expect(await provider.realProvider.permission()).toBe('denied');
    expect((await push.loadPush({ push: true })).state).toBe('blocked');
    expect(await push.canAskAgain('live')).toBe(false);
  });

  it('permission: granted but not registered (Android 12 and older never ask): sync registers silently, no prompt', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    expect(await provider.realProvider.permission()).toBe('granted');
    await push.syncPush();
    // owner 09-12-2026: no server row -> the phone is registered (PUT), not only synced
    expect(of('PUT', '/push/subscription').map((s) => s.body)).toEqual([
      { platform: 'ios', token: IOS_TOKEN.toLowerCase() },
    ]);
    expect(of('POST', '/push/subscription/sync')).toEqual([]);
    expect(native.calls).not.toContain('request');
  });

  it('permission: granted and registered: sync refreshes the token, no second registration', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    serverOn = true;
    await push.syncPush();
    expect(of('POST', '/push/subscription/sync').map((s) => s.body)).toEqual([
      { platform: 'ios', token: IOS_TOKEN.toLowerCase() },
    ]);
    expect(of('PUT', '/push/subscription')).toEqual([]);
  });

  it('permission: not granted: sync says none and never registers', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: true };
    await push.syncPush();
    expect(of('POST', '/push/subscription/sync').map((s) => s.body)).toEqual([{ none: true }]);
    expect(of('PUT', '/push/subscription')).toEqual([]);
  });

  it('log out: the phone forgets its own push token, with no call to the server (Ruling 541)', async () => {
    const before = sent.length;
    await push.forgetPushOnPhone();
    expect(native.calls).toContain('unregister');
    expect(sent.length).toBe(before);
  });

  it('log out: a failing unregister never throws', async () => {
    push.setRealProvider({
      ...provider.realProvider,
      forget: () => Promise.reject(new Error('boom')),
    });
    await expect(push.forgetPushOnPhone()).resolves.toBeUndefined();
    push.setRealProvider(null);
  });

  it('push: tap data that is not two UUIDs is ignored', () => {
    const got: unknown[] = [];
    const off = provider.realProvider.onTap((d) => got.push(d));
    const tap = (data: unknown) =>
      native.tap?.({ notification: { request: { content: { data } } } });
    tap({ n: N, firm: FIRM, aps: { alert: 'x' } });
    tap({ n: N, firm: 'nope' });
    tap({ n: 1, firm: FIRM });
    tap(null);
    tap('text');
    off();
    expect(got).toEqual([{ n: N, firm: FIRM }]);
    expect(native.tap).toBeNull();
  });

  it('push: an iPhone tap is read from trigger.payload, where iOS puts our fields (Ruling 543)', () => {
    // expo-notifications on iOS: content.data is only the payload's "body" object (we send none),
    // so it is null; the payload itself, with our `n` and `firm`, is under trigger.payload.
    const ios = (payload: unknown, data: unknown = null) => ({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'x',
          content: { title: 't', body: 'b', data },
          trigger: { type: 'push', class: 'UNPushNotificationTrigger', payload },
        },
      },
    });
    const aps = { alert: { title: 't', body: 'b' }, sound: 'default' };
    expect(provider.tapOf(ios({ aps, n: N, firm: FIRM }))).toEqual({ n: N, firm: FIRM });
    // Before the fix only content.data was read: every tap on an iPhone was ignored.
    expect(provider.tapData(ios({ aps, n: N, firm: FIRM }).notification.request.content.data)).toBe(
      null,
    );
    // Through the live listener, as the phone delivers it.
    const got: unknown[] = [];
    const off = provider.realProvider.onTap((d) => got.push(d));
    native.tap?.(ios({ aps, n: N, firm: FIRM }));
    native.tap?.(ios({ aps, n: N, firm: 'nope' }));
    native.tap?.(ios({ aps }));
    native.tap?.(ios(null));
    off();
    expect(got).toEqual([{ n: N, firm: FIRM }]);
    // content.data wins when it has both (Android, or an iOS payload that had a "body").
    const OTHER = '1b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2b';
    expect(provider.tapOf(ios({ aps, n: N, firm: OTHER }, { n: N, firm: FIRM }))).toEqual({
      n: N,
      firm: FIRM,
    });
  });

  it('push: an Android tap is read from the extras in content.data, or from the FCM message', () => {
    const android = (data: unknown, trigger: unknown) => ({
      notification: { request: { identifier: '0:1', content: { title: null, data }, trigger } },
    });
    const extras = {
      n: N,
      firm: FIRM,
      'google.message_id': '0:1',
      'google.sent_time': 1,
      from: '1',
    };
    expect(provider.tapOf(android(extras, { type: 'push', channelId: null }))).toEqual({
      n: N,
      firm: FIRM,
    });
    expect(
      provider.tapOf(
        android(null, { type: 'push', remoteMessage: { data: { n: N, firm: FIRM } } }),
      ),
    ).toEqual({ n: N, firm: FIRM });
    for (const bad of [null, undefined, 'x', 1, {}, { notification: null }, android(null, null)])
      expect(provider.tapOf(bad)).toBeNull();
  });

  it('push: a push in front shows the banner and sound (no badge) and calls the receive listener', async () => {
    expect(await native.handler?.handleNotification()).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
    const seen = vi.fn();
    const off = push.appPush.onReceive(seen);
    native.receive?.();
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('push: the pending notice is memory only and taken once', async () => {
    const p = await import('../src/push/pending');
    p.setPendingNotice({ n: N, firm: FIRM });
    expect(p.peekPendingNotice()).toEqual({ n: N, firm: FIRM });
    expect(p.takePendingNotice()).toEqual({ n: N, firm: FIRM });
    expect(p.takePendingNotice()).toBeNull();
  });
});

describe('Android channels (Rulings 323, 459)', () => {
  it('one channel per group, high for the four that matter, default for offers and launches; the old alerts channel is deleted', () => {
    const p = readFileSync(join(import.meta.dirname, '../src/push/provider.ts'), 'utf8');
    expect(p).toMatch(
      /for \(const c of PUSH_CHANNELS\)\s+await Notifications\.setNotificationChannelAsync\(c\.id/,
    );
    expect(p).toMatch(/deleteNotificationChannelAsync\(LEGACY_PUSH_CHANNEL\)/);
    expect(p).not.toMatch(/setNotificationChannelAsync\('alerts'/);
    expect(PUSH_CHANNELS.map((c) => [c.id, c.importance])).toEqual([
      ['documents', 'high'],
      ['payments', 'high'],
      ['deliveries', 'high'],
      ['orders', 'high'],
      ['offers', 'default'],
      ['launches', 'default'],
      ['schemes', 'high'],
    ]);
    expect(LEGACY_PUSH_CHANNEL).toBe('alerts');
  });
});

describe('App icon badge (Ruling 458)', () => {
  it('setAppBadge sets the count when push is on and granted, and does nothing otherwise; never throws', async () => {
    native.status = { granted: false, status: 'denied', canAskAgain: false };
    await push.setAppBadge(5);
    expect(native.calls.some((c) => c.startsWith('badge:'))).toBe(false);
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    await push.setAppBadge(5);
    await push.setAppBadge(0);
    await push.setAppBadge(99);
    expect(native.calls.filter((c) => c.startsWith('badge:'))).toEqual([
      'badge:5',
      'badge:0',
      'badge:99',
    ]);
    // A build without push (extra.push off) does nothing, even when granted.
    constants.extra = { apiBaseUrl: 'https://my.gronext.in', push: false } as never;
    native.calls = [];
    await push.setAppBadge(7);
    expect(native.calls).toEqual([]);
  });

  it('a failing native call is swallowed', async () => {
    native.status = { granted: true, status: 'granted', canAskAgain: true };
    const bad = { ...provider.realProvider, setBadge: () => Promise.reject(new Error('boom')) };
    push.setRealProvider(bad);
    try {
      await expect(push.setAppBadge(3)).resolves.toBeUndefined();
    } finally {
      push.setRealProvider(null);
    }
  });

  it('the fake provider sets no badge', async () => {
    const { fakeProvider } = await import('../src/push/fake-provider');
    await expect(fakeProvider().setBadge(4)).resolves.toBeUndefined();
    expect(native.calls).toEqual([]);
  });

  it('the bell hook sets the badge wherever the count is known; log out sets 0; the fake provider and a foreground push do nothing', () => {
    const s = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8');
    const bell = s('account/NotificationsScreen.tsx');
    expect(bell).toMatch(/setNState\(v\);\s+void setAppBadge\(v\);/);
    expect(bell).toMatch(/\(x\) => live && setN\(x\.data\.unread\)/);
    expect(bell).toMatch(/return \[n, setN, askNow\]/);
    expect(s('session.tsx')).toMatch(/void setAppBadge\(0\);/);
    expect(s('push/provider.ts')).toMatch(/shouldSetBadge: false/);
  });
});
