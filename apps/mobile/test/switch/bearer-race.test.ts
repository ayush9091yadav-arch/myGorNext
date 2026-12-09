/**
 * Ruling 543 (bug hunt 09-12-2026, C1, C2, M1, M2): the bearer changing mid-flight must never sign
 * the person out. Each test failed before the fix.
 *
 * The fake server below models the API: POST /me/firm rotates the bearer (old one dead at once),
 * every other call with a dead or missing bearer answers 401.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const secure = new Map<string, string>();
/** When set, a SecureStore read takes its value at call time but answers only after the gate. */
let readGate: Promise<void> | null = null;
/** When true, every SecureStore read throws (a locked iPhone, WHEN_UNLOCKED keychain). */
let keychainLocked = false;
const deleted: string[] = [];

type Pending = {
  url: string;
  init: RequestInit;
  resolve(r: Response): void;
  reject(e: Error): void;
};
let calls: Pending[] = [];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function load() {
  vi.resetModules();
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { version: '1.0.2', extra: { apiBaseUrl: 'https://my.example' } } },
  }));
  vi.doMock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
    setItemAsync: async (k: string, v: string) => void secure.set(k, v),
    getItemAsync: async (k: string) => {
      if (keychainLocked) throw new Error('errSecInteractionNotAllowed');
      const v = secure.get(k) ?? null;
      if (readGate) await readGate;
      return v;
    },
    deleteItemAsync: async (k: string) => {
      deleted.push(k);
      secure.delete(k);
    },
  }));
  const client = await import('../../src/api/client');
  const login = await import('../../src/auth/login-api');
  return { client, login };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const bearer = (p: Pending) => new Headers(p.init.headers).get('authorization');
const call = (path: string) => calls.find((c) => c.url.endsWith(path)) as Pending;

