import type { DestinationStream } from 'pino';
import { readFileSync } from 'node:fs';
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
  return app;
};
