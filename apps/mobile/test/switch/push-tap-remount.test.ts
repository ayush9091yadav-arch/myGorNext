/**
 * Ruling 543: a tapped push for another store of mine, across a real store switch and remount.
 *
 * Nothing of the app's own chain is faked here: the real notification provider (tap parsing, live
 * event, "last tapped" read), the real tap feed, the real pending notice, the real API client and
 * switch, and the real SessionProvider rendered with react-dom in a jsdom window. A small Home
 * stands in for Home.tsx and does what it does with a tapped notice: it is keyed by
 * `${epoch}-${firm.id}`, runs `routeNotice` on mount and on a tap, and switches through the
 * session. Only the phone's native notification module and the server are stand-ins:
 * - the native module hands JS a tapped response in the exact shape each system gives it;
 * - the server rotates the bearer on a switch (the old one stops at once), answers a replaced
 *   bearer `401 session_rotated`, and answers the same switch again when asked with the old one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const ROOT = new URL('../../../../node_modules/.pnpm', import.meta.url).pathname;
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const N = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
const NAME: Record<string, string> = { [A]: 'Store A', [B]: 'Store B', [C]: 'Store C' };

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async (n = 12) => {
  for (let i = 0; i < n; i++) await tick();
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What the phone's notification module gives JS for a tapped push of ours (docs/push-contract.md). */
const tapped = {
  // iPhone: `content.data` is only the payload's "body" object, which our APNs payload does not
  // have; the whole payload is under `trigger.payload` (expo-notifications NotificationRecords.swift).
  ios: (n: string, firm: string) => ({
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: 1,
      request: {
        identifier: 'x',
        content: { title: 't', subtitle: null, body: 'b', data: null, sound: 'default' },
        trigger: {
          type: 'push',
          class: 'UNPushNotificationTrigger',
          payload: { aps: { alert: { title: 't', body: 'b' }, sound: 'default' }, n, firm },
        },
      },
    },
  }),
  // Android, tapped in the tray: `content.data` is the launch intent's extras.
  android: (n: string, firm: string) => ({
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: 1,
      request: {
        identifier: '0:1',
        content: {
          title: null,
          body: null,
          data: { n, firm, 'google.message_id': '0:1', 'google.sent_time': 1, from: '1' },
        },
        trigger: { type: 'push', channelId: null },
      },
    },
  }),
};

// ---- the phone's native notification module ----
const native = {
  last: null as unknown,
  listeners: new Set<(r: unknown) => void>(),
  /** The user taps a push; `live` false: the live event is lost (the app was asleep or dead). */
  tap(r: unknown, live = true) {
    native.last = r;
    if (live) for (const l of [...native.listeners]) l(r);
  },
};

// ---- the server ----
const srv = {
  live: new Map<string, string>(), // bearer -> firm
  replaced: new Map<string, string>(), // old bearer -> the bearer that replaced it
  n: 0,
  log: [] as string[],
  /** Holds an answer back (the request is processed on arrival, as on a real server). */
  delay: null as null | ((path: string, bearer: string) => Promise<void> | null),
  /** The answer is lost on its way back (processed, never received). */
  lose: null as null | ((path: string) => boolean),
};
function successor(bearer: string): string | null {
  let b = bearer;
  for (let i = 0; i < 8; i++) {
    const next = srv.replaced.get(b);
    if (next === undefined) return null;
    if (srv.live.has(next)) return next;
    b = next;
  }
  return null;
}
const rotatedOrEnded = (bearer: string) =>
  json(401, {
    error: {
      code: successor(bearer) === null ? 'unauthenticated' : 'session_rotated',
      message: 'm',
      requestId: 'r',
    },
  });
const meOf = (firm: string) => ({
  displayName: 'Owner',
  mobileLast4: '0000',
  firm: { id: firm, name: NAME[firm], code: 'C' },
  role: 'owner',
  firms: [A, B, C].map((id) => ({ id, name: NAME[id], role: 'owner' })),
  newDevice: null,
  features: { deliveries: false, push: false },
});
function rotate(from: string, firm: string): string {
  const next = `T${(srv.n += 1)}`;
  srv.live.delete(from);
  srv.live.set(next, firm);
  return next;
}
async function server(url: string, init: RequestInit): Promise<Response> {
  const path = new URL(url).pathname.replace('/v1', '');
  const bearer = (new Headers(init.headers).get('authorization') ?? '').replace('Bearer ', '');
  srv.log.push(`${init.method ?? 'GET'} ${path} ${bearer || '-'}`);
  let res: Response;
  if (path === '/me/firm') {
    const { firmId } = JSON.parse(String(init.body)) as { firmId: string };
    const next = successor(bearer);
    if (srv.live.has(bearer)) {
      const token = rotate(bearer, firmId);
      srv.replaced.set(bearer, token);
      res = json(200, { firm: { id: firmId, name: NAME[firmId] }, role: 'owner', token });
    } else if (next !== null && srv.live.get(next) === firmId) {
      // The same switch asked again with the bearer it replaced: answered once more.
      const token = rotate(next, firmId);
      srv.replaced.set(next, token);
      res = json(200, { firm: { id: firmId, name: NAME[firmId] }, role: 'owner', token });
    } else res = rotatedOrEnded(bearer);
  } else if (!srv.live.has(bearer)) res = rotatedOrEnded(bearer);
  else if (path === '/me') res = json(200, meOf(srv.live.get(bearer) as string));
  else res = json(200, { data: { unread: 0 }, asOf: '2026-12-09T09:00:00.000Z' });
  await srv.delay?.(path, bearer);
  if (srv.lose?.(path)) throw new TypeError('Network request failed');
  return res;
}

