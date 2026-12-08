import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

/** Any readable file stands in for the private CA in these tests. */
const CA = fileURLToPath(import.meta.url);
const pgUrl = (role: string) =>
  `postgres://${role}:${'p'.repeat(24)}@core.internal.test:5432/mygronext?sslmode=verify-full&sslrootcert=${CA}`;
/**
 * Production-safe values for every key production requires, except PORTAL_ORIGINS: an unset
 * NODE_ENV is production (security M7, Ruling 153).
 */
const base = {
  DATABASE_URL_API: pgUrl('portal_api'),
  DATABASE_URL_AUTH: pgUrl('portal_auth'),
  DATABASE_URL_AUTH_DIRECT: pgUrl('portal_auth'),
  REDIS_URL: `redis://:${'r'.repeat(24)}@redis:6379`,
  TURNSTILE_SECRET: 'turnstile-secret',
  TURNSTILE_HOSTNAMES: 'my.gronext.in',
  TRUST_PROXY_HEADER: 'cf-connecting-ip',
  COUNTRY_HEADER: 'cf-ipcountry',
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

  it('config refuses deliveries in the read-only pilot', () => {
    expect(loadConfig(prod).features).toEqual({
      deliveries: false,
      messages: false,
      ordering: false,
      bundles: false,
      brandPrices: true,
    });
    expect(loadConfig({ ...prod, DELIVERIES_ENABLED: '' }).features.deliveries).toBe(false);
    // Ruling 345 (owner 23-11-2026): allowed while the pilot is read-only, as ordering is.
    expect(loadConfig({ ...prod, DELIVERIES_ENABLED: 'true' }).features).toEqual({
      deliveries: true,
      messages: false,
      ordering: false,
      bundles: false,
      brandPrices: true,
    });
    expect(
      loadConfig({ ...prod, DELIVERIES_ENABLED: 'true', PILOT_READ_ONLY: 'true' }).features
        .deliveries,
    ).toBe(true);
    expect(
      loadConfig({ ...prod, DELIVERIES_ENABLED: 'true', PILOT_READ_ONLY: 'false' }).features,
    ).toEqual({
      deliveries: true,
      messages: false,
      ordering: false,
      bundles: false,
      brandPrices: true,
    });
    expect(() => loadConfig({ ...prod, DELIVERIES_ENABLED: 'yes' })).toThrow(/DELIVERIES_ENABLED/);
  });

  it('DEMO_SHOW_PRICES is off by default and only an exact true turns it on (Ruling 528)', () => {
    expect(loadConfig(prod).demoShowPrices).toBe(false);
    expect(loadConfig({ ...prod, DEMO_SHOW_PRICES: '' }).demoShowPrices).toBe(false);
    expect(loadConfig({ ...prod, DEMO_SHOW_PRICES: 'true' }).demoShowPrices).toBe(true);
    expect(() => loadConfig({ ...prod, DEMO_SHOW_PRICES: 'yes' })).toThrow(/DEMO_SHOW_PRICES/);
  });

  it('BRAND_VIEW_PRICES: on by default, only an exact false turns it off (owner 08-12-2026)', () => {
    expect(loadConfig(prod).features.brandPrices).toBe(true);
    expect(loadConfig({ ...prod, BRAND_VIEW_PRICES: 'true' }).features.brandPrices).toBe(true);
    expect(loadConfig({ ...prod, BRAND_VIEW_PRICES: 'false' }).features.brandPrices).toBe(false);
    expect(() => loadConfig({ ...prod, BRAND_VIEW_PRICES: 'no' })).toThrow(/BRAND_VIEW_PRICES/);
  });

  it('bundles are off by default and only an exact true turns them on (Ruling 445)', () => {
    expect(loadConfig(prod).features.bundles).toBe(false);
    expect(loadConfig({ ...prod, BUNDLES_ENABLED: '' }).features.bundles).toBe(false);
    expect(loadConfig({ ...prod, BUNDLES_ENABLED: 'false' }).features.bundles).toBe(false);
    expect(loadConfig({ ...prod, BUNDLES_ENABLED: 'true' }).features.bundles).toBe(true);
    expect(() => loadConfig({ ...prod, BUNDLES_ENABLED: 'yes' })).toThrow(/BUNDLES_ENABLED/);
  });

  it('config: PUSH_APP and PUSH_WEB default off, take on, refuse anything else, and are allowed while PILOT_READ_ONLY is true', () => {
    expect(loadConfig(prod).push).toEqual({ app: false, web: false, allowFake: false });
    const on = loadConfig({ ...prod, PUSH_APP: 'on', PUSH_WEB: 'on', PILOT_READ_ONLY: 'true' });
    expect(on.push).toEqual({ app: true, web: true, allowFake: false });
    expect(loadConfig({ ...prod, PUSH_APP: '', PUSH_WEB: 'off' }).push.app).toBe(false);
    expect(() => loadConfig({ ...prod, PUSH_APP: 'true' })).toThrow(/PUSH_APP/);
    expect(() => loadConfig({ ...prod, PUSH_WEB: 'yes' })).toThrow(/PUSH_WEB/);
  });

  it('ordering is off by default, allowed in the read-only pilot, with checked limits (Ruling 260)', () => {
    expect(loadConfig(prod).orders).toEqual({
      maxOrderInr: 1_000_000,
      maxDayInr: 2_000_000,
    });
    const on = loadConfig({ ...prod, ORDERING_ENABLED: 'true', PILOT_READ_ONLY: 'true' });
    expect(on.features).toEqual({
      deliveries: false,
      messages: false,
      ordering: true,
      bundles: false,
      brandPrices: true,
    });
    expect(
      loadConfig({ ...prod, ORDERING_ENABLED: '', ORDER_MAX_VALUE_INR: '' }).orders.maxOrderInr,
    ).toBe(1_000_000);
    expect(() => loadConfig({ ...prod, ORDERING_ENABLED: 'yes' })).toThrow(/ORDERING_ENABLED/);
    for (const bad of ['0', '-5', '1.5', 'lots', '100000001'])
      expect(() => loadConfig({ ...prod, ORDER_MAX_VALUE_INR: bad }), bad).toThrow(
        /ORDER_MAX_VALUE_INR/,
      );
    // No code to place an order (owner 23-11-2026): the old setting is gone and ignored.
    expect(loadConfig({ ...prod, ORDER_CONFIRM_ABOVE_INR: '1000000' }).orders).toEqual(
      loadConfig(prod).orders,
    );
    expect(() => loadConfig({ ...prod, ORDER_MAX_VALUE_INR: '3000000' })).toThrow(
      /ORDER_MAX_VALUE_INR may not be above ORDER_DAY_MAX_VALUE_INR/,
    );
    expect(
      loadConfig({
        ...prod,
        ORDER_MAX_VALUE_INR: '500000',
        ORDER_DAY_MAX_VALUE_INR: '500000',
      }).orders,
    ).toEqual({ maxOrderInr: 500_000, maxDayInr: 500_000 });
  });

  it('message alert settings are refused in the pilot; a stale WhatsApp webhook setting is refused (Rulings 190, 531)', () => {
    expect(() => loadConfig({ ...prod, NOTIFY_MESSAGES_ENABLED: 'true' })).toThrow(
      /NOTIFY_MESSAGES_ENABLED is refused while PILOT_READ_ONLY is true/,
    );
    const open = { ...prod, PILOT_READ_ONLY: 'false' };
    expect(loadConfig({ ...open, NOTIFY_MESSAGES_ENABLED: 'true' }).features.messages).toBe(true);
    for (const k of ['WA_WEBHOOK_APP_SECRET', 'WA_WEBHOOK_VERIFY_TOKEN'])
      expect(() => loadConfig({ ...open, [k]: 'meta-secret-0123456789' }), k).toThrow(
        new RegExp(`${k} is no longer used`),
      );
    // An empty value (an unfilled compose line) is fine; so is the notification number id.
    expect(() =>
      loadConfig({
        ...open,
        WA_WEBHOOK_APP_SECRET: '',
        WA_WEBHOOK_VERIFY_TOKEN: '',
        NOTIFY_WA_PHONE_NUMBER_ID: '1234567890',
      }),
    ).not.toThrow();
    expect(loadConfig(open)).not.toHaveProperty('whatsappWebhook');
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

  it('TRUSTED_PROXY_CIDRS defaults to loopback and private ranges, and is validated', () => {
    const def = loadConfig(prod).trustedPeer;
    for (const ip of ['127.0.0.1', '10.0.0.4', '172.30.1.2', '192.168.0.1', '::1', 'fd00::2'])
      expect(def(ip), ip).toBe(true);
    for (const ip of ['198.51.100.1', '172.32.0.1', '2001:db8::1']) expect(def(ip), ip).toBe(false);
    const own = loadConfig({ ...prod, TRUSTED_PROXY_CIDRS: ' 198.51.100.0/24 , 2001:db8::/32' });
    expect(own.trustedPeer('198.51.100.9')).toBe(true);
    expect(own.trustedPeer('10.0.0.4')).toBe(false);
    expect(loadConfig({ ...prod, TRUSTED_PROXY_CIDRS: '' }).trustedPeer('10.0.0.4')).toBe(true);
    for (const bad of ['10.0.0.0/40', 'proxy.example', '10.0.0.0/8,,'])
      expect(() => loadConfig({ ...prod, TRUSTED_PROXY_CIDRS: bad }), bad).toThrow();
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

describe('loadConfig MIN_APP_VERSION (Ruling 225)', () => {
  const env = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in' };
  it('defaults to 0.1.0, blank counts as unset, takes a plain x.y.z only', () => {
    expect(loadConfig(env).minAppVersion).toBe('0.1.0');
    expect(loadConfig({ ...env, MIN_APP_VERSION: ' ' }).minAppVersion).toBe('0.1.0');
    expect(loadConfig({ ...env, MIN_APP_VERSION: '1.20.3' }).minAppVersion).toBe('1.20.3');
    expect(loadConfig({ ...env, MIN_APP_VERSION: '0.0.0' }).minAppVersion).toBe('0.0.0');
    for (const bad of ['1.2', 'v1.2.3', '1.2.3-beta', '01.2.3', 'latest'])
      expect(() => loadConfig({ ...env, MIN_APP_VERSION: bad }), bad).toThrow(/MIN_APP_VERSION/);
  });
});

describe('loadConfig production checks (plan 5a, Rulings 153-156)', () => {
  const prod = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in', NODE_ENV: 'production' };

  it.each(['staging', 'prod', 'Production', '', undefined])(
    'NODE_ENV %s gets the production checks (security M7)',
    (NODE_ENV) => {
      expect(() => loadConfig({ ...prod, NODE_ENV, TURNSTILE_MODE: 'fake' })).toThrow(/fake/);
      expect(() => loadConfig({ ...prod, NODE_ENV, COUNTRY_HEADER: undefined })).toThrow(
        /COUNTRY_HEADER is required in production/,
      );
      expect(() =>
        loadConfig({ ...prod, NODE_ENV, DATABASE_URL_API: 'postgres://portal_api:x@h/d' }),
      ).toThrow(/DATABASE_URL_API/);
    },
  );

  it.each([
    ['no TLS', 'postgres://portal_api:PPPPPPPPPPPPPPPPPPPP@h/mygronext', /verify-full/],
    [
      'sslmode=require',
      `postgres://portal_api:PPPPPPPPPPPPPPPPPPPP@h/m?sslmode=require&sslrootcert=${CA}`,
      /verify-full/,
    ],
    ['no CA', 'postgres://portal_api:PPPPPPPPPPPPPPPPPPPP@h/m?sslmode=verify-full', /sslrootcert/],
    [
      'system CA',
      'postgres://portal_api:PPPPPPPPPPPPPPPPPPPP@h/m?sslmode=verify-full&sslrootcert=system',
      /sslrootcert/,
    ],
    [
      'a CA file that is not there',
      'postgres://portal_api:PPPPPPPPPPPPPPPPPPPP@h/m?sslmode=verify-full&sslrootcert=/nope/ca.crt',
      /cannot be read/,
    ],
    ['the dev password', pgUrl('portal_api').replace('p'.repeat(24), 'dev_api_pw'), /development/],
    ['a short password', pgUrl('portal_api').replace('p'.repeat(24), 'short'), /16 characters/],
    ['no password', pgUrl('portal_api').replace(`:${'p'.repeat(24)}`, ''), /empty/],
    ['the wrong role', pgUrl('portal_auth'), /must be portal_api/],
    ['the superuser', pgUrl('postgres'), /must be portal_api/],
    ['not postgres', 'mysql://portal_api:x@h/d', /postgres/],
    // Ruling 173: node-postgres would let each of these replace what the check read.
    ['a second sslmode', `${pgUrl('portal_api')}&sslmode=disable`, /once/],
    ['a second CA', `${pgUrl('portal_api')}&sslrootcert=/tmp/other.crt`, /once/],
    ['a user parameter', `${pgUrl('portal_api')}&user=postgres`, /only sslmode and sslrootcert/],
    ['a host parameter', `${pgUrl('portal_api')}&host=elsewhere.test`, /only sslmode and/],
    ['a password parameter', `${pgUrl('portal_api')}&password=dev_api_pw`, /only sslmode and/],
    ['ssl switched off', `${pgUrl('portal_api')}&ssl=0`, /only sslmode and sslrootcert/],
    [
      'no host',
      `postgres://portal_api:${'p'.repeat(24)}@/mygronext?sslmode=verify-full&sslrootcert=${CA}`,
      /not a URL/,
    ],
  ])('DATABASE_URL_API with %s is refused in production', (_, url, why) => {
    expect(() => loadConfig({ ...prod, DATABASE_URL_API: url })).toThrow(why);
    expect(loadConfig({ ...prod, NODE_ENV: 'test', DATABASE_URL_API: url }).databaseUrlApi).toBe(
      url,
    );
  });

  it('DATABASE_URL_AUTH must be portal_auth with TLS', () => {
    expect(() => loadConfig({ ...prod, DATABASE_URL_AUTH: pgUrl('portal_api') })).toThrow(
      /DATABASE_URL_AUTH: the user must be portal_auth/,
    );
    expect(loadConfig(prod).databaseUrlAuth).toBe(pgUrl('portal_auth'));
  });

  it('the CA file check goes through the injected reader', () => {
    expect(() => loadConfig(prod, () => false)).toThrow(/sslrootcert file cannot be read/);
    expect(loadConfig(prod, () => true).port).toBe(3000);
  });

  it.each([
    ['no password', 'redis://redis:6379'],
    ['a short password', 'redis://:abc@redis:6379'],
    ['a dev password', 'redis://:dev_redis_password_long@redis:6379'],
  ])('REDIS_URL with %s is refused in production', (_, url) => {
    expect(() => loadConfig({ ...prod, REDIS_URL: url })).toThrow(/REDIS_URL/);
  });

  it.each([
    '1x0000000000000000000000000000000AA',
    '2x0000000000000000000000000000000AA',
    '3x0000000000000000000000000000000AA',
  ])("Cloudflare's test secret %s is refused in production", (secret) => {
    expect(() => loadConfig({ ...prod, TURNSTILE_SECRET: secret })).toThrow(/test secrets/);
    expect(
      loadConfig({ ...prod, NODE_ENV: 'test', TURNSTILE_SECRET: secret }).turnstile.secret,
    ).toBe(secret);
  });

  it('error messages name the key, never the secret value', () => {
    const secret = 'dev_api_pw_that_should_not_leak';
    let message = '';
    try {
      loadConfig({
        ...prod,
        DATABASE_URL_API: pgUrl('portal_api').replace('p'.repeat(24), secret),
      });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toMatch(/DATABASE_URL_API/);
    expect(message).not.toContain(secret);
  });
});

describe('configProblems (check-config)', () => {
  it('is empty for a good production config and lists each problem by key otherwise', async () => {
    const { configProblems } = await import('../src/config.js');
    const prod = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in', NODE_ENV: 'production' };
    expect(configProblems(prod)).toEqual([]);
    const secret = 'z'.repeat(30);
    const problems = configProblems({
      ...prod,
      COUNTRY_HEADER: undefined,
      DATABASE_URL_AUTH: `postgres://portal_auth:${secret}@h/m`,
    });
    expect(problems).toEqual([
      'DATABASE_URL_AUTH: sslmode=verify-full is required in production',
      'COUNTRY_HEADER is required in production',
    ]);
    expect(problems.join('\n')).not.toContain(secret);
  });
});

describe('PgBouncer settings (docs/connection-pooler.md)', () => {
  const pooled = (role: string) =>
    `postgres://${role}:${'p'.repeat(24)}@pgbouncer:6432/mygronext?sslmode=verify-full&sslrootcert=${CA}`;
  const prod = {
    ...base,
    PORTAL_ORIGINS: 'https://my.gronext.in',
    NODE_ENV: 'production',
    DATABASE_URL_API: pooled('portal_api'),
    DATABASE_URL_AUTH: pooled('portal_auth'),
  };

  it('accepts the request pools on PgBouncer with a direct LISTEN URL, pool sizes default 10', () => {
    const c = loadConfig(prod);
    expect(c.databaseUrlAuthDirect).toBe(pgUrl('portal_auth'));
    expect(c.poolMax).toEqual({ api: 10, auth: 10 });
    expect(
      loadConfig({ ...prod, DATABASE_POOL_MAX_API: '40', DATABASE_POOL_MAX_AUTH: '20' }).poolMax,
    ).toEqual({ api: 40, auth: 20 });
  });

  it('refuses a missing direct URL, in every environment', () => {
    for (const NODE_ENV of ['production', 'development', 'test'])
      expect(() =>
        loadConfig({ ...prod, NODE_ENV, TURNSTILE_MODE: 'fake', DATABASE_URL_AUTH_DIRECT: '' }),
      ).toThrow(/DATABASE_URL_AUTH_DIRECT/);
  });

  it.each([
    ['the pooler host', pooled('portal_auth')],
    ['the pooler port', pgUrl('portal_auth').replace(':5432/', ':6432/')],
  ])('refuses a LISTEN URL on %s, also in development', (_what, url) => {
    for (const NODE_ENV of ['production', 'development']) {
      expect(() =>
        loadConfig({ ...prod, NODE_ENV, TURNSTILE_MODE: 'fake', DATABASE_URL_AUTH_DIRECT: url }),
      ).toThrow(/DATABASE_URL_AUTH_DIRECT: must reach Postgres directly, not PgBouncer/);
    }
  });

  it('checks the direct URL as a production database URL (role, TLS)', () => {
    expect(() => loadConfig({ ...prod, DATABASE_URL_AUTH_DIRECT: pgUrl('portal_api') })).toThrow(
      /DATABASE_URL_AUTH_DIRECT: the user must be portal_auth/,
    );
  });

  it.each(['0', '201', 'many'])('refuses a pool size of %s', (n) => {
    expect(() => loadConfig({ ...prod, DATABASE_POOL_MAX_API: n })).toThrow(
      /DATABASE_POOL_MAX_API/,
    );
  });
});

describe('loadConfig app attestation (Ruling 533)', () => {
  const origins = { ...base, PORTAL_ORIGINS: 'https://my.gronext.in' };
  const CERT = Array.from({ length: 32 }, () => 'AB').join(':');
  const android = { PLAY_SIGNING_CERT_SHA256: CERT, PLAY_INTEGRITY_SA_KEY_FILE: CA };

  it('is off by default, with no platform set up and the first attested version 1.1.0', () => {
    expect(loadConfig(origins).attest).toEqual({
      mode: 'off',
      env: 'production',
      minAppVersion: '1.1.0',
    });
    expect(loadConfig({ ...origins, ATTEST_MODE: '', ATTEST_ENV: '' }).attest.mode).toBe('off');
  });

  it('reads the iPhone app id and the Android settings (certificate as plain lower-case hex)', () => {
    const a = loadConfig({
      ...origins,
      ...android,
      ATTEST_MODE: 'enforce',
      APPLE_TEAM_ID: 'ABCDE12345',
      PLAY_MIN_VERSION_CODE: '12',
      ATTEST_MIN_APP_VERSION: '1.2.0',
    }).attest;
    expect(a).toEqual({
      mode: 'enforce',
      env: 'production',
      minAppVersion: '1.2.0',
      ios: { appId: 'ABCDE12345.in.gronext.my' },
      android: {
        packageName: 'in.gronext.my',
        certSha256Hex: 'ab'.repeat(32),
        keyFile: CA,
        minVersionCode: 12,
      },
    });
  });

  it('one platform alone is enough; the other stays absent', () => {
    const ios = loadConfig({ ...origins, ATTEST_MODE: 'observe', APPLE_TEAM_ID: 'ABCDE12345' });
    expect(ios.attest.android).toBeUndefined();
    const play = loadConfig({ ...origins, ATTEST_MODE: 'observe', ...android }).attest;
    expect(play.ios).toBeUndefined();
  });

  it.each([
    ['a mode that is not off with no platform set up', { ATTEST_MODE: 'observe' }, /ATTEST_MODE/],
    ['an unknown mode', { ATTEST_MODE: 'monitor' }, /ATTEST_MODE/],
    ['a Team ID that is not 10 characters', { APPLE_TEAM_ID: 'abc' }, /APPLE_TEAM_ID/],
    ['the certificate without the key file', { PLAY_SIGNING_CERT_SHA256: CERT }, /set together/],
    ['the key file without the certificate', { PLAY_INTEGRITY_SA_KEY_FILE: CA }, /set together/],
    [
      'a certificate that is not a SHA-256',
      { ...android, PLAY_SIGNING_CERT_SHA256: 'AB:CD' },
      /PLAY_SIGNING_CERT_SHA256/,
    ],
    ['a relative key file', { ...android, PLAY_INTEGRITY_SA_KEY_FILE: 'play.json' }, /absolute/],
    [
      'a key file that cannot be read while the mode is on',
      { ...android, ATTEST_MODE: 'enforce', PLAY_INTEGRITY_SA_KEY_FILE: '/nowhere/play.json' },
      /cannot be read/,
    ],
    [
      'development App Attest keys in production',
      { ATTEST_MODE: 'observe', APPLE_TEAM_ID: 'ABCDE12345', ATTEST_ENV: 'development' },
      /ATTEST_ENV/,
    ],
    ['a version that is not x.y.z', { ATTEST_MIN_APP_VERSION: '1.1' }, /ATTEST_MIN_APP_VERSION/],
  ])('refuses %s', (_n, over, message) => {
    expect(() => loadConfig({ ...origins, ...over })).toThrow(message);
  });

  it('a missing key file is tolerated while the mode is off (so the switch can be prepared)', () => {
    expect(
      loadConfig({ ...origins, ...android, PLAY_INTEGRITY_SA_KEY_FILE: '/nowhere/play.json' })
        .attest.android?.keyFile,
    ).toBe('/nowhere/play.json');
  });

  it('development App Attest keys are allowed in development', () => {
    const c = loadConfig({
      ...origins,
      NODE_ENV: 'development',
      PORTAL_ORIGINS: 'http://localhost:5173',
      ATTEST_MODE: 'observe',
      ATTEST_ENV: 'development',
      APPLE_TEAM_ID: 'ABCDE12345',
    });
    expect(c.attest.env).toBe('development');
  });
});
