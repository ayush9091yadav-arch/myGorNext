import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENV_KEYS } from '../src/config.js';

/** The `environment:` keys of one service in a compose file (plain two-space YAML, as ours). */
function serviceEnv(file: string, service: string): Map<string, string> {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n');
  const out = new Map<string, string>();
  let inService = false;
  let inEnv = false;
  for (const line of lines) {
    if (/^ {2}\S/.test(line)) inService = line.trim() === `${service}:`;
    else if (inService && /^ {4}\S/.test(line))
      inEnv = /^environment:( &[\w-]+)?$/.test(line.trim());
    else if (inService && inEnv) {
      const m = /^ {6}([A-Z0-9_]+): (.*)$/.exec(line);
      if (m?.[1] !== undefined) out.set(m[1], m[2] ?? '');
    }
  }
  return out;
}

const DMZ = '../../../infra/compose/dmz.yml';
/** Read by the API but never set in production compose (Ruling 163). */
const NOT_IN_COMPOSE: string[] = [
  // Ruling 531: read only so the API refuses to start with them; compose no longer passes them.
  'WA_WEBHOOK_APP_SECRET',
  'WA_WEBHOOK_VERIFY_TOKEN',
  // Optional: the default (loopback and private ranges) covers nginx on its Docker network.
  'TRUSTED_PROXY_CIDRS',
];

describe('dmz.yml passes every API setting (plan 5 code I3, Ruling 163)', () => {
  const env = serviceEnv(DMZ, 'api');

  it('every key the API reads is in compose, and compose passes nothing the API ignores', () => {
    const missing = ENV_KEYS.filter((k) => !env.has(k) && !NOT_IN_COMPOSE.includes(k));
    expect(missing).toEqual([]);
    expect([...env.keys()].filter((k) => !ENV_KEYS.includes(k))).toEqual([]);
  });

  it.each(['PORTAL_ORIGINS', 'TURNSTILE_SECRET', 'TURNSTILE_HOSTNAMES'])(
    '%s is required (${VAR:?})',
    (key) => {
      expect(env.get(key)).toMatch(new RegExp(`^\\$\\{${key}:\\?`));
    },
  );

  // Security review 30-11: a fixed literal, never ${NODE_ENV:-production}; a stray
  // NODE_ENV=development on the VM would turn off every production check (fake Turnstile too).
  // The rehearsal's Phase B sets development in its own override file (infra/rehearsal).
  it('NODE_ENV is the literal production', () => {
    expect(env.get('NODE_ENV')).toBe('production');
  });

  it('core.yml: the worker and the migrations runner also run with the literal production', () => {
    const CORE = '../../../infra/compose/core.yml';
    expect(serviceEnv(CORE, 'sync-worker').get('NODE_ENV')).toBe('production');
    expect(serviceEnv(CORE, 'migrate').get('NODE_ENV')).toBe('production');
  });

  it('database URLs use TLS with the mounted private CA, each as its own role', () => {
    for (const [key, role] of [
      ['DATABASE_URL_API', 'portal_api'],
      ['DATABASE_URL_AUTH', 'portal_auth'],
    ] as const) {
      const v = env.get(key) ?? '';
      expect(v).toMatch(new RegExp(`^postgres://${role}:\\$\\{PORTAL_`));
      expect(v).toContain('sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt');
    }
    expect(env.get('COUNTRY_HEADER')).toBe('cf-ipcountry');
    expect(env.get('TRUST_PROXY_HEADER')).toBe('cf-connecting-ip');
  });
});
