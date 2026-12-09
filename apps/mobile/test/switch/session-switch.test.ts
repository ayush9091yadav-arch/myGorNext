/**
 * Ruling 543 (bug hunt 09-12-2026, H1): the real SessionProvider, rendered with react-dom (the
 * same react instance the app uses) in a jsdom window. A `/me` read that was already on its way
 * when the store was switched (the 5-minute foreground re-check, the reconnect re-read, "Try
 * again", a clearCache re-read) neither signs the person out nor puts the old store back. Both
 * tests failed before the fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = new URL('../../../../node_modules/.pnpm', import.meta.url).pathname;
const secure = new Map<string, string>();
type Pending = { url: string; init: RequestInit; resolve(r: Response): void };
let calls: Pending[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => {
  for (let i = 0; i < 8; i++) await tick();
};
const bearer = (p: Pending) => new Headers(p.init.headers).get('authorization');
const open = (path: string) =>
  calls.filter((c) => c.url.endsWith(path) && !(c as { done?: boolean }).done);
const answer = (c: Pending, r: Response) => {
  (c as { done?: boolean }).done = true;
  c.resolve(r);
};

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const meOf = (firm: string) => ({
  displayName: 'Owner',
  mobileLast4: '0000',
  firm: { id: firm, name: firm === A ? 'Store A' : 'Store B', code: firm === A ? 'CA' : 'CB' },
  role: 'owner',
  firms: [
    { id: A, name: 'Store A', role: 'owner' },
    { id: B, name: 'Store B', role: 'owner' },
  ],
  newDevice: null,
  features: { deliveries: false, push: false },
});

type Snap = { status: string; firm?: string };
let seen: Snap = { status: 'none' };
let session: { reload(): Promise<void>; switchFirm(id: string): Promise<boolean> } | null = null;

async function mount() {
  vi.resetModules();
  const { JSDOM } = await import(
    /* @vite-ignore */ `${ROOT}/jsdom@30.1.3_@noble+hashes@2.4.0/node_modules/jsdom/lib/api.js`
  );
  const dom = new JSDOM('<!doctype html><div id="r"></div>');
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  vi.doMock('react-native', () => ({
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  }));
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { version: '1.0.2', extra: { apiBaseUrl: 'https://my.example' } } },
  }));
  vi.doMock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
    setItemAsync: async (k: string, v: string) => void secure.set(k, v),
    getItemAsync: async (k: string) => secure.get(k) ?? null,
    deleteItemAsync: async (k: string) => void secure.delete(k),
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
  function Probe() {
    const s = useSession();
    session = s;
    seen =
      s.state.status === 'signed_in'
        ? { status: 'signed_in', firm: s.state.me.firm.id }
        : { status: s.state.status };
    return null;
  }
  createRoot(dom.window.document.getElementById('r')).render(
    React.createElement(SessionProvider, null, React.createElement(Probe)),
  );
  await flush();
}

beforeEach(() => {
  secure.clear();
  calls = [];
  seen = { status: 'none' };
  session = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve) => calls.push({ url, init, resolve })),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

/** Start signed in on store A (bearer A). */
async function signedInOnA() {
  secure.set('sid', 'A');
  await mount();
  const [me] = open('/me');
  answer(me as Pending, json(200, meOf(A)));
  await flush();
  expect(seen).toEqual({ status: 'signed_in', firm: A });
}

/** A `/me` re-read starts with A, then the store is switched to B and B's `/me` answers. */
async function staleReadThenSwitch() {
  void session?.reload(); // e.g. AppState 'active' after 5 minutes, or the push tap's wake-up
  await flush();
  const stale = open('/me')[0] as Pending;
  expect(bearer(stale)).toBe('Bearer A');
  const sw = session?.switchFirm(B);
  await flush();
  answer(
    open('/me/firm')[0] as Pending,
    json(200, { firm: { id: B, name: 'Store B' }, role: 'owner', token: 'B' }),
  );
  await flush();
  const fresh = open('/me').find((c) => bearer(c) === 'Bearer B') as Pending;
  answer(fresh, json(200, meOf(B)));
  await sw;
  await flush();
  expect(seen).toEqual({ status: 'signed_in', firm: B });
  return stale;
}

describe('a /me read in flight across a store switch', () => {
  it('its late 401 (old bearer, rotated) does not sign the person out', async () => {
    await signedInOnA();
    const stale = await staleReadThenSwitch();
    answer(stale, json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } }));
    await flush();
    expect(secure.get('sid')).toBe('B'); // the client guard keeps the token...
    // ...but session.tsx reload() calls signedOut() on any 401: main shows the login screen.
    expect(seen).toEqual({ status: 'signed_in', firm: B });
  });

  it('its late 200 (old store) does not put store A back over bearer B', async () => {
    await signedInOnA();
    const stale = await staleReadThenSwitch();
    answer(stale, json(200, meOf(A)));
    await flush();
    // before: setState(signed_in, me A): Home remounts as Store A (name, role, firm id in every
    // screen and the watermark) while every read and write goes with bearer B (store B).
    expect(secure.get('sid')).toBe('B');
    expect(seen).toEqual({ status: 'signed_in', firm: B });
  });
});
