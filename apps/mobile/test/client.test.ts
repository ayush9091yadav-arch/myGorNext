import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const Schema = z.object({ ok: z.boolean() });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;

async function load(apiBaseUrl: unknown) {
  vi.resetModules();
  vi.doMock('expo-constants', () => ({
    default: { expoConfig: { extra: { apiBaseUrl } } },
  }));
  return import('../src/api/client');
}

beforeEach(() => {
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
