import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { bootstrap } from '../src/bootstrap.js';
import { migrate } from '../src/migrate.js';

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
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const firmA = randomUUID();
const firmB = randomUUID();
const personId = randomUUID();

const mk = (key: string) => new pg.Client({ connectionString: env[key] ?? '' });
const admin = mk('DATABASE_URL_ADMIN');
const sync = mk('DATABASE_URL_SYNC');
const api = mk('DATABASE_URL_API');
const auth = mk('DATABASE_URL_AUTH');
const owner = mk('DATABASE_URL_OWNER');

/** Run a query as portal_api inside a transaction, with app.dealer_id set (or not). */
async function asApi<T extends pg.QueryResultRow>(
  dealerId: string | null,
  sql: string,
): Promise<T[]> {
  await api.query('BEGIN');
  try {
    if (dealerId !== null) await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return (await api.query<T>(sql)).rows;
  } finally {
    await api.query('ROLLBACK');
  }
}

beforeAll(async () => {
  await bootstrap(env['DATABASE_URL_ADMIN'] ?? '');
  await migrate(env['DATABASE_URL_OWNER'] ?? '');
  await Promise.all([admin, sync, api, auth, owner].map((c) => c.connect()));
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES
       ($1, 'TST-A', 'Test Firm A', 'g-a', true), ($2, 'TST-B', 'Test Firm B', 'g-b', true)`,
    [firmA, firmB],
  );
  await sync.query(
    `INSERT INTO dealer.credit_snapshot (firm_id, credit_limit, outstanding, overdue, synced_at)
     VALUES ($1, 100, 10, 1, now()), ($2, 200, 20, 2, now())`,
    [firmA, firmB],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, '+910000000001', 'Test', 'active')`,
    [personId],
  );
});

afterAll(async () => {
  await sync.query('DELETE FROM auth.membership WHERE person_id = $1', [personId]);
  await sync.query('DELETE FROM auth.person WHERE id = $1', [personId]);
  await sync.query('DELETE FROM dealer.credit_snapshot WHERE firm_id = ANY($1)', [[firmA, firmB]]);
  await sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [[firmA, firmB]]);
  await admin.query(`DELETE FROM audit.event WHERE action LIKE 'rls-test%'`);
  await Promise.all([admin, sync, api, auth, owner].map((c) => c.end()));
});

