import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL_API: 'postgres://a@h/d',
  DATABASE_URL_AUTH: 'postgres://b@h/d',
  REDIS_URL: 'redis://h:6379',
  TURNSTILE_SECRET: 'turnstile-secret',
  TURNSTILE_HOSTNAMES: 'my.gronext.in',
};
const load = (PORTAL_ORIGINS: string, NODE_ENV?: string) =>
  loadConfig({ ...base, PORTAL_ORIGINS, NODE_ENV });

describe('loadConfig PORTAL_ORIGINS', () => {
  it('accepts exact https origins, with or without a port', () => {
    expect(load('https://my.gronext.in, https://x.gronext.in:8443').portalOrigins).toEqual([
      'https://my.gronext.in',
      'https://x.gronext.in:8443',
    ]);
  });

  it.each([
    'https://my.gronext.in/',
    'https://my.gronext.in/path',
    'https://my.gronext.in?x=1',
    'https://user@my.gronext.in',
    'HTTPS://MY.GRONEXT.IN',
    'my.gronext.in',
    'http://my.gronext.in',
    '*',
    'null',
  ])('rejects %s', (o) => {
    expect(() => load(o, 'production')).toThrow();
    expect(() => load(o, 'test')).toThrow();
  });

  it('allows http://localhost only in development or test', () => {
    for (const o of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
      expect(load(o, 'development').portalOrigins).toEqual([o]);
      expect(load(o, 'test').portalOrigins).toEqual([o]);
      expect(() => load(o, 'production')).toThrow();
      expect(() => load(o)).toThrow();
    }
  });

  it('rejects the list if any one origin is bad', () => {
    expect(() => load('https://my.gronext.in,http://evil.example')).toThrow();
  });
});

describe('loadConfig login settings', () => {
  const prod = {
    ...base,
    PORTAL_ORIGINS: 'https://my.gronext.in',
    NODE_ENV: 'production',
    TRUST_PROXY_HEADER: 'CF-Connecting-IP',
    COUNTRY_HEADER: 'CF-IPCountry',
    TURNSTILE_MODE: 'cloudflare',
    TURNSTILE_SECRET: 'x'.repeat(35),
    TURNSTILE_HOSTNAMES: 'my.gronext.in',
  };

  it('a complete production config loads', () => {
    const c = loadConfig(prod);
    expect(c.trustProxyHeader).toBe('cf-connecting-ip');
    expect(c.countryHeader).toBe('cf-ipcountry');
    expect(c.cityHeader).toBeUndefined();
    expect(c.turnstile).toEqual({
      mode: 'cloudflare',
      secret: 'x'.repeat(35),
      hostnames: ['my.gronext.in'],
    });
    expect(loadConfig({ ...prod, CITY_HEADER: 'CF-IPCity' }).cityHeader).toBe('cf-ipcity');
  });

  it.each(['TRUST_PROXY_HEADER', 'COUNTRY_HEADER', 'TURNSTILE_SECRET', 'TURNSTILE_HOSTNAMES'])(
    'production without %s is refused',
    (key) => {
      expect(() => loadConfig({ ...prod, [key]: undefined })).toThrow();
    },
  );

  it('config refuses bypass flags and fake turnstile in production', () => {
    for (const key of [
      'OTP_BYPASS',
      'bypass_login',
      'FIXED_OTP',
      'MY_TEST_OTP',
      'OTP_OVERRIDE_CODE',
    ]) {
      expect(() => loadConfig({ ...prod, [key]: '1' })).toThrow(/bypass/i);
      expect(() => loadConfig({ ...prod, NODE_ENV: 'test', [key]: '' })).toThrow(/bypass/i);
    }
    expect(() => loadConfig({ ...prod, TURNSTILE_MODE: 'fake' })).toThrow(/fake/i);
    expect(() => loadConfig({ ...prod, TURNSTILE_MODE: 'fake', NODE_ENV: undefined })).toThrow(
      /fake/i,
    );
    expect(() => loadConfig({ ...prod, TURNSTILE_MODE: 'other' })).toThrow();
    for (const NODE_ENV of ['development', 'test'])
      expect(loadConfig({ ...prod, NODE_ENV, TURNSTILE_MODE: 'fake' }).turnstile.mode).toBe('fake');
  });

  it('turnstile defaults to cloudflare; hostnames are a trimmed lower-case list', () => {
    const c = loadConfig({
      ...base,
      PORTAL_ORIGINS: 'https://my.gronext.in',
      TURNSTILE_HOSTNAMES: ' My.GroNext.in , ,x.gronext.in',
    });
    expect(c.turnstile).toEqual({
      mode: 'cloudflare',
      secret: 'turnstile-secret',
      hostnames: ['my.gronext.in', 'x.gronext.in'],
    });
  });

  it.each(['development', 'test', undefined])(
    'cloudflare mode needs a secret and hostnames in any environment (%s)',
    (NODE_ENV) => {
      const env = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in', NODE_ENV };
      expect(() => loadConfig({ ...env, TURNSTILE_SECRET: undefined })).toThrow(/TURNSTILE_SECRET/);
      expect(() => loadConfig({ ...env, TURNSTILE_HOSTNAMES: ' , ' })).toThrow(
        /TURNSTILE_HOSTNAMES/,
      );
    },
  );
});
