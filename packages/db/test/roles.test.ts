import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { bootstrap } from '../src/bootstrap.js';
import { migrate } from '../src/migrate.js';
import { ROLE_DRIFT_LOCK } from '../src/testing.js';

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
// bootstrap() reads the role passwords from process.env
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
const adminUrl = env['DATABASE_URL_ADMIN'] ?? '';
const ownerUrl = env['DATABASE_URL_OWNER'] ?? '';
const ROLES = ['portal_owner', 'portal_api', 'portal_auth', 'portal_sync'] as const;

// This file changes role attributes and memberships on purpose. Every other suite on the dev
// database holds ROLE_DRIFT_LOCK shared (and bootstraps under it), so holding it exclusively
// for the whole file means no other test runs or bootstraps while roles are off. Waiting for
// other packages' files to finish can take a while, hence the long hook timeout.
const drift = new pg.Client({ connectionString: adminUrl });
beforeAll(async () => {
  await drift.connect();
  await drift.query('SELECT pg_advisory_lock(hashtext($1))', [ROLE_DRIFT_LOCK]);
}, 600_000);
afterAll(async () => {
  await drift.end();
});

interface RoleRow {
  rolname: string;
  rolsuper: boolean;
  rolcanlogin: boolean;
  rolbypassrls: boolean;
  rolcreaterole: boolean;
  rolcreatedb: boolean;
  rolreplication: boolean;
  rolconfig: string[] | null;
  rolpassword: string | null;
}

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function loadRoles(admin: pg.Client): Promise<Map<string, RoleRow>> {
  const res = await admin.query<RoleRow>(
    `SELECT r.rolname, r.rolsuper, r.rolcanlogin, r.rolbypassrls, r.rolcreaterole,
            r.rolcreatedb, r.rolreplication, r.rolconfig, a.rolpassword
       FROM pg_roles r JOIN pg_authid a ON a.oid = r.oid
      WHERE r.rolname = ANY($1)`,
    [[...ROLES]],
  );
  return new Map(res.rows.map((r) => [r.rolname, r]));
}

