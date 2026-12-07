import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const Schema = z.object({ ok: z.boolean() });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;

const secure = new Map<string, string>();

async function load(apiBaseUrl: unknown) {
  vi.resetModules();
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { version: '0.3.1', extra: { apiBaseUrl } } },
  }));
  vi.doMock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WUTDO',
    setItemAsync: async (k: string, v: string) => void secure.set(k, v),
    getItemAsync: async (k: string) => secure.get(k) ?? null,
    deleteItemAsync: async (k: string) => void secure.delete(k),
  }));
  return import('../src/api/client');
}

const headersOf = (n: number): Headers =>
  new Headers((fetchMock.mock.calls[n]?.[1] as RequestInit).headers);
const initOf = (n: number): RequestInit => fetchMock.mock.calls[n]?.[1] as RequestInit;

beforeEach(() => {
  secure.clear();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('base URL validation', () => {
  it.each([undefined, '', '   ', '/relative', 'my.gronext.in', 'ftp://x.example'])(
    'throws at load for %j',
    async (base) => {
      await expect(load(base)).rejects.toThrow('apiBaseUrl');
    },
  );

  it.each(['https://my.gronext.in', 'https://my.gronext.in/', 'https://my.gronext.in//'])(
    'normalises %s',
    async (base) => {
      const { apiGet } = await load(base);
      fetchMock.mockResolvedValue(json(200, { ok: true }));
      await apiGet('/home/credit', Schema);
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://my.gronext.in/v1/home/credit');
    },
  );
});

describe('https outside development', () => {
  it('rejects an http base URL in a release build', async () => {
    vi.stubGlobal('__DEV__', false);
    await expect(load('http://my.gronext.in')).rejects.toThrow('https outside development');
  });

  it('rejects an http base URL when __DEV__ is not set', async () => {
    await expect(load('http://192.168.1.5:3000')).rejects.toThrow('https outside development');
  });

  it('allows an http base URL in a development build', async () => {
    vi.stubGlobal('__DEV__', true);
    const { apiGet } = await load('http://192.168.1.5:3000');
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await apiGet('/home/credit', Schema);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://192.168.1.5:3000/v1/home/credit');
  });
});

describe('apiGet', () => {
  it.each(['https://evil/x', '//evil/x', '/../x', '/a/../x', 'foo'])(
    'rejects path %s without calling fetch',
    async (path) => {
      const { apiGet } = await load('https://my.gronext.in');
      await expect(apiGet(path, Schema)).rejects.toThrow('Invalid API path');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('maps an error envelope to ApiError', async () => {
    const { apiGet, ApiError } = await load('https://my.gronext.in');
    fetchMock.mockResolvedValue(
      json(403, { error: { code: 'forbidden', message: 'm', requestId: 'req-1' } }),
    );
    const err: unknown = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'forbidden', status: 403, requestId: 'req-1' });
  });

  it('maps a network failure to network/0', async () => {
    const { apiGet } = await load('https://my.gronext.in');
    fetchMock.mockRejectedValue(new TypeError('fail'));
    await expect(apiGet('/x', Schema)).rejects.toMatchObject({ code: 'network', status: 0 });
  });

  it('maps a bad body to bad_response and a non-envelope error to http_N', async () => {
    const { apiGet } = await load('https://my.gronext.in');
    fetchMock.mockResolvedValueOnce(json(200, { nope: 1 }));
    await expect(apiGet('/x', Schema)).rejects.toMatchObject({ code: 'bad_response' });
    fetchMock.mockResolvedValueOnce(json(500, 'x'));
    await expect(apiGet('/x', Schema)).rejects.toMatchObject({ code: 'http_500' });
  });
});

describe('bearer transport', () => {
  it('bearer header sent and no cookie credentials', async () => {
    const { apiGet } = await load('https://my.gronext.in');
    secure.set('sid', 'sid-1');
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await apiGet('/me', Schema);
    expect(headersOf(0).get('authorization')).toBe('Bearer sid-1');
    expect(initOf(0).credentials).toBe('omit');
    expect(headersOf(0).has('cookie')).toBe(false);
  });

  it('sends no Authorization header when signed out', async () => {
    const { apiGet } = await load('https://my.gronext.in');
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await apiGet('/public/login-slides', Schema);
    expect(headersOf(0).has('authorization')).toBe(false);
  });

  it('non-GET carries X-Portal-CSRF', async () => {
    const { apiGet, apiPost, apiDelete } = await load('https://my.gronext.in');
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await apiGet('/x', Schema);
    await apiPost('/x', { a: 1 }, Schema);
    await apiDelete('/x/1');
    expect(headersOf(0).has('x-portal-csrf')).toBe(false);
    expect(headersOf(1).get('x-portal-csrf')).toBe('1');
    expect(headersOf(1).get('content-type')).toBe('application/json');
    expect(initOf(1).body).toBe('{"a":1}');
    expect(headersOf(2).get('x-portal-csrf')).toBe('1');
    expect(initOf(2).method).toBe('DELETE');
  });

  it('401 clears the session token but keeps the device token', async () => {
    const { apiGet, setOnUnauthenticated } = await load('https://my.gronext.in');
    secure.set('sid', 'sid-1');
    secure.set('tdid', 'dev-1');
    const hook = vi.fn();
    setOnUnauthenticated(hook);
    fetchMock.mockResolvedValue(
      json(401, { error: { code: 'unauthenticated', message: 'm', requestId: 'r' } }),
    );
    await expect(apiGet('/me', Schema)).rejects.toMatchObject({ status: 401 });
    expect(secure.has('sid')).toBe(false);
    expect(secure.get('tdid')).toBe('dev-1');
    expect(hook).toHaveBeenCalledTimes(1);
  });
});

describe('login flow', () => {
  const step = (b: unknown) => json(200, b);
  const FIRM = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Shree Traders' };

  async function loadLogin() {
    await load('https://my.gronext.in');
    return import('../src/auth/login-api');
  }

  it('login flow passes flowToken as X-Login-Flow', async () => {
    const login = await loadLogin();
    secure.set('tdid', 'dev-1');
    fetchMock.mockResolvedValueOnce(
      json(202, { resendAfterSeconds: 60, codeLength: 6, flowToken: 'flow-1' }),
    );
    fetchMock.mockResolvedValueOnce(
      step({
        next: 'pick_firm',
        firms: [FIRM, { ...FIRM, id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c' }],
      }),
    );
    fetchMock.mockResolvedValueOnce(
      step({ next: 'done', firm: FIRM, token: 'sid-9', deviceToken: 'dev-2' }),
    );
    await login.requestOtp('9825000000', { turnstileToken: 'tok' });
    expect(JSON.parse(String(initOf(0).body))).toEqual({
      mobile: '9825000000',
      turnstileToken: 'tok',
      client: 'app',
    });
    expect(headersOf(0).get('x-device-token')).toBe('dev-1');
    expect(headersOf(0).has('x-login-flow')).toBe(false);

    const next = await login.verifyOtp('9825000000', '123456');
    expect(next.next).toBe('pick_firm');
    expect(headersOf(1).get('x-login-flow')).toBe('flow-1');
    expect(headersOf(1).get('x-device-token')).toBe('dev-1');
    expect(JSON.parse(String(initOf(1).body))).toEqual({
      mobile: '9825000000',
      code: '123456',
      client: 'app',
    });

    const done = await login.complete({ firmId: FIRM.id });
    expect(done).toEqual({ next: 'done', firm: FIRM });
    expect(headersOf(2).get('x-login-flow')).toBe('flow-1');
    // The tokens go to the secure store, never back to the screens.
    expect(secure.get('sid')).toBe('sid-9');
    expect(secure.get('tdid')).toBe('dev-2');
  });

  it('a done step without a device token keeps the old one; the flow token is dropped', async () => {
    const login = await loadLogin();
    secure.set('tdid', 'dev-1');
    fetchMock.mockResolvedValueOnce(
      json(202, { resendAfterSeconds: 60, codeLength: 6, flowToken: 'flow-1' }),
    );
    fetchMock.mockResolvedValueOnce(step({ next: 'done', firm: FIRM, token: 'sid-9' }));
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await login.requestOtp('9825000000', { turnstileToken: 'tok' });
    await login.verifyOtp('9825000000', '123456');
    expect(secure.get('tdid')).toBe('dev-1');
    expect(secure.get('sid')).toBe('sid-9');
    const { apiGet } = await import('../src/api/client');
    await apiGet('/x', Schema);
    expect(headersOf(2).has('x-login-flow')).toBe(false);
  });

  it('logout clears the session on success or 401', async () => {
    const login = await loadLogin();
    secure.set('sid', 'sid-1');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await login.logout()).toBe(true);
    expect(secure.has('sid')).toBe(false);
    expect(secure.has('prv')).toBe(false);
    secure.set('sid', 'sid-2');
    fetchMock.mockResolvedValueOnce(
      json(401, { error: { code: 'unauthenticated', message: 'm', requestId: 'r' } }),
    );
    expect(await login.logout()).toBe(true);
    expect(secure.has('sid')).toBe(false);
    expect(secure.has('prv')).toBe(false);
  });
  it('L5: logout offline or on a 5xx still wipes the phone and queues the revoke', async () => {
    const login = await loadLogin();
    secure.set('sid', 'sid-1');
    secure.set('tdid', 'dev-1');
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await login.logout()).toBe(true);
    expect(secure.has('sid')).toBe(false);
    expect(secure.get('prv')).toBe('sid-1');
    expect(secure.get('tdid')).toBe('dev-1');
    // Still offline: the queued revoke stays.
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await login.retryPendingRevoke();
    expect(secure.get('prv')).toBe('sid-1');
    // A 5xx also stays queued; a 5xx logout queues it too.
    fetchMock.mockResolvedValueOnce(
      json(503, { error: { code: 'x', message: 'm', requestId: 'r' } }),
    );
    await login.retryPendingRevoke();
    expect(secure.get('prv')).toBe('sid-1');
    // Online: sent with the OLD bearer, then forgotten; a new session is untouched.
    secure.set('sid', 'sid-new');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await login.retryPendingRevoke();
    const last = fetchMock.mock.calls.at(-1)!;
    expect(new Headers((last[1] as RequestInit).headers).get('authorization')).toBe('Bearer sid-1');
    expect(secure.has('prv')).toBe(false);
    expect(secure.get('sid')).toBe('sid-new');
    // A 5xx on the logout itself queues too.
    fetchMock.mockResolvedValueOnce(
      json(503, { error: { code: 'x', message: 'm', requestId: 'r' } }),
    );
    expect(await login.logout()).toBe(true);
    expect(secure.has('sid')).toBe(false);
    expect(secure.get('prv')).toBe('sid-new');
  });
  it('a late 401 for a bearer replaced by a firm switch does not end the new session', async () => {
    const client = await load('https://my.gronext.in');
    const hook = vi.fn();
    client.setOnUnauthenticated(hook);
    secure.set('sid', 'sid-1');
    fetchMock.mockImplementationOnce(async () => {
      secure.set('sid', 'sid-2'); // the switch rotated the bearer while this call was out
      return json(401, { error: { code: 'unauthenticated', message: 'm', requestId: 'r' } });
    });
    await expect(client.apiGet('/me', z.unknown())).rejects.toMatchObject({ status: 401 });
    expect(secure.get('sid')).toBe('sid-2');
    expect(hook).not.toHaveBeenCalled();
    fetchMock.mockImplementationOnce(async () => {
      secure.set('sid', 'sid-3');
      return new Response('{}', { status: 401 });
    });
    expect(
      await client.requestBytes(
        '/documents/3a0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f/pdf',
        'application/pdf',
      ),
    ).toEqual({
      ok: false,
      status: 401,
    });
    expect(secure.get('sid')).toBe('sid-3');
    expect(hook).not.toHaveBeenCalled();
    client.setOnUnauthenticated(null);
  });
  it('switching firm stores the rotated bearer; a refusal keeps the old one (Ruling 136)', async () => {
    const login = await loadLogin();
    secure.set('sid', 'sid-1');
    const OTHER = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Shree Traders II' };
    fetchMock.mockResolvedValueOnce(json(200, { firm: OTHER, role: 'viewer', token: 'sid-2' }));
    expect(await login.switchFirm(OTHER.id)).toBe(true);
    expect(initOf(0).method).toBe('POST');
    expect(JSON.parse(String(initOf(0).body))).toEqual({ firmId: OTHER.id });
    expect(headersOf(0).get('authorization')).toBe('Bearer sid-1');
    expect(headersOf(0).get('x-portal-csrf')).toBe('1');
    expect(secure.get('sid')).toBe('sid-2');
    fetchMock.mockResolvedValueOnce(
      json(403, { error: { code: 'forbidden', message: 'm', requestId: 'r' } }),
    );
    expect(await login.switchFirm(FIRM.id)).toBe(false);
    expect(secure.get('sid')).toBe('sid-2');
  });
});

describe('app version and the upgrade answer (Rulings 225, 226)', () => {
  it('every request carries X-App-Version, JSON and bytes alike', async () => {
    const { apiGet, requestBytes } = await load('https://my.gronext.in');
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await apiGet('/me', Schema);
    expect(headersOf(0).get('x-app-version')).toBe('0.3.1');
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1]), { status: 200 }));
    await requestBytes('/documents/3a0e8f0a-0f4b-4a54-9d0f-1a2b3c4d5e6f/pdf', 'application/pdf');
    expect(headersOf(1).get('x-app-version')).toBe('0.3.1');
  });

  it('a 426 app_upgrade_required calls the upgrade hook; another 426 code does not', async () => {
    const { apiGet, setOnUpgradeRequired } = await load('https://my.gronext.in');
    const hook = vi.fn();
    setOnUpgradeRequired(hook);
    fetchMock.mockResolvedValueOnce(
      json(426, {
        error: { code: 'app_upgrade_required', message: 'Update the app', requestId: 'r1' },
      }),
    );
    await expect(apiGet('/me', Schema)).rejects.toMatchObject({
      status: 426,
      code: 'app_upgrade_required',
    });
    expect(hook).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(
      json(426, { error: { code: 'other', message: 'x', requestId: 'r2' } }),
    );
    await expect(apiGet('/me', Schema)).rejects.toMatchObject({ status: 426 });
    expect(hook).toHaveBeenCalledTimes(1);
    setOnUpgradeRequired(null);
  });
});

