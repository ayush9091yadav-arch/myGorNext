import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { migrate } from '../src/migrate.js';

// Dev values live in infra/dev/.env (git-ignored); fall back to the committed example.
function loadDevEnv(): Record<string, string> {
  const dir = new URL('../../../infra/dev/', import.meta.url);
  const file = existsSync(new URL('.env', dir))
    ? new URL('.env', dir)
    : new URL('.env.example', dir);
  const out: Record<string, string> = {};
  for (const line of readFileSync(fileURLToPath(file), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2];
  }
  return { ...out, ...(process.env as Record<string, string>) };
}

const env = loadDevEnv();
// migrate() reads the role passwords from process.env
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
const adminUrl = env['DATABASE_URL_ADMIN'] ?? '';
const ROLES = ['portal_owner', 'portal_api', 'portal_auth', 'portal_sync'] as const;

interface RoleRow {
  rolname: string;
  rolsuper: boolean;
  rolcanlogin: boolean;
  rolbypassrls: boolean;
  rolconfig: string[] | null;
}

describe('database roles', () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  const rows = new Map<string, RoleRow>();

  beforeAll(async () => {
    await migrate(adminUrl);
    await admin.connect();
    const res = await admin.query<RoleRow>(
      'SELECT rolname, rolsuper, rolcanlogin, rolbypassrls, rolconfig FROM pg_roles WHERE rolname = ANY($1)',
      [[...ROLES]],
    );
    for (const r of res.rows) rows.set(r.rolname, r);
  });
  afterAll(async () => {
    await admin.end();
  });

  it('creates all four roles, none a superuser, all able to log in', () => {
    for (const name of ROLES) {
      const r = rows.get(name);
      expect(r, name).toBeDefined();
      expect(r?.rolsuper, `${name} superuser`).toBe(false);
      expect(r?.rolcanlogin, `${name} login`).toBe(true);
    }
  });

  it('portal_api is NOBYPASSRLS with a 5s statement_timeout', () => {
    expect(rows.get('portal_api')?.rolbypassrls).toBe(false);
    expect(rows.get('portal_api')?.rolconfig).toContain('statement_timeout=5s');
  });

  it('portal_sync bypasses RLS; owner and auth do not', () => {
    expect(rows.get('portal_sync')?.rolbypassrls).toBe(true);
    expect(rows.get('portal_owner')?.rolbypassrls).toBe(false);
    expect(rows.get('portal_auth')?.rolbypassrls).toBe(false);
  });

  it('each role logs in with its own password', async () => {
    for (const [name, key] of [
      ['portal_owner', 'DATABASE_URL_OWNER'],
      ['portal_api', 'DATABASE_URL_API'],
      ['portal_auth', 'DATABASE_URL_AUTH'],
      ['portal_sync', 'DATABASE_URL_SYNC'],
    ] as const) {
      const c = new pg.Client({ connectionString: env[key] });
      await c.connect();
      const res = await c.query<{ current_user: string }>('SELECT current_user');
      expect(res.rows[0]?.current_user).toBe(name);
      await c.end();
    }
  });

  it('portal_api sessions get the 5s statement_timeout', async () => {
    const c = new pg.Client({ connectionString: env['DATABASE_URL_API'] });
    await c.connect();
    const res = await c.query<{ statement_timeout: string }>('SHOW statement_timeout');
    expect(res.rows[0]?.statement_timeout).toBe('5s');
    await c.end();
  });

  it('migrate is idempotent', async () => {
    await expect(migrate(adminUrl)).resolves.toBeUndefined();
    const res = await admin.query<{ name: string }>('SELECT name FROM public.schema_migrations');
    expect(res.rows.map((r) => r.name)).toContain('sql/000_roles.sql');
  });
});
