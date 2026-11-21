import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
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
    TEAM_DESK_IT_PHONE: '+917900000001',
    TEAM_DESK_CE_SDA_PHONE: '+917900000002',
  };

  it('team desk lines: required and real in production, synthetic by default elsewhere', () => {
    expect(loadConfig(prod).team.desks).toEqual({ it: '+917900000001', ce_sda: '+917900000002' });
    for (const key of ['TEAM_DESK_IT_PHONE', 'TEAM_DESK_CE_SDA_PHONE']) {
      expect(() => loadConfig({ ...prod, [key]: undefined })).toThrow(
        new RegExp(`${key} is required in production`),
      );
      expect(() => loadConfig({ ...prod, [key]: '+910000000101' })).toThrow(/synthetic/);
      expect(() => loadConfig({ ...prod, [key]: '079 1234 5678' })).toThrow(/E.164/);
    }
    const dev = loadConfig({ ...base, PORTAL_ORIGINS: 'https://my.gronext.in', NODE_ENV: 'test' });
    expect(dev.team.desks).toEqual({ it: '+910000000101', ce_sda: '+910000000102' });
  });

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

describe('loadConfig empty values', () => {
  it('infra/dev/.env.example as shipped loads in fake mode', () => {
    const env: Record<string, string> = {};
    const file = new URL('../../../infra/dev/.env.example', import.meta.url);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m?.[1] !== undefined && m[2] !== undefined) env[m[1]] = m[2];
    }
    expect(env['TURNSTILE_SECRET']).toBe('');
    expect(env['TURNSTILE_MODE']).toBe('fake');
    const c = loadConfig(env);
    expect(c.turnstile).toEqual({ mode: 'fake', secret: undefined, hostnames: ['my.gronext.in'] });
  });

  it.each(['TRUST_PROXY_HEADER', 'COUNTRY_HEADER', 'CITY_HEADER', 'TURNSTILE_SECRET'])(
    'an empty %s counts as unset',
    (key) => {
      const env = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in', NODE_ENV: 'test' };
      const c = loadConfig({ ...env, TURNSTILE_MODE: 'fake', [key]: '' });
      const value = {
        TRUST_PROXY_HEADER: c.trustProxyHeader,
        COUNTRY_HEADER: c.countryHeader,
        CITY_HEADER: c.cityHeader,
        TURNSTILE_SECRET: c.turnstile.secret,
      }[key];
      expect(value).toBeUndefined();
    },
  );

  it('an empty value for a key production requires gets the "required" message', () => {
    expect(() =>
      loadConfig({
        ...base,
        PORTAL_ORIGINS: 'https://my.gronext.in',
        NODE_ENV: 'production',
        TRUST_PROXY_HEADER: 'cf-connecting-ip',
        COUNTRY_HEADER: '',
      }),
    ).toThrow(/COUNTRY_HEADER is required in production/);
    expect(() =>
      loadConfig({ ...base, PORTAL_ORIGINS: 'https://my.gronext.in', TURNSTILE_SECRET: '' }),
    ).toThrow(/TURNSTILE_SECRET is required when TURNSTILE_MODE is cloudflare/);
  });
});

describe('loadConfig login slides (Task 12c)', () => {
  const prod = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in' };
  it('SLIDES_CDN_ORIGIN is optional; when set it must be an exact https origin', () => {
    expect(loadConfig(prod).slides.cdnOrigin).toBeUndefined();
    expect(loadConfig({ ...prod, SLIDES_CDN_ORIGIN: '' }).slides.cdnOrigin).toBeUndefined();
    expect(
      loadConfig({ ...prod, SLIDES_CDN_ORIGIN: 'https://cdn.gronext.in' }).slides.cdnOrigin,
    ).toBe('https://cdn.gronext.in');
    for (const bad of [
      'http://cdn.gronext.in',
      'https://cdn.gronext.in/',
      'https://cdn.gronext.in/s',
    ])
      expect(() => loadConfig({ ...prod, SLIDES_CDN_ORIGIN: bad }), bad).toThrow(
        /SLIDES_CDN_ORIGIN/,
      );
  });

  it('PILOT_READ_ONLY defaults to true and takes only true or false', () => {
    expect(loadConfig(prod).slides.pilotReadOnly).toBe(true);
    expect(loadConfig({ ...prod, PILOT_READ_ONLY: 'false' }).slides.pilotReadOnly).toBe(false);
    expect(loadConfig({ ...prod, PILOT_READ_ONLY: 'true' }).slides.pilotReadOnly).toBe(true);
    expect(() => loadConfig({ ...prod, PILOT_READ_ONLY: 'no' })).toThrow(/PILOT_READ_ONLY/);
  });
});