// ---- the app ----
type Snap = { status: string; firm?: string };
const app = {
  seen: { status: 'none' } as Snap,
  everSignedOut: false,
  mounts: [] as string[],
  opened: [] as string[],
  secure: new Map<string, string>(),
  session: null as null | { switchFirm(id: string): Promise<boolean>; reload(): Promise<void> },
  front: null as null | (() => void),
  stop: () => undefined as void,
  client: null as null | typeof import('../../src/api/client'),
};

/** `saved`: the `/me` copy the phone keeps for this session (the encrypted offline file). */
async function start(saved?: string) {
  vi.resetModules();
  const { JSDOM } = await import(
    /* @vite-ignore */ `${ROOT}/jsdom@30.1.3_@noble+hashes@2.4.0/node_modules/jsdom/lib/api.js`
  );
  const dom = new JSDOM('<!doctype html><div id="r"></div>');
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  vi.doMock('react-native', () => ({
    Platform: { OS: 'ios' },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  }));
  vi.doMock('expo-constants', () => ({
    default: {
      expoConfig: { version: '1.0.2', extra: { apiBaseUrl: 'https://my.example', push: true } },
    },
  }));
  vi.doMock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
    setItemAsync: async (k: string, v: string) => void app.secure.set(k, v),
    getItemAsync: async (k: string) => app.secure.get(k) ?? null,
    deleteItemAsync: async (k: string) => void app.secure.delete(k),
  }));
  vi.doMock('expo-notifications', () => ({
    AndroidImportance: { HIGH: 4, DEFAULT: 3 },
    setNotificationHandler: () => undefined,
    getLastNotificationResponseAsync: async () => native.last,
    clearLastNotificationResponseAsync: async () => void (native.last = null),
    addNotificationResponseReceivedListener: (cb: (r: unknown) => void) => {
      native.listeners.add(cb);
      return { remove: () => native.listeners.delete(cb) };
    },
    addNotificationReceivedListener: () => ({ remove: () => undefined }),
  }));
  vi.doMock('../../src/account/pdf', () => ({ clearPdfs: () => undefined }));
  vi.doMock('../../src/account/forget-login', () => ({ forgetErasedLogin: async () => undefined }));
  vi.doMock('../../src/push/push', () => ({
    resyncPushOnForeground: async () => undefined,
    setAppBadge: async () => undefined,
    syncPush: async () => undefined,
  }));
  vi.doMock('../../src/push/device-info', () => ({ reportDeviceInfo: async () => undefined }));
  vi.doMock('../../src/usage', () => ({
    recordUsage: () => undefined,
    startUsageFlush: () => () => undefined,
    usage: { wipe: () => undefined, flush: async () => undefined },
  }));
  const React = await import('react');
  const { createRoot } = await import(
    /* @vite-ignore */ `${ROOT}/react-dom@19.3.0_react@19.3.0/node_modules/react-dom/client.js`
  );
  const { SessionProvider, useSession } = await import('../../src/session');
  const { realProvider } = await import('../../src/push/provider');
  const { startTapFeed } = await import('../../src/push/tap-feed');
  const pending = await import('../../src/push/pending');
  app.client = await import('../../src/api/client');
  pending.clearPendingNotice();
  if (saved !== undefined) {
    const { queryCache } = await import('../../src/offline/cache');
    queryCache.set('/me', { data: meOf(saved) });
  }

  // App.tsx: the tap feed, started once, outside the signed-in tree.
  app.stop = startTapFeed(
    realProvider,
    (cb) => ((app.front = cb), () => (app.front = null)),
    pending.setPendingNotice,
  );

  type MeLike = { firm: { id: string }; firms: { id: string }[] };
  // Home.tsx, as far as a tapped notice goes.
  function Home({ me }: { me: MeLike }) {
    const { switchFirm } = useSession();
    React.useEffect(() => {
      app.mounts.push(me.firm.id);
    }, [me.firm.id]);
    React.useEffect(() => {
      const run = () =>
        pending.routeNotice(me, {
          switchTo: (id) => switchFirm(id),
          open: (n) => app.opened.push(`${NAME[me.firm.id]}:${n ?? 'list'}`),
        });
      run();
      return pending.onPendingNotice(run);
    }, [me, switchFirm]);
    return null;
  }
  // App.tsx Root.
  function Root() {
    const s = useSession();
    app.session = s;
    app.seen =
      s.state.status === 'signed_in'
        ? { status: 'signed_in', firm: s.state.me.firm.id }
        : { status: s.state.status };
    if (s.state.status === 'signed_out') app.everSignedOut = true;
    if (s.state.status !== 'signed_in') return null;
    return React.createElement(Home, {
      key: `${s.epoch}-${s.state.me.firm.id}`,
      me: s.state.me,
    });
  }
  createRoot(dom.window.document.getElementById('r')).render(
    React.createElement(SessionProvider, null, React.createElement(Root)),
  );
  await flush();
}

