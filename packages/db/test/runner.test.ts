import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runnerProblems } from '../src/runner-checks.js';

const CA = fileURLToPath(import.meta.url);
const url = (user: string) =>
  `postgres://${user}:${'w'.repeat(24)}@postgres:5432/mygronext?sslmode=verify-full&sslrootcert=${CA}`;
const prod = {
  NODE_ENV: 'production',
  DATABASE_URL_ADMIN: url('postgres'),
  DATABASE_URL_OWNER: url('portal_owner'),
  PORTAL_OWNER_PASSWORD: 'o'.repeat(20),
  PORTAL_API_PASSWORD: 'a'.repeat(20),
  PORTAL_AUTH_PASSWORD: 'u'.repeat(20),
  PORTAL_SYNC_PASSWORD: 's'.repeat(20),
};

describe('migrations runner production checks (Ruling 158)', () => {
  it('passes a production setup and skips the checks in development and test', () => {
    expect(runnerProblems(prod, 'all')).toEqual([]);
    for (const NODE_ENV of ['development', 'test'])
      expect(runnerProblems({ NODE_ENV }, 'all')).toEqual([]);
  });

  it('refuses plain connections, the wrong user and shipped or shared passwords', () => {
    const p = runnerProblems(
      {
        ...prod,
        NODE_ENV: 'staging',
        DATABASE_URL_OWNER: 'postgres://portal_owner:dev_owner_pw@127.0.0.1:5432/mygronext',
        DATABASE_URL_ADMIN: url('portal_owner'),
        PORTAL_API_PASSWORD: 'dev_api_pw',
        PORTAL_SYNC_PASSWORD: 'o'.repeat(20),
      },
      'all',
    );
    expect(p).toEqual([
      'DATABASE_URL_ADMIN: the user must be postgres',
      'PORTAL_API_PASSWORD: a development password',
      'PORTAL_*_PASSWORD: each role needs its own password',
      'DATABASE_URL_OWNER: a development password',
    ]);
  });

  it('checks the optional PgBouncer lookup password like the others', () => {
    expect(runnerProblems({ ...prod, PORTAL_POOLER_PASSWORD: 'l'.repeat(20) }, 'all')).toEqual([]);
    expect(runnerProblems({ ...prod, PORTAL_POOLER_PASSWORD: 'dev_pooler_pw' }, 'all')).toEqual([
      'PORTAL_POOLER_PASSWORD: a development password',
    ]);
    expect(runnerProblems({ ...prod, PORTAL_POOLER_PASSWORD: 'a'.repeat(20) }, 'all')).toEqual([
      'PORTAL_*_PASSWORD: each role needs its own password',
    ]);
  });

  it('migrate and status need only the owner URL', () => {
    const only = { NODE_ENV: 'production', DATABASE_URL_OWNER: url('portal_owner') };
    expect(runnerProblems(only, 'migrate')).toEqual([]);
    expect(runnerProblems(only, 'status')).toEqual([]);
    expect(runnerProblems(only, 'bootstrap')).not.toEqual([]);
  });

  it('prod-checks.ts is the same file as the API copy', () => {
    const mine = readFileSync(new URL('../src/prod-checks.ts', import.meta.url), 'utf8');
    const api = readFileSync(
      new URL('../../../apps/api/src/prod-checks.ts', import.meta.url),
      'utf8',
    );
    expect(mine).toBe(api);
  });
});