describe('conditional GET and the connection (Ruling 396)', () => {
  it('sends If-None-Match, answers notModified on 304, returns the ETag, reports the network', async () => {
    const { apiGetConditional, apiGet, setOnNetwork, ApiError } =
      await load('https://my.gronext.in');
    const seen: boolean[] = [];
    setOnNetwork((reached) => seen.push(reached));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json', etag: 'W/"t1"' },
      }),
    );
    expect(await apiGetConditional('/home/credit', Schema)).toEqual({
      value: { ok: true },
      etag: 'W/"t1"',
    });
    expect(headersOf(0).get('if-none-match')).toBeNull();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 }));
    expect(await apiGetConditional('/home/credit', Schema, 'W/"t1"')).toEqual({
      notModified: true,
    });
    expect(headersOf(1).get('if-none-match')).toBe('W/"t1"');
    // A plain GET never asks conditionally; a 304 it did not ask for is an error.
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 }));
    await expect(apiGet('/home/credit', Schema)).rejects.toBeInstanceOf(ApiError);
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(apiGetConditional('/home/credit', Schema)).rejects.toMatchObject({
      code: 'network',
    });
    expect(seen).toEqual([true, true, true, false]);
    setOnNetwork(null);
  });
});

describe('review P0 62: look-ahead reads are marked', () => {
  it('apiGetConditional sends x-prefetch only when asked, with the ETag kept', async () => {
    const { apiGetConditional } = await load('https://my.gronext.in');
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    await apiGetConditional('/catalogue/products/x', Schema, 'W/"1"', { prefetch: true });
    expect(headersOf(0).get('x-prefetch')).toBe('1');
    expect(headersOf(0).get('if-none-match')).toBe('W/"1"');
    await apiGetConditional('/catalogue/products/x', Schema);
    expect(headersOf(1).get('x-prefetch')).toBeNull();
    expect(headersOf(1).get('if-none-match')).toBeNull();
  });
});

describe('nginx per-IP 429', () => {
  const template = readFileSync(
    resolve(process.cwd(), '../../infra/nginx/portal.conf.template'),
    'utf8',
  );
  const bodies = [...template.matchAll(/return 429 '(\{.*\})';/g)].map((m) =>
    (m[1] ?? '').replace('$request_id', '0123456789abcdef0123456789abcdef'),
  );

  it.each([0, 1, 2])('body %i is a rate_limited error, and keeps the session', async (i) => {
    const { apiGet, setOnUnauthenticated } = await load('https://my.gronext.in');
    secure.set('sid', 'sid-1');
    const hook = vi.fn();
    setOnUnauthenticated(hook);
    fetchMock.mockResolvedValue(
      new Response(bodies[i], { status: 429, headers: { 'content-type': 'application/json' } }),
    );
    await expect(apiGet('/catalogue/items', Schema)).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
    });
    expect(secure.get('sid')).toBe('sid-1');
    expect(hook).not.toHaveBeenCalled();
  });
});