describe('row-level security on dealer.*', () => {
  it('returns nothing without app.dealer_id', async () => {
    expect(await asApi(null, 'SELECT * FROM dealer.credit_snapshot')).toHaveLength(0);
  });

  it('returns nothing when app.dealer_id is the empty string', async () => {
    expect(await asApi('', 'SELECT * FROM dealer.credit_snapshot')).toHaveLength(0);
  });

  it('returns only the scoped firm', async () => {
    const rows = await asApi<{ firm_id: string }>(firmA, 'SELECT firm_id FROM dealer.credit_snapshot');
    expect(rows.map((r) => r.firm_id)).toEqual([firmA]);
    const b = await asApi<{ firm_id: string }>(firmB, 'SELECT firm_id FROM dealer.credit_snapshot');
    expect(b.map((r) => r.firm_id)).toEqual([firmB]);
  });

  it('returns nothing for an unknown firm uuid', async () => {
    expect(await asApi(randomUUID(), 'SELECT * FROM dealer.credit_snapshot')).toHaveLength(0);
  });

  it('errors, rather than leaking, when app.dealer_id is not a uuid', async () => {
    await expect(asApi("x' OR true --", 'SELECT * FROM dealer.credit_snapshot')).rejects.toThrow(
      /invalid input syntax for type uuid/,
    );
  });

  it('app.dealer_id does not persist after the transaction (SET LOCAL semantics)', async () => {
    await asApi(firmA, 'SELECT 1');
    const res = await api.query('SELECT * FROM dealer.credit_snapshot');
    expect(res.rows).toHaveLength(0);
  });

  it('every dealer table has enabled + forced RLS and a policy; owner is portal_owner', async () => {
    const t = await admin.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      owner: string;
      policies: string;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) AS owner,
              (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relkind IN ('r', 'p')`,
    );
    expect(t.rows.length).toBeGreaterThan(0);
    for (const r of t.rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.owner, r.relname).toBe('portal_owner');
      expect(Number(r.policies), r.relname).toBeGreaterThanOrEqual(1);
    }
  });

  it('FORCE binds even the table owner', async () => {
    await owner.query('BEGIN');
    try {
      const res = await owner.query('SELECT * FROM dealer.credit_snapshot');
      expect(res.rows).toHaveLength(0);
    } finally {
      await owner.query('ROLLBACK');
    }
  });
});

describe('grants', () => {
  it('api cannot read auth or core, or update audit', async () => {
    await expect(api.query('select * from auth.person')).rejects.toThrow(/permission denied/);
    await expect(api.query('select * from core.firm')).rejects.toThrow(/permission denied/);
    await expect(api.query('update audit.event set action = $1', ['x'])).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query('delete from audit.event')).rejects.toThrow(/permission denied/);
    await expect(api.query('select * from audit.event')).rejects.toThrow(/permission denied/);
  });

  it('api can insert audit events', async () => {
    await api.query(`INSERT INTO audit.event (action, detail) VALUES ('rls-test-api', '{}')`);
  });

  it('api cannot write dealer.credit_snapshot', async () => {
    await expect(
      api.query(
        `INSERT INTO dealer.credit_snapshot (firm_id, synced_at) VALUES ($1, now())`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(api.query('UPDATE dealer.credit_snapshot SET overdue = 0')).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query('DELETE FROM dealer.credit_snapshot')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('api cannot become another role', async () => {
    await expect(api.query('SET ROLE portal_sync')).rejects.toThrow(/permission denied/);
    await expect(api.query('SET ROLE portal_owner')).rejects.toThrow(/permission denied/);
    await expect(api.query('SET SESSION AUTHORIZATION portal_sync')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('api cannot create objects in public or any app schema', async () => {
    for (const s of ['public', 'auth', 'core', 'dealer', 'audit']) {
      await expect(api.query(`CREATE TABLE ${s}.t_probe (i int)`)).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it('auth role cannot read dealer data', async () => {
    await expect(auth.query('select * from dealer.credit_snapshot')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('auth role can read/update auth.*, read core.firm, insert audit; not write core.firm', async () => {
    await auth.query('SELECT * FROM auth.person');
    await auth.query('SELECT * FROM auth.membership');
    await auth.query('SELECT * FROM core.firm');
    await auth.query(`UPDATE auth.person SET display_name = 'Test' WHERE id = $1`, [personId]);
    await auth.query(`INSERT INTO audit.event (action) VALUES ('rls-test-auth')`);
    await expect(auth.query(`UPDATE core.firm SET name = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(auth.query(`DELETE FROM auth.person`)).rejects.toThrow(/permission denied/);
    await expect(auth.query(`select * from audit.event`)).rejects.toThrow(/permission denied/);
  });

  it('sync can read audit? no: it has no audit access', async () => {
    await expect(sync.query('select * from audit.event')).rejects.toThrow(/permission denied/);
  });

  it('PUBLIC has no schema usage on app schemas, no CREATE on public, no function execute', async () => {
    const r = await admin.query<{ s: string; usage: boolean }>(
      `SELECT s, has_schema_privilege('public', s, 'USAGE') AS usage
         FROM unnest(ARRAY['auth','core','dealer','audit']) s`,
    );
    for (const row of r.rows) expect(row.usage, row.s).toBe(false);
    const c = await admin.query<{ ok: boolean }>(
      `SELECT has_schema_privilege('public', 'public', 'CREATE') AS ok`,
    );
    expect(c.rows[0]?.ok).toBe(false);
    const f = await admin.query<{ n: string }>(
      `SELECT count(*) AS n
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('auth','core','dealer','audit','public')
          AND has_function_privilege('public', p.oid, 'EXECUTE')`,
    );
    expect(f.rows[0]?.n).toBe('0');
  });

  it('app tables live only in auth/core/dealer/audit; public holds only schema_migrations', async () => {
    const r = await admin.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S')`,
    );
    expect(r.rows.map((x) => x.relname).filter((n) => n !== 'mig_probe')).toEqual([
      'schema_migrations',
    ]);
  });
});

describe('person_changed notification', () => {
  async function listen(fn: () => Promise<void>): Promise<string[]> {
    const l = mk('DATABASE_URL_AUTH');
    await l.connect();
    const got: string[] = [];
    l.on('notification', (m) => got.push(m.payload ?? ''));
    await l.query('LISTEN person_changed');
    try {
      await fn();
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      await l.end();
    }
    return got;
  }

  it('person update notifies with the person id (as portal_auth and portal_sync)', async () => {
    const viaAuth = await listen(async () => {
      await auth.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [personId]);
    });
    expect(viaAuth).toEqual([personId]);
    const viaSync = await listen(async () => {
      await sync.query(`UPDATE auth.person SET status = 'blocked' WHERE id = $1`, [personId]);
      await sync.query(`UPDATE auth.person SET status = 'active' WHERE id = $1`, [personId]);
    });
    expect(viaSync).toEqual([personId, personId]);
  });

  it('membership update notifies with the person id', async () => {
    await sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, 'viewer', 'active')`,
      [personId, firmA],
    );
    const got = await listen(async () => {
      await auth.query(`UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1`, [personId]);
    });
    expect(got).toEqual([personId]);
  });

  it('notify functions are SECURITY INVOKER or pin search_path', async () => {
    const r = await admin.query<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
      `SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('auth','core','dealer','audit')`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const f of r.rows) {
      if (f.prosecdef) expect(f.proconfig?.join(',') ?? '', f.proname).toMatch(/search_path=pg_catalog, pg_temp/);
    }
  });
});

describe('check constraints', () => {
  it('rejects bad status and role values', async () => {
    await expect(
      sync.query(`INSERT INTO auth.person (mobile, display_name, status) VALUES ('+910000000002','x','weird')`),
    ).rejects.toThrow(/check constraint/);
    await expect(
      sync.query(`INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1,$2,'admin','active')`, [
        personId,
        firmB,
      ]),
    ).rejects.toThrow(/check constraint/);
  });
});