/** Signed in on store A, with the bearer 'T0'. */
async function onStoreA() {
  srv.live.set('T0', A);
  app.secure.set('sid', 'T0');
  await start();
  expect(app.seen).toEqual({ status: 'signed_in', firm: A });
}
const switches = () => srv.log.filter((l) => l.startsWith('POST /me/firm'));
const bell = () =>
  (app.client as NonNullable<typeof app.client>)
    .apiGet('/notifications/count', z.unknown())
    .catch(() => undefined);

beforeEach(() => {
  native.last = null;
  native.listeners.clear();
  srv.live.clear();
  srv.replaced.clear();
  srv.n = 0;
  srv.log = [];
  srv.delay = null;
  srv.lose = null;
  app.seen = { status: 'none' };
  app.everSignedOut = false;
  app.mounts = [];
  app.opened = [];
  app.secure.clear();
  app.session = null;
  app.front = null;
  vi.stubGlobal('fetch', vi.fn(server));
});
afterEach(() => {
  app.stop();
  vi.unstubAllGlobals();
});

describe('a tapped push for another store of mine: switch, remount, open the notice once', () => {
  it.each(['ios', 'android'] as const)(
    '%s: on store A, a tap for store B switches to B and opens the notice there, once',
    async (os) => {
      await onStoreA();
      native.tap(tapped[os](N, B));
      await flush();
      expect(app.seen).toEqual({ status: 'signed_in', firm: B });
      expect(app.mounts).toEqual([A, B]); // the old Home is gone, a new Home is on store B
      expect(app.opened).toEqual([`Store B:${N}`]);
      expect(switches()).toHaveLength(1);
      expect(app.everSignedOut).toBe(false);
      app.front?.(); // back to the front later: the same tap is not read again
      await flush();
      expect(app.opened).toHaveLength(1);
      expect(switches()).toHaveLength(1);
    },
  );

  it('ios, the live event lost (app asleep): found when the app comes to the front, opened once', async () => {
    await onStoreA();
    native.tap(tapped.ios(N, B), false);
    await flush();
    expect(app.opened).toEqual([]);
    app.front?.();
    await flush();
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(app.opened).toEqual([`Store B:${N}`]);
  });

  it('ios, cold start: the tap that started the app switches and opens once the first Home is up', async () => {
    native.last = tapped.ios(N, B);
    await onStoreA().catch(() => undefined); // the first Home (store A) switches at once
    await flush();
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(app.mounts).toEqual([A, B]);
    expect(app.opened).toEqual([`Store B:${N}`]);
    expect(app.everSignedOut).toBe(false);
  });

  it('a tap for the open store opens it without a switch; a store that is not mine opens the list', async () => {
    await onStoreA();
    native.tap(tapped.ios(N, A));
    await flush();
    expect(app.opened).toEqual([`Store A:${N}`]);
    native.tap(
      tapped.ios('7f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f51', '00000000-0000-4000-8000-0000000000ff'),
    );
    await flush();
    expect(app.opened).toEqual([`Store A:${N}`, 'Store A:list']);
    expect(switches()).toHaveLength(0);
  });
});