describe('database roles', () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  let rows = new Map<string, RoleRow>();

  beforeAll(async () => {
    await bootstrap(adminUrl);
    await admin.connect();
    rows = await loadRoles(admin);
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
      expect(r?.rolcreaterole, `${name} createrole`).toBe(false);
      expect(r?.rolcreatedb, `${name} createdb`).toBe(false);
      expect(r?.rolreplication, `${name} replication`).toBe(false);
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

  it('stores SCRAM verifiers, never plaintext', () => {
    for (const name of ROLES) {
      expect(rows.get(name)?.rolpassword, name).toMatch(/^SCRAM-SHA-256\$4096:/);
    }
  });

  it('each role logs in with its own password', async () => {
    for (const [name, key] of [
      ['portal_owner', 'DATABASE_URL_OWNER'],
      ['portal_api', 'DATABASE_URL_API'],
      ['portal_auth', 'DATABASE_URL_AUTH'],
      ['portal_sync', 'DATABASE_URL_SYNC'],
    ] as const) {
      await withClient(env[key] ?? '', async (c) => {
        const res = await c.query<{ current_user: string }>('SELECT current_user');
        expect(res.rows[0]?.current_user).toBe(name);
      });
    }
  });

  it('portal_api has a 10s idle-in-transaction timeout; portal_auth a 5s statement_timeout', () => {
    expect(rows.get('portal_api')?.rolconfig).toContain('idle_in_transaction_session_timeout=10s');
    expect(rows.get('portal_auth')?.rolconfig).toContain('statement_timeout=5s');
  });

  it('portal_auth sessions get the 5s statement_timeout', async () => {
    await withClient(env['DATABASE_URL_AUTH'] ?? '', async (c) => {
      const res = await c.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(res.rows[0]?.statement_timeout).toBe('5s');
    });
  });

  // Security review 30-11: portal_auth too, as portal_api (a stuck login transaction).
  it('portal_auth has a 10s idle-in-transaction timeout, also in its sessions', async () => {
    expect(rows.get('portal_auth')?.rolconfig).toContain('idle_in_transaction_session_timeout=10s');
    await withClient(env['DATABASE_URL_AUTH'] ?? '', async (c) => {
      const res = await c.query<{ idle_in_transaction_session_timeout: string }>(
        'SHOW idle_in_transaction_session_timeout',
      );
      expect(res.rows[0]?.idle_in_transaction_session_timeout).toBe('10s');
    });
  });

  it.each(['pässwort', 'pw\u00a0x', 'pw\nx', 'пароль'])(
    'bootstrap rejects a non-ASCII or control-character password (%j)',
    async (bad) => {
      const old = process.env['PORTAL_API_PASSWORD'];
      process.env['PORTAL_API_PASSWORD'] = bad;
      try {
        await expect(bootstrap(adminUrl)).rejects.toThrow(
          'PORTAL_API_PASSWORD must be printable ASCII only',
        );
      } finally {
        process.env['PORTAL_API_PASSWORD'] = old;
      }
    },
  );

  it.each(['', undefined])(
    'bootstrap refuses an empty or unset role password (%j), plan 5 carried item',
    async (bad) => {
      const old = process.env['PORTAL_SYNC_PASSWORD'];
      if (bad === undefined) delete process.env['PORTAL_SYNC_PASSWORD'];
      else process.env['PORTAL_SYNC_PASSWORD'] = bad;
      try {
        await expect(bootstrap(adminUrl)).rejects.toThrow('PORTAL_SYNC_PASSWORD is not set');
      } finally {
        process.env['PORTAL_SYNC_PASSWORD'] = old;
      }
    },
  );

  it('portal_api sessions get the 5s statement_timeout', async () => {
    await withClient(env['DATABASE_URL_API'] ?? '', async (c) => {
      const res = await c.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(res.rows[0]?.statement_timeout).toBe('5s');
    });
  });

  it('no portal_* role has memberships', async () => {
    const res = await admin.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_auth_members m JOIN pg_roles r ON r.oid IN (m.roleid, m.member)
        WHERE r.rolname LIKE 'portal\\_%'`,
    );
    expect(res.rows[0]?.n).toBe('0');
  });

  it('portal_api and portal_auth cannot create temp tables; owner and sync can', async () => {
    for (const key of ['DATABASE_URL_API', 'DATABASE_URL_AUTH'] as const) {
      await withClient(env[key] ?? '', async (c) => {
        await expect(c.query('CREATE TEMP TABLE t_probe (i int)')).rejects.toThrow(
          /permission denied/,
        );
      });
    }
    for (const key of ['DATABASE_URL_OWNER', 'DATABASE_URL_SYNC'] as const) {
      await withClient(env[key] ?? '', async (c) => {
        await expect(c.query('CREATE TEMP TABLE t_probe (i int)')).resolves.toBeDefined();
      });
    }
  });

  it('PUBLIC cannot connect to the database', async () => {
    const res = await admin.query<{ ok: boolean }>(
      `SELECT has_database_privilege('public', current_database(), 'CONNECT') AS ok`,
    );
    expect(res.rows[0]?.ok).toBe(false);
  });

  it('every login role has its sized connection limit, repaired on rerun', async () => {
    const want = {
      portal_api: 55,
      portal_auth: 60,
      portal_sync: 15,
      portal_owner: 5,
      portal_pooler: 3,
    };
    const read = async () =>
      new Map(
        (
          await admin.query<{ rolname: string; rolconnlimit: number }>(
            'SELECT rolname, rolconnlimit FROM pg_roles WHERE rolname = ANY($1)',
            [Object.keys(want)],
          )
        ).rows.map((r) => [r.rolname, r.rolconnlimit]),
      );
    expect(Object.fromEntries(await read())).toEqual(want);
    await admin.query('ALTER ROLE portal_api CONNECTION LIMIT -1');
    await admin.query('ALTER ROLE portal_sync CONNECTION LIMIT 200');
    await bootstrap(adminUrl);
    expect(Object.fromEntries(await read())).toEqual(want);
  });

  it('portal_sync and portal_owner have statement and idle-in-transaction timeouts', async () => {
    expect(rows.get('portal_sync')?.rolconfig).toContain('statement_timeout=10min');
    expect(rows.get('portal_sync')?.rolconfig).toContain(
      'idle_in_transaction_session_timeout=5min',
    );
    expect(rows.get('portal_owner')?.rolconfig).toContain('statement_timeout=30min');
    expect(rows.get('portal_owner')?.rolconfig).toContain(
      'idle_in_transaction_session_timeout=5min',
    );
    await withClient(env['DATABASE_URL_SYNC'] ?? '', async (c) => {
      const res = await c.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(res.rows[0]?.statement_timeout).toBe('10min');
    });
  });

  it('bootstrap is idempotent and repairs drift', async () => {
    // ROLE_DRIFT_LOCK is held exclusively for this file (above): no other suite runs now.
    await admin.query('ALTER ROLE portal_api BYPASSRLS CREATEROLE CREATEDB REPLICATION');
    await admin.query('ALTER ROLE portal_sync NOBYPASSRLS');
    await admin.query(
      `DO $$ BEGIN EXECUTE format('GRANT TEMP, CONNECT ON DATABASE %I TO PUBLIC', current_database()); END $$`,
    );
    await expect(bootstrap(adminUrl)).resolves.toBeUndefined();
    const after = await loadRoles(admin);
    expect(after.get('portal_api')?.rolbypassrls).toBe(false);
    expect(after.get('portal_api')?.rolcreaterole).toBe(false);
    expect(after.get('portal_api')?.rolcreatedb).toBe(false);
    expect(after.get('portal_api')?.rolreplication).toBe(false);
    expect(after.get('portal_sync')?.rolbypassrls).toBe(true);
    const pub = await admin.query<{ ok: boolean }>(
      `SELECT has_database_privilege('public', current_database(), 'CONNECT') AS ok`,
    );
    expect(pub.rows[0]?.ok).toBe(false);
    await withClient(env['DATABASE_URL_API'] ?? '', async (c) => {
      await expect(c.query('CREATE TEMP TABLE t_probe (i int)')).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  it('bootstrap refuses when a portal role has memberships', async () => {
    await admin.query('CREATE ROLE tmp_grp_probe NOLOGIN');
    try {
      await admin.query('GRANT tmp_grp_probe TO portal_api');
      await expect(bootstrap(adminUrl)).rejects.toThrow(/memberships/);
    } finally {
      await admin.query('DROP ROLE tmp_grp_probe');
    }
  });
});

describe('portal_pooler and the PgBouncer lookup (sql/001_pooler.sql)', () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  const pw = process.env['PORTAL_POOLER_PASSWORD'] ?? '';
  const poolerUrl = () => {
    const u = new URL(adminUrl);
    u.username = 'portal_pooler';
    u.password = pw;
    return u.toString();
  };
  beforeAll(async () => {
    await bootstrap(adminUrl);
    await admin.connect();
  });
  afterAll(async () => {
    await bootstrap(adminUrl);
    await admin.end();
  });

  it('is a plain login role with a SCRAM verifier and no privileges', async () => {
    expect(pw).not.toBe('');
    const r = await admin.query<RoleRow>(
      `SELECT r.rolname, r.rolsuper, r.rolcanlogin, r.rolbypassrls, r.rolcreaterole,
              r.rolcreatedb, r.rolreplication, r.rolconfig, a.rolpassword
         FROM pg_roles r JOIN pg_authid a ON a.oid = r.oid WHERE r.rolname = 'portal_pooler'`,
    );
    const row = r.rows[0];
    expect(row?.rolcanlogin).toBe(true);
    expect(row?.rolsuper || row?.rolbypassrls || row?.rolcreaterole || row?.rolcreatedb).toBe(
      false,
    );
    expect(row?.rolpassword).toMatch(/^SCRAM-SHA-256\$4096:/);
    await withClient(poolerUrl(), async (c) => {
      await expect(c.query('SELECT 1 FROM core.firm LIMIT 1')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT 1 FROM auth.person LIMIT 1')).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  it('the lookup answers for portal_api and portal_auth only', async () => {
    await withClient(poolerUrl(), async (c) => {
      for (const role of ['portal_api', 'portal_auth']) {
        const r = await c.query<{ usename: string; passwd: string }>(
          'SELECT usename, passwd FROM pgbouncer.user_lookup($1)',
          [role],
        );
        expect(r.rows).toHaveLength(1);
        expect(r.rows[0]?.passwd).toMatch(/^SCRAM-SHA-256\$4096:/);
      }
      for (const role of ['postgres', 'portal_owner', 'portal_sync', 'portal_pooler', 'x']) {
        const r = await c.query('SELECT * FROM pgbouncer.user_lookup($1)', [role]);
        expect(r.rows, role).toEqual([]);
      }
    });
  });

  it('nobody else may call the lookup; it is SECURITY DEFINER with a pinned search_path', async () => {
    for (const key of ['DATABASE_URL_OWNER', 'DATABASE_URL_SYNC'] as const) {
      await withClient(env[key] ?? '', async (c) => {
        await expect(c.query(`SELECT * FROM pgbouncer.user_lookup('portal_api')`)).rejects.toThrow(
          /permission denied/,
        );
      });
    }
    const f = await admin.query<{ prosecdef: boolean; proconfig: string[] | null; su: boolean }>(
      `SELECT p.prosecdef, p.proconfig, o.rolsuper AS su
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         JOIN pg_roles o ON o.oid = p.proowner
        WHERE n.nspname = 'pgbouncer' AND p.proname = 'user_lookup'`,
    );
    expect(f.rows[0]?.prosecdef).toBe(true);
    expect(f.rows[0]?.su).toBe(true);
    expect(f.rows[0]?.proconfig).toContain('search_path=pg_catalog, pg_temp');
  });

  it('a rerun keeps every unchanged verifier (same salt); a new password gets a new one', async () => {
    const all = [...ROLES, 'portal_pooler'];
    const read = async () =>
      new Map(
        (
          await admin.query<{ rolname: string; rolpassword: string }>(
            'SELECT rolname, rolpassword FROM pg_authid WHERE rolname = ANY($1)',
            [all],
          )
        ).rows.map((r) => [r.rolname, r.rolpassword]),
      );
    const before = await read();
    await bootstrap(adminUrl);
    expect(await read()).toEqual(before);
    const old = process.env['PORTAL_API_PASSWORD'];
    process.env['PORTAL_API_PASSWORD'] = 'rotated_api_pw_for_test';
    try {
      await bootstrap(adminUrl);
      const after = await read();
      expect(after.get('portal_api')).not.toBe(before.get('portal_api'));
      expect(after.get('portal_auth')).toBe(before.get('portal_auth'));
    } finally {
      process.env['PORTAL_API_PASSWORD'] = old;
      // The exact old verifier back: a running PgBouncer keeps the one it looked up.
      const v = before.get('portal_api') ?? '';
      const stmt = await admin.query<{ s: string }>(
        `SELECT format('ALTER ROLE portal_api PASSWORD %L', $1::text) AS s`,
        [v],
      );
      await admin.query(stmt.rows[0]?.s ?? '');
    }
  });

  it('without PORTAL_POOLER_PASSWORD the role cannot log in (no pooler)', async () => {
    delete process.env['PORTAL_POOLER_PASSWORD'];
    try {
      await bootstrap(adminUrl);
      const r = await admin.query<{ l: boolean; p: string | null }>(
        `SELECT rolcanlogin AS l, rolpassword AS p FROM pg_authid WHERE rolname = 'portal_pooler'`,
      );
      expect(r.rows[0]).toEqual({ l: false, p: null });
    } finally {
      process.env['PORTAL_POOLER_PASSWORD'] = pw;
      await bootstrap(adminUrl);
    }
  });
});

describe('migrate (owner connection)', () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  beforeAll(async () => {
    await bootstrap(adminUrl);
    await admin.connect();
  });
  afterAll(async () => {
    await admin.query('DROP TABLE IF EXISTS public.mig_probe');
    await admin.query(`DELETE FROM public.schema_migrations WHERE name = '001_probe.sql'`);
    await admin.end();
  });

  it('runs migrations as portal_owner even if the file tries RESET ROLE', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(
      join(dir, '001_probe.sql'),
      'RESET ROLE; CREATE TABLE public.mig_probe (id int);',
    );
    await migrate(ownerUrl, dir);
    const t = await admin.query<{ tableowner: string }>(
      `SELECT tableowner FROM pg_tables WHERE tablename = 'mig_probe'`,
    );
    expect(t.rows[0]?.tableowner).toBe('portal_owner');
    const s = await admin.query<{ tableowner: string }>(
      `SELECT tableowner FROM pg_tables WHERE tablename = 'schema_migrations'`,
    );
    expect(s.rows[0]?.tableowner).toBe('portal_owner');
  });

  it('is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(
      join(dir, '001_probe.sql'),
      'RESET ROLE; CREATE TABLE public.mig_probe (id int);',
    );
    await expect(migrate(ownerUrl, dir)).resolves.toBeUndefined();
    await expect(migrate(ownerUrl)).resolves.toBeUndefined();
  });

  it('review 09-12 L6: an applied file that was edited is refused; an old row gets its checksum', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    const body = 'RESET ROLE; CREATE TABLE public.mig_probe (id int);';
    writeFileSync(join(dir, '001_probe.sql'), body);
    // a row from before checksums: recorded (trust on first use), then held to it
    await admin.query(
      `UPDATE public.schema_migrations SET checksum = NULL WHERE name = '001_probe.sql'`,
    );
    await migrate(ownerUrl, dir);
    const sum = await admin.query<{ checksum: string | null }>(
      `SELECT checksum FROM public.schema_migrations WHERE name = '001_probe.sql'`,
    );
    expect(sum.rows[0]?.checksum).toBe(createHash('sha256').update(body).digest('hex'));
    // edited after it was applied: the whole run stops, and a new file next to it is NOT applied
    writeFileSync(join(dir, '001_probe.sql'), `${body}\n-- edited`);
    writeFileSync(join(dir, '002_probe.sql'), 'CREATE TABLE public.mig_probe2 (id int);');
    await expect(migrate(ownerUrl, dir)).rejects.toThrow(
      /migration 001_probe\.sql was changed after it was applied/,
    );
    const t = await admin.query(`SELECT 1 FROM pg_tables WHERE tablename = 'mig_probe2'`);
    expect(t.rowCount).toBe(0);
  });
});
