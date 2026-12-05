import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CSRF_HEADER } from '@mygronext/shared';
import { hintFor } from '../src/login/messages';
import { ApiError, apiDelete, apiGet, apiPost, setOnUnauthenticated } from '../src/api/client';

const Schema = z.object({ ok: z.boolean() });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const envelope = (code: string) => ({ error: { code, message: 'm', requestId: 'req-1' } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  setOnUnauthenticated(null);
});
afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('POST sends CSRF header, credentials include, JSON body, /v1 base', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await expect(apiPost('/auth/x', { a: 1 }, Schema)).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/auth/x');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get(CSRF_HEADER)).toBe('1');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(init.body).toBe('{"a":1}');
  });

  it('DELETE sends the CSRF header, no body, and accepts 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiDelete('/me/devices/abc')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/me/devices/abc');
    expect(init.method).toBe('DELETE');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get(CSRF_HEADER)).toBe('1');
    expect(init.body).toBeUndefined();
    await expect(apiDelete('//evil/x')).rejects.toThrow('Invalid API path');
  });

  it('an error envelope keeps its details (tries left, retry after)', async () => {
    fetchMock.mockResolvedValue(
      json(401, {
        error: { code: 'otp_wrong', message: 'm', requestId: 'r', details: { triesLeft: 2 } },
      }),
    );
    const err = await apiPost('/auth/otp/verify', {}, Schema).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'otp_wrong', status: 401, details: { triesLeft: 2 } });
  });

  it('GET uses credentials include and no CSRF header', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await apiGet('/home/credit', Schema);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/home/credit');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).has(CSRF_HEADER)).toBe(false);
  });

  it('maps an error envelope to ApiError', async () => {
    fetchMock.mockResolvedValue(json(403, envelope('forbidden')));
    const err = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'forbidden', status: 403, requestId: 'req-1' });
  });

  it('non-envelope error body gives http_<status>', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
    const err = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'http_502', status: 502, requestId: undefined });
  });

  it('schema mismatch on 2xx gives bad_response', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: 'yes' }));
    const err = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'bad_response', status: 200 });
  });

  it('network failure gives code network, status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('failed'));
    const err = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'network', status: 0 });
  });

  it('401 calls the hook once, then still throws', async () => {
    const hook = vi.fn();
    setOnUnauthenticated(hook);
    fetchMock.mockResolvedValue(json(401, envelope('unauthenticated')));
    const err = await apiGet('/x', Schema).catch((e: unknown) => e);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({ code: 'unauthenticated', status: 401 });
  });

  it('non-401 errors do not call the hook', async () => {
    const hook = vi.fn();
    setOnUnauthenticated(hook);
    fetchMock.mockResolvedValue(json(403, envelope('forbidden')));
    await apiGet('/x', Schema).catch(() => undefined);
    expect(hook).not.toHaveBeenCalled();
  });
});

describe('api path guard', () => {
  it.each(['https://evil/x', '//evil/x', '/../x', '/a/../x', 'foo', '/a?b=../c/..'])(
    'rejects %s without calling fetch',
    async (path) => {
      await expect(apiGet(path, Schema)).rejects.toThrow('Invalid API path');
      await expect(apiPost(path, {}, Schema)).rejects.toThrow('Invalid API path');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('accepts a normal path with a query', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await expect(apiGet('/documents?type=IN&page=2', Schema)).resolves.toEqual({ ok: true });
  });
});

// Per-IP limits (docs/deploy/nginx-ip-limits.md): nginx refuses with its own 429 body. It must parse as
// the API's error envelope (requestId is required) so the app shows its "wait a moment" text and
// never signs the person out.
describe('nginx per-IP 429', () => {
  const root = new URL('../../../', import.meta.url);
  const template = readFileSync(new URL('infra/nginx/portal.conf.template', root), 'utf8');
  const bodies = [...template.matchAll(/return 429 '(\{.*\})';/g)].map((m) =>
    (m[1] ?? '').replace('$request_id', '0123456789abcdef0123456789abcdef'),
  );

  it('the template has a 429 body for sign-in, public pages and everything else', () => {
    expect(bodies).toHaveLength(3);
  });

  it.each([0, 1, 2])(
    'body %i is a rate_limited error with a retry time, and is no sign-out',
    async (i) => {
      const hook = vi.fn();
      setOnUnauthenticated(hook);
      fetchMock.mockResolvedValue(
        new Response(bodies[i], { status: 429, headers: { 'content-type': 'application/json' } }),
      );
      const err = await apiGet('/catalogue/items', Schema).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ code: 'rate_limited', status: 429 });
      expect((err as ApiError).details?.retryAfterSeconds).toBeGreaterThan(0);
      expect(hook).not.toHaveBeenCalled();
      expect(hintFor(err)).toMatch(/for now/i);
    },
  );
});