describe("the switch races the app's other calls (the live log-out of 09-12-2026)", () => {
  it('a tap from the background: calls that go out as the app comes to the front never sign out', async () => {
    await onStoreA();
    // The switch's answer is slow to come back; the server has switched on arrival.
    let release = () => undefined as void;
    const held = new Promise<void>((ok) => (release = ok));
    srv.delay = (path) => (path === '/me/firm' ? held : null);
    const before = bell(); // already on its way with the old bearer when the tap lands
    native.tap(tapped.ios(N, B));
    await flush();
    const during = [bell(), bell()]; // the "app is in front" calls: bell count, push check
    await flush();
    // None of them left the phone with the old bearer after the switch went out.
    const afterSwitch = srv.log.slice(srv.log.findIndex((l) => l.startsWith('POST /me/firm')) + 1);
    expect(afterSwitch.filter((l) => l.endsWith(' T0'))).toEqual([]);
    expect(app.everSignedOut).toBe(false);
    release();
    await Promise.all([before, ...during]);
    await flush();
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(app.opened).toEqual([`Store B:${N}`]);
    expect(app.everSignedOut).toBe(false);
    expect(app.secure.get('sid')).toBe('T1');
    // The calls that waited were asked of store A: they are dropped, never sent as store B.
    expect(srv.log.filter((l) => l.startsWith('GET /notifications/count'))).toEqual([
      'GET /notifications/count T0',
    ]);
  });

  it('the Switch button: a call answered 401 for the old bearer before the switch answer lands does not sign out', async () => {
    await onStoreA();
    let release = () => undefined as void;
    const held = new Promise<void>((ok) => (release = ok));
    let slowBell = () => undefined as void;
    const bellHeld = new Promise<void>((ok) => (slowBell = ok));
    // The bell's request reaches the server after the switch did (so: 401), its answer comes first.
    srv.delay = (path) => (path === '/me/firm' ? held : null);
    const realFetch = server;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/notifications/count')) await bellHeld;
        return realFetch(url, init);
      }),
    );
    const late = bell(); // left the phone with T0, still on the way
    await flush();
    const sw = app.session?.switchFirm(B);
    await flush();
    slowBell(); // arrives after the server switched: 401 session_rotated, answered at once
    await flush();
    expect(srv.log).toContain('GET /notifications/count T0');
    expect(app.everSignedOut).toBe(false);
    expect(app.secure.get('sid')).toBe('T0'); // not deleted while the switch is still out
    release();
    expect(await sw).toBe(true);
    await late;
    await flush();
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(app.secure.get('sid')).toBe('T1');
    expect(app.everSignedOut).toBe(false);
  });

  it('the switch answer is lost on the way: the next call finds out, the switch is asked again, signed in on B', async () => {
    await onStoreA();
    srv.lose = (path) => path === '/me/firm';
    expect(await app.session?.switchFirm(B)).toBe(false); // "could not switch"; the server did
    srv.lose = null;
    await flush();
    expect(app.secure.get('sid')).toBe('T0'); // a bearer the server has already replaced
    await bell(); // any next call: 401 "replaced", not "ended"
    await flush();
    expect(app.everSignedOut).toBe(false);
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(app.mounts).toEqual([A, B]);
    expect(srv.live.get(app.secure.get('sid') as string)).toBe(B);
    expect(srv.live.size).toBe(1); // one live session only
  });

  it('the app was asleep when the answer came (no memory of the switch): a cold start recovers it', async () => {
    // The phone holds T0; the server switched it to store B a moment ago (T1 never arrived).
    srv.live.set('T1', B);
    srv.replaced.set('T0', 'T1');
    app.secure.set('sid', 'T0');
    await start(A); // its saved copy still says store A, and lists the person's stores
    await flush();
    expect(app.everSignedOut).toBe(false);
    expect(app.seen).toEqual({ status: 'signed_in', firm: B });
    expect(srv.live.get(app.secure.get('sid') as string)).toBe(B);
  });

  it('a session that really ended (no live successor) still signs out', async () => {
    srv.replaced.set('T0', 'T1'); // replaced, but the successor was logged out since
    app.secure.set('sid', 'T0');
    await start();
    await flush();
    expect(app.seen).toEqual({ status: 'signed_out' });
    expect(app.secure.has('sid')).toBe(false);
  });

  it('a tap for store C while a switch to B is running is not lost: it runs from store B', async () => {
    await onStoreA();
    let release = () => undefined as void;
    const held = new Promise<void>((ok) => (release = ok));
    srv.delay = (path) => (path === '/me/firm' && switches().length === 1 ? held : null);
    const sw = app.session?.switchFirm(B); // by hand
    await flush();
    native.tap(tapped.ios(N, C));
    await flush();
    release();
    await sw;
    await flush(30);
    expect(app.seen).toEqual({ status: 'signed_in', firm: C });
    expect(app.opened).toEqual([`Store C:${N}`]);
    expect(app.everSignedOut).toBe(false);
  });
});
