import type { DestinationStream } from 'pino';
import { readFileSync } from 'node:fs';
import { APP_VERSION_HEADER } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildApp, type BuildOptions } from '../src/app.js';
import { type AppConfig, loadConfig } from '../src/config.js';

export const ORIGIN = 'https://my.gronext.in';

/** DATABASE_URL_* overrides set by useIsolatedDatabase (per test file: one worker each). */
const isolated: Record<string, string> = {};
export function setDatabaseOverrides(over: Record<string, string>): void {
  Object.assign(isolated, over);
}

export function devEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  const file = new URL('../../../infra/dev/.env', import.meta.url);
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2];
  }
  return { ...out, ...isolated };
}

export function testConfig(over: Record<string, string> = {}): AppConfig {
  const e = devEnv();
  return loadConfig({
    // Tests never call Cloudflare: the fake verifier, which config allows only in test/dev.
    NODE_ENV: 'test',
    TURNSTILE_MODE: 'fake',
    PORTAL_ORIGINS: `${ORIGIN},https://other.gronext.in`,
    DATABASE_URL_API: e['DATABASE_URL_API'],
    DATABASE_URL_AUTH: e['DATABASE_URL_AUTH'],
    DATABASE_URL_AUTH_DIRECT: e['DATABASE_URL_AUTH_DIRECT'],
    REDIS_URL: e['REDIS_URL'],
    ...over,
  });
}

export const makeApp = async (
  over: Record<string, string> = {},
  logDestination: DestinationStream = { write: () => undefined },
  opts: Omit<BuildOptions, 'logDestination'> = {},
) => {
  const app = await buildApp(testConfig(over), { logDestination, ...opts });
  return actLikeTheApp(app);
};

/** The version the test "app" reports: the config default, so the Ruling 225 check passes. */
export const TEST_APP_VERSION = '0.1.0';

/**
 * Ruling 225: the real app sends `X-App-Version` on every request, so a test request with a
 * bearer gets it too unless the test sets the header itself. A test that must send a bearer
 * without it injects through the Fastify instance (test/app-version.test.ts). Cookie (web)
 * requests are left as they are.
 */
function actLikeTheApp(app: NestFastifyApplication): NestFastifyApplication {
  const inject = app.inject.bind(app) as (opts?: unknown) => unknown;
  const wrapped = (opts?: unknown) => {
    if (typeof opts !== 'object' || opts === null) return inject(opts);
    if (ownAddresses.has(app) && !('remoteAddress' in opts))
      return wrapped({ remoteAddress: anyLoopback(), ...opts });
    const o = opts as { headers?: Record<string, unknown> };
    const headers = o.headers ?? {};
    const hasAuth = Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');
    if (!hasAuth || APP_VERSION_HEADER in headers) return inject(opts);
    return inject({ ...o, headers: { ...headers, [APP_VERSION_HEADER]: TEST_APP_VERSION } });
  };
  Object.defineProperty(app, 'inject', { value: wrapped, configurable: true, writable: true });
  return app;
}

/**
 * Review 09-12 L12: the public routes count requests per client address (300 a minute). A test
 * file that sends many public requests but does not test that cap gives each request its own
 * loopback address, so it never shares a bucket with another file or an earlier run.
 */
const ownAddresses = new WeakSet<object>();
export function anyAddress(app: NestFastifyApplication): NestFastifyApplication {
  ownAddresses.add(app);
  return app;
}
const anyLoopback = () => {
  const byte = () => 1 + Math.floor(Math.random() * 254);
  return `127.${byte()}.${byte()}.${byte()}`;
};