beforeEach(() => {
  secure.clear();
  deleted.length = 0;
  readGate = null;
  keychainLocked = false;
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => calls.push({ url, init, resolve, reject })),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const FIRM = { firm: { id: '00000000-0000-4000-8000-000000000002', name: 'B' }, role: 'owner' };

describe('the bearer changes mid-flight (store switch)', () => {
  it('a 401 for the old bearer that lands BEFORE the switch answer does not sign out', async () => {
    const { client, login } = await load();
    secure.set('sid', 'A');
    const hook = vi.fn();
    client.setOnUnauthenticated(hook);
    // The bell asks with A; the owner taps Switch at the same moment.
    const bell = client.apiGet('/notifications/count', z.unknown()).catch(() => undefined);
    const sw = login.switchFirm(FIRM.firm.id);
    await tick();
    // Server: switch processed first (A dead), the bell is answered 401 and that small answer
    // reaches the phone before the switch answer does.
    call('/notifications/count').resolve(json(401, { error: { code: 'unauthenticated' } }));
    await tick();
    call('/me/firm').resolve(json(200, { ...FIRM, token: 'B' }));
    await bell;
    expect(await sw).toBe(true);
    expect(secure.get('sid')).toBe('B');
    expect(hook).not.toHaveBeenCalled(); // before: called -> session.tsx signedOut() -> login screen
  });

  it('the 401 check and the new token write race: tokenStore.clear() deletes the NEW bearer', async () => {
    const { client, login } = await load();
    secure.set('sid', 'A');
    client.setOnUnauthenticated(() => undefined);
    const bell = client.apiGet('/notifications/count', z.unknown()).catch(() => undefined);
    const sw = login.switchFirm(FIRM.firm.id);
    await tick();
    // The keychain read inside unauthenticated() sees A but answers a moment later (native queue).
    let open!: () => void;
    readGate = new Promise<void>((r) => (open = r));
    call('/notifications/count').resolve(json(401, { error: { code: 'unauthenticated' } }));
    await tick();
    readGate = null; // the switch's own write is not held
    call('/me/firm').resolve(json(200, { ...FIRM, token: 'B' }));
    expect(await sw).toBe(true);
    expect(secure.get('sid')).toBe('B');
    open();
    await bell;
    await tick();
    // before: the 401 handler compared against the stale read (A === A) and then deleted 'sid',
    // which by now is B: openFirm's reload finds no session -> signedOut -> login screen.
    expect(secure.get('sid')).toBe('B');
  });

  it('a switch whose answer is lost (server already rotated) leaves the phone on a dead bearer', async () => {
    const { client, login } = await load();
    secure.set('sid', 'A');
    const hook = vi.fn();
    client.setOnUnauthenticated(hook);
    const sw = login.switchFirm(FIRM.firm.id);
    await tick();
    // The server rotated A -> B (audit firm.switch written, 200 sent) but the phone never got it.
    call('/me/firm').reject(new TypeError('Network request failed'));
    expect(await sw).toBe(false); // the UI says "could not switch"; A is kept
    expect(secure.get('sid')).toBe('A');
    // The next call of any screen (bell, push resync, /me) goes with the dead A.
    const next = client.apiGet('/notifications/count', z.unknown()).catch(() => undefined);
    await tick();
    expect(bearer(call('/notifications/count'))).toBe('Bearer A');
    call('/notifications/count').resolve(json(401, { error: { code: 'unauthenticated' } }));
    await next;
    expect(hook).not.toHaveBeenCalled(); // before: signed out after a "failed" switch
  });

  it('a switch answer the app cannot read (bad_response) after the server rotated: not switched, dead bearer kept', async () => {
    const { login } = await load();
    secure.set('sid', 'A');
    const sw = login.switchFirm(FIRM.firm.id);
    await tick();
    // Any failure after the server rotated lands in the same catch: a schema miss (here a token
    // over the schema's 256), a keychain write error, a timeout, the app killed.
    call('/me/firm').resolve(json(200, { ...FIRM, token: 'x'.repeat(300) }));
    // The server rotated; the phone says false and keeps A, which is already dead.
    expect(await sw).toBe(true);
  });
});

describe('a keychain read failure is taken for "signed out"', () => {
  it('a locked keychain sends the call without a bearer and the 401 wipes the session', async () => {
    const { client } = await load();
    secure.set('sid', 'A');
    const hook = vi.fn();
    client.setOnUnauthenticated(hook);
    keychainLocked = true; // e.g. a timer or AppState handler running while the phone locks
    const p = client.apiGet('/notifications/count', z.unknown()).catch(() => undefined);
    await tick();
    expect(bearer(call('/notifications/count'))).toBeNull();
    keychainLocked = false;
    call('/notifications/count').resolve(json(401, { error: { code: 'unauthenticated' } }));
    await p;
    // before: unauthenticated(null) skips the guard (sent is null), deletes 'sid' and signs out.
    expect(deleted).not.toContain('sid');
    expect(hook).not.toHaveBeenCalled();
  });
});

describe('sign-in: a no-bearer 401 deletes whatever session is stored', () => {
  it('Continue tapped twice on "Choose a store": the second 401 deletes the new session', async () => {
    const { client, login } = await load();
    client.setOnUnauthenticated(() => undefined);
    // FirmStep's `busy` is React state: two taps in one frame both pass the guard.
    const first = login.complete({ firmId: FIRM.firm.id });
    const second = login.complete({ firmId: FIRM.firm.id }).catch((e: unknown) => e);
    await tick();
    const [c1, c2] = calls.filter((c) => c.url.endsWith('/auth/complete'));
    c1?.resolve(json(200, { next: 'done', firm: FIRM.firm, token: 'Y' }));
    await first;
    expect(secure.get('sid')).toBe('Y');
    // The ticket was taken by the first call: the API answers 401 login_ticket_missing.
    c2?.resolve(
      json(401, {
        error: { code: 'login_ticket_missing', message: 'Start the login again', requestId: 'r' },
      }),
    );
    await second;
    // before: unauthenticated(null) -> tokenStore.clear(): the person sees "Signed in" then the
    // login screen again (reload finds no session).
    expect(secure.get('sid')).toBe('Y');
  });
});
