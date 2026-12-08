import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { migrate } from '../src/migrate.js';
import { bootstrapLocked, ROLE_DRIFT_LOCK } from '../src/testing.js';
import { waitUntil } from './helpers/db.js';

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
const run = randomUUID().slice(0, 8); // unique per run so a crashed run cannot break the next
const mobile = (n: number) => `+9100${run}${n}`;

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
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return (await api.query<T>(sql)).rows;
  } finally {
    await api.query('ROLLBACK');
  }
}

beforeAll(async () => {
  // Like every suite on the dev database: hold ROLE_DRIFT_LOCK shared until afterAll (admin
  // ends) and bootstrap under the shared test locks (@mygronext/db/testing).
  await admin.connect();
  await admin.query('SELECT pg_advisory_lock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
  await bootstrapLocked(admin, env['DATABASE_URL_ADMIN'] ?? '');
  await migrate(env['DATABASE_URL_OWNER'] ?? '');
  await Promise.all([sync, api, auth, owner].map((c) => c.connect()));
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES
       ($1, 'TST-A-' || $3::text, 'Test Firm A', 'g-a', true), ($2, 'TST-B-' || $3::text, 'Test Firm B', 'g-b', true)`,
    [firmA, firmB, run],
  );
  await sync.query(
    `INSERT INTO dealer.credit_snapshot (firm_id, outstanding, overdue, synced_at)
     VALUES ($1, 10, 1, now()), ($2, 20, 2, now())`,
    [firmA, firmB],
  );
  await sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Test', 'active')`,
    [personId, mobile(1)],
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
    const rows = await asApi<{ firm_id: string }>(
      firmA,
      'SELECT firm_id FROM dealer.credit_snapshot',
    );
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

describe('dealer catalog guard', () => {
  const CANONICAL = `firm_id = NULLIF(current_setting('app.dealer_id', true), '')::uuid`;
  const norm = (e: string) =>
    e
      .replace(/[\s()]/g, '')
      .replace(/::text/g, '')
      .toLowerCase();

  async function problems(c: pg.Client): Promise<string[]> {
    const out: string[] = [];
    const rels = await c.query<{
      oid: string;
      relname: string;
      relkind: string;
      opts: string[] | null;
    }>(
      `SELECT c.oid::text, c.relname, c.relkind, c.reloptions AS opts
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relkind IN ('r','p','v','m','f')`,
    );
    for (const r of rels.rows) {
      if (r.relkind === 'm') out.push(`${r.relname}: materialized views bypass RLS`);
      if (r.relkind === 'f') out.push(`${r.relname}: foreign tables are not allowed`);
      if (r.relkind === 'v' && !(r.opts ?? []).some((o) => /^security_invoker=(true|on)$/.test(o)))
        out.push(`${r.relname}: view must be security_invoker=true`);
      if (r.relkind === 'r' || r.relkind === 'p') {
        const pol = await c.query<{
          polcmd: string;
          polpermissive: boolean;
          roles: string[];
          qual: string | null;
          chk: string | null;
        }>(
          `SELECT polcmd, polpermissive, polroles::oid[]::text[] AS roles,
                  pg_get_expr(polqual, polrelid) AS qual, pg_get_expr(polwithcheck, polrelid) AS chk
             FROM pg_policy WHERE polrelid = $1::oid`,
          [r.oid],
        );
        const p = pol.rows[0];
        if (pol.rows.length !== 1 || p === undefined) {
          out.push(`${r.relname}: expected exactly one policy, found ${pol.rows.length}`);
        } else {
          if (p.polcmd !== '*') out.push(`${r.relname}: policy must be FOR ALL`);
          if (!p.polpermissive) out.push(`${r.relname}: policy must be permissive`);
          if (p.roles.join() !== '0') out.push(`${r.relname}: policy must not restrict roles`);
          if (p.qual === null || norm(p.qual) !== norm(CANONICAL))
            out.push(`${r.relname}: policy qual is not the canonical key: ${p.qual}`);
          if (p.chk !== null && norm(p.chk) !== norm(CANONICAL))
            out.push(`${r.relname}: policy with-check is not the canonical key: ${p.chk}`);
        }
      }
    }
    return out;
  }

  it('dealer schema has only canonical RLS tables (no matviews, unsafe views, extra policies)', async () => {
    expect(await problems(admin)).toEqual([]);
  });

  it('the guard detects an extra USING (true) policy, a matview and an invoker-less view', async () => {
    const c = mk('DATABASE_URL_OWNER');
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query('CREATE POLICY leak ON dealer.credit_snapshot USING (true)');
      expect((await problems(c)).join('\n')).toMatch(/exactly one policy/);
      await c.query('ROLLBACK');

      await c.query('BEGIN');
      await c.query('DROP POLICY dealer_scope ON dealer.credit_snapshot');
      await c.query('CREATE POLICY dealer_scope ON dealer.credit_snapshot USING (true)');
      expect((await problems(c)).join('\n')).toMatch(/not the canonical key/);
      await c.query('ROLLBACK');

      await c.query('BEGIN');
      await c.query('CREATE MATERIALIZED VIEW dealer.mv AS SELECT * FROM dealer.credit_snapshot');
      await c.query('CREATE VIEW dealer.v AS SELECT * FROM dealer.credit_snapshot');
      const p = (await problems(c)).join('\n');
      expect(p).toMatch(/materialized views/);
      expect(p).toMatch(/security_invoker/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });
});

// Security review 30-11: outside schema dealer, every table portal_api can touch that carries a
// firm_id (or has RLS at all) is either RLS enabled + forced with a firm scope, or on this list
// with the exact policies it must keep. A new such table fails here until it is decided.
describe('non-dealer firm tables guard', () => {
  /** policy name:cmd:roles(sorted):USING:WITH CHECK, whitespace and casts squeezed out. */
  const ALLOWED: Record<string, { why: string; policies: string[]; api: string[] }> = {
    'analytics.event': {
      // The API writes events of many firms in one batched INSERT on its own pool, with no
      // app.dealer_id; firm_id comes from the server session only and portal_api cannot read
      // a row back (no SELECT grant, no SELECT policy). A firm-scoped WITH CHECK would need
      // one transaction per firm, so the row check stays open (043).
      why: 'insert-only usage events',
      policies: ['api_insert:a:portal_api:-:true', "owner_trending:r:portal_owner:kind='search':-"],
      api: ['INSERT'],
    },
    'audit.event': {
      why: 'insert-only audit trail; portal_api cannot read, change or delete it',
      policies: [],
      api: ['INSERT'],
    },
    'catalogue.announcement': {
      why: 'shared rows; per-firm audience through dealer.announcement_firm',
      policies: [
        "announcement_audience:*:public:nullifcurrent_setting'app.dealer_id',true,''isnotnullandaudience_allorexistsselect1fromdealer.announcement_firmfwheref.announcement_id=announcement.idandf.firm_id=nullifcurrent_setting'app.dealer_id',true,''::uuid:-",
      ],
      api: ['SELECT'],
    },
    'catalogue.letter': {
      why: 'shared rows; per-firm audience through dealer.letter_firm',
      policies: [
        "letter_audience:*:public:nullifcurrent_setting'app.dealer_id',true,''isnotnullandaudience_allorexistsselect1fromdealer.letter_firmfwheref.letter_id=letter.idandf.firm_id=nullifcurrent_setting'app.dealer_id',true,''::uuid:-",
      ],
      api: ['SELECT'],
    },
    'catalogue.letter_file': {
      why: 'a file is visible exactly when its letter is (letter_audience)',
      policies: [
        'letter_audience:*:public:existsselect1fromcatalogue.letterlwherel.id=letter_file.letter_id:-',
      ],
      api: ['SELECT'],
    },
    'catalogue.scheme_photo': {
      why: 'a scheme photo is visible exactly when the session firm has the scheme (its own progress row)',
      policies: [
        'scheme_scope:*:public:existsselect1fromdealer.scheme_progresspwherep.scheme_id=scheme_photo.scheme_id:-',
      ],
      api: ['SELECT'],
    },
  };
  const squeeze = (e: string | null) =>
    e === null
      ? '-'
      : e
          .replace(/[\s()]/g, '')
          .replace(/::text/g, '')
          .toLowerCase();

  async function tables() {
    return (
      await admin.query<{
        t: string;
        firm: boolean;
        rls: boolean;
        forced: boolean;
        api: string[];
      }>(
        `SELECT n.nspname || '.' || c.relname AS t, c.relrowsecurity AS rls,
                c.relforcerowsecurity AS forced,
                EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                          AND a.attname = 'firm_id' AND NOT a.attisdropped) AS firm,
                ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
                       WHERE has_table_privilege('portal_api', c.oid, p)
                          OR (p <> 'DELETE' AND has_any_column_privilege('portal_api', c.oid, p)))
                  AS api
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname NOT IN ('dealer', 'pg_catalog', 'information_schema', 'pg_toast')
            AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`,
      )
    ).rows.filter((r) => r.api.length > 0);
  }

  it('every such table with a firm_id has RLS enabled + forced, or is on the allow-list', async () => {
    const bad = (await tables())
      .filter((r) => r.firm && !(r.rls && r.forced) && !(r.t in ALLOWED))
      .map((r) => r.t);
    expect(bad).toEqual([]);
  });

  it('every such table with RLS or a firm_id is on the allow-list with its exact policies', async () => {
    const rows = (await tables()).filter((r) => r.firm || r.rls);
    expect(rows.map((r) => r.t).sort()).toEqual(Object.keys(ALLOWED).sort());
    for (const r of rows) {
      const want = ALLOWED[r.t];
      expect(r.api.sort(), r.t).toEqual([...(want?.api ?? [])].sort());
      const pol = await admin.query<{
        polname: string;
        cmd: string;
        roles: string;
        qual: string | null;
        chk: string | null;
      }>(
        `SELECT p.polname, p.polcmd::text AS cmd,
                coalesce((SELECT string_agg(rolname, ',' ORDER BY rolname) FROM pg_roles
                           WHERE oid = ANY (p.polroles)), 'public') AS roles,
                pg_get_expr(p.polqual, p.polrelid) AS qual,
                pg_get_expr(p.polwithcheck, p.polrelid) AS chk
           FROM pg_policy p WHERE p.polrelid = $1::regclass ORDER BY p.polname`,
        [r.t],
      );
      expect(
        pol.rows.map(
          (p) => `${p.polname}:${p.cmd}:${p.roles}:${squeeze(p.qual)}:${squeeze(p.chk)}`,
        ),
        r.t,
      ).toEqual(want?.policies ?? []);
      if (pol.rows.length > 0) expect(r.rls && r.forced, r.t).toBe(true);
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
      api.query(`INSERT INTO dealer.credit_snapshot (firm_id, synced_at) VALUES ($1, now())`, [
        randomUUID(),
      ]),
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
    for (const s of ['public', 'auth', 'core', 'dealer', 'audit', 'catalogue']) {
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

  it('auth role reads auth.* and core.firm, inserts audit; writes nothing else', async () => {
    await auth.query('SELECT * FROM auth.person');
    await auth.query('SELECT * FROM auth.membership');
    await auth.query('SELECT * FROM core.firm');
    await auth.query(`INSERT INTO audit.event (action) VALUES ('rls-test-auth')`);
    await expect(auth.query(`UPDATE core.firm SET name = 'x'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(auth.query(`DELETE FROM auth.person`)).rejects.toThrow(/permission denied/);
    await expect(auth.query(`select * from audit.event`)).rejects.toThrow(/permission denied/);
  });

  it('auth role cannot change persons or memberships', async () => {
    for (const col of ['status', 'version', 'display_name', 'mobile']) {
      await expect(auth.query(`UPDATE auth.person SET ${col} = ${col}`)).rejects.toThrow(
        /permission denied/,
      );
    }
    for (const col of ['firm_id', 'role', 'status', 'person_id']) {
      await expect(auth.query(`UPDATE auth.membership SET ${col} = ${col}`)).rejects.toThrow(
        /permission denied/,
      );
    }
    await expect(
      auth.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1,$2,'owner','active')`,
        [personId, firmB],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(auth.query('DELETE FROM auth.membership')).rejects.toThrow(/permission denied/);
  });

  it('sync has only SELECT/INSERT/UPDATE/DELETE (no TRUNCATE) on core, dealer, auth, catalogue tables', async () => {
    const r = await admin.query<{ t: string; priv: string; ok: boolean }>(
      `SELECT c.oid::regclass::text AS t, p AS priv, has_table_privilege('portal_sync', c.oid, p) AS ok
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
              unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
        WHERE n.nspname IN ('core','dealer','auth','catalogue') AND c.relkind = 'r'`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    // Login tables from migration 002 that sync only reads and marks; 006 lets it add outbox
    // rows (provisioning notices), never delete them (see login-schema.test.ts).
    const readMark: Record<string, string[]> = {
      'auth.login_control': ['SELECT', 'UPDATE'],
      'auth.message_outbox': ['SELECT', 'INSERT', 'UPDATE'],
      // 019: the API writes price views; the sync only prunes them (31-day retention).
      'dealer.price_view': ['SELECT', 'DELETE'],
      // 023: the API writes reports; the sync updates status and push columns only (column
      // grant, so UPDATE is not a table privilege) and prunes.
      'dealer.partner_issue': ['SELECT', 'DELETE'],
      // 025: the sync writes notices and marks the fan-out (column grant); read marks and
      // settings are the API's, the sync only prunes them. STOP is written by a function only.
      'dealer.notification': ['SELECT', 'INSERT', 'DELETE'],
      'dealer.notification_read': ['SELECT', 'DELETE'],
      'dealer.notify_pref': ['SELECT', 'DELETE'],
      'core.wa_stop': ['SELECT'],
      // 026: the time of the last keyword per number, the function's own.
      'core.wa_keyword_seen': [],
      // 077: the hashed STOP list of erased people, the functions' own.
      'core.wa_stop_erased': [],
      // 028 (plan 13): the cart is the API's (the sync only purges it); orders and requests are
      // the API's inserts, the sync updates states and push columns only (column grants) and
      // prunes; events and invoices are the sync's.
      // 076: the API inserts requests (portal_auth); the sync reads, updates status and push
      // columns only (column grant) and prunes.
      'auth.deletion_request': ['SELECT', 'DELETE'],
      'dealer.cart': ['SELECT', 'DELETE'],
      'dealer.cart_line': ['SELECT', 'DELETE'],
      // 044 (Ruling 400): the Wish List and Saved for later are the API's, as the cart.
      'dealer.wish_item': ['SELECT', 'DELETE'],
      'dealer.saved_line': ['SELECT', 'DELETE'],
      // 045 (Ruling 401): read marks are the API's; the sync only purges them.
      'dealer.letter_read': ['SELECT', 'DELETE'],
      // 052 (Ruling 411): the × is the API's; the sync only purges it.
      'dealer.announcement_dismissal': ['SELECT', 'DELETE'],
      // 055 (Ruling 406): recent views and search history are the API's, as the cart.
      'dealer.recent_view': ['SELECT', 'DELETE'],
      'dealer.search_history': ['SELECT', 'DELETE'],
      'dealer.order_request': ['SELECT', 'DELETE'],
      'dealer.order_line': ['SELECT', 'DELETE'],
      'dealer.order_change': ['SELECT', 'DELETE'],
      'dealer.order_event': ['SELECT', 'INSERT', 'DELETE'],
      'dealer.order_invoice': ['SELECT', 'INSERT', 'DELETE'],
      // 060 (Ruling 405): issues and photos are the API's inserts (the sync updates status and
      // push columns only, deletes photos once acknowledged, and prunes); replies are the sync's.
      'dealer.order_issue': ['SELECT', 'DELETE'],
      'dealer.order_issue_photo': ['SELECT', 'DELETE'],
      'dealer.order_issue_reply': ['SELECT', 'INSERT', 'DELETE'],
      // 065 (plan 15, Ruling 311): the API writes push subscriptions; the sync reads them to
      // send and deletes dead or idle ones. The heartbeat is the sync's own (Ruling 314).
      // 080 (schemes): the pop-up record is the API's own insert; the worker only purges it.
      'dealer.scheme_seen': ['SELECT', 'DELETE'],
      'auth.push_subscription': ['SELECT', 'DELETE'],
      // 090 (Ruling 533): App Attest keys are the login role's own; the sync never touches them.
      'auth.app_attest_key': [],
      // 097 (Ruling 534): the app's device report is the login role's; the sync only reads it
      // (the staff report) and it goes with its trusted device.
      'auth.device_info': ['SELECT'],
      'core.push_channel': ['SELECT', 'INSERT', 'UPDATE'],
    };
    for (const row of r.rows) {
      const want = (readMark[row.t] ?? ['SELECT', 'INSERT', 'UPDATE', 'DELETE']).includes(row.priv);
      expect(row.ok, `${row.t} ${row.priv}`).toBe(want);
    }
  });

  it('sync cannot read audit.event', async () => {
    await expect(sync.query('select * from audit.event')).rejects.toThrow(/permission denied/);
  });

  it('PUBLIC has no schema usage on app schemas, no CREATE on public, no function execute', async () => {
    const r = await admin.query<{ s: string; usage: boolean }>(
      `SELECT s, has_schema_privilege('public', s, 'USAGE') AS usage
         FROM unnest(ARRAY['auth','core','dealer','audit','catalogue']) s`,
    );
    for (const row of r.rows) expect(row.usage, row.s).toBe(false);
    const c = await admin.query<{ ok: boolean }>(
      `SELECT has_schema_privilege('public', 'public', 'CREATE') AS ok`,
    );
    expect(c.rows[0]?.ok).toBe(false);
    const f = await admin.query<{ n: string }>(
      `SELECT count(*) AS n
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('auth','core','dealer','audit','public','catalogue')
          AND has_function_privilege('public', p.oid, 'EXECUTE')
          -- pg_trgm (019) is owned by the bootstrap superuser and keeps its PUBLIC execute;
          -- it lives in catalogue, which PUBLIC cannot use (checked above).
          AND NOT (n.nspname = 'catalogue' AND EXISTS (
                SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid = d.refobjid
                 WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid
                   AND d.deptype = 'e' AND e.extname = 'pg_trgm'))`,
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
  /** Notifications for this file's persons only: other test packages write auth.* concurrently. */
  /** Waits for `expected` notifications (5 s deadline), then 50 ms more to catch any extra. */
  async function listen(
    fn: () => Promise<void>,
    ids: string[] = [personId],
    expected = 1,
  ): Promise<string[]> {
    const l = mk('DATABASE_URL_AUTH_DIRECT');
    await l.connect();
    const got: string[] = [];
    l.on('notification', (m) => {
      if (ids.includes(m.payload ?? '')) got.push(m.payload ?? '');
    });
    await l.query('LISTEN person_changed');
    try {
      await fn();
      await waitUntil(() => got.length >= expected);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      await l.end();
    }
    return got;
  }

  it('person update notifies with the person id', async () => {
    const got = await listen(
      async () => {
        await sync.query('UPDATE auth.person SET version = version + 1 WHERE id = $1', [personId]);
        // A status change must also raise version (person_guard, migration 002).
        await sync.query(
          `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
          [personId],
        );
        await sync.query(
          `UPDATE auth.person SET status = 'active', version = version + 1 WHERE id = $1`,
          [personId],
        );
      },
      [personId],
      3,
    );
    expect(got).toEqual([personId, personId, personId]);
  });

  it('person delete notifies with the old id', async () => {
    const id = randomUUID();
    await sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1,$2,'T','active')`,
      [id, mobile(3)],
    );
    const got = await listen(async () => {
      await sync.query('DELETE FROM auth.person WHERE id = $1', [id]);
    }, [id, personId]);
    expect(got).toEqual([id]);
  });

  it('membership insert, update and delete each notify', async () => {
    const ins = await listen(async () => {
      await sync.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, 'viewer', 'active')`,
        [personId, firmA],
      );
    });
    expect(ins).toEqual([personId]);
    const upd = await listen(async () => {
      await sync.query(`UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1`, [
        personId,
      ]);
    });
    expect(upd).toEqual([personId]);
    const del = await listen(async () => {
      await sync.query('DELETE FROM auth.membership WHERE person_id = $1', [personId]);
    });
    expect(del).toEqual([personId]);
  });

  it('moving a membership to another person notifies both', async () => {
    const other = randomUUID();
    await sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1,$2,'T','active')`,
      [other, mobile(4)],
    );
    await sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1,$2,'viewer','active')`,
      [personId, firmA],
    );
    try {
      const got = await listen(
        async () => {
          await sync.query('UPDATE auth.membership SET person_id = $1 WHERE person_id = $2', [
            other,
            personId,
          ]);
        },
        [other, personId],
        2,
      );
      expect([...got].sort()).toEqual([other, personId].sort());
    } finally {
      await sync.query('DELETE FROM auth.membership WHERE person_id = ANY($1)', [
        [other, personId],
      ]);
      await sync.query('DELETE FROM auth.person WHERE id = $1', [other]);
    }
  });

  // Security review 30-11: a firm switched off reaches its members' sessions at once.
  it('firm active change notifies every member; other firm columns do not', async () => {
    const other = randomUUID();
    await sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'T2', 'active')`,
      [other, mobile(7)],
    );
    await sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status)
       VALUES ($1, $3, 'viewer', 'active'), ($2, $3, 'owner', 'blocked')`,
      [personId, other, firmB],
    );
    try {
      const quiet = await listen(
        async () => {
          await sync.query(`UPDATE core.firm SET name = name WHERE id = $1`, [firmB]);
          await sync.query(`UPDATE core.firm SET active = true WHERE id = $1`, [firmB]);
        },
        [personId, other],
        0,
      );
      expect(quiet).toEqual([]);
      const got = await listen(
        async () => {
          await sync.query(`UPDATE core.firm SET active = false WHERE id = $1`, [firmB]);
        },
        [personId, other],
        2,
      );
      expect([...got].sort()).toEqual([other, personId].sort());
    } finally {
      await sync.query(`UPDATE core.firm SET active = true WHERE id = $1`, [firmB]);
      await sync.query('DELETE FROM auth.membership WHERE person_id = ANY($1)', [
        [other, personId],
      ]);
      await sync.query('DELETE FROM auth.person WHERE id = $1', [other]);
    }
  });

  it('notify function is SECURITY INVOKER; any SECURITY DEFINER function pins search_path', async () => {
    const r = await admin.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
    }>(
      `SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('auth','core','dealer','audit')`,
    );
    const notify = r.rows.find((f) => f.proname === 'notify_person_changed');
    expect(notify?.prosecdef).toBe(false);
    for (const f of r.rows) {
      if (f.prosecdef)
        expect(f.proconfig?.join(',') ?? '', f.proname).toMatch(/search_path=pg_catalog, pg_temp/);
    }
  });
});

describe('check constraints', () => {
  it('rejects bad status and role values', async () => {
    await expect(
      sync.query(`INSERT INTO auth.person (mobile, display_name, status) VALUES ($1,'x','weird')`, [
        mobile(2),
      ]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      sync.query(
        `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1,$2,'admin','active')`,
        [personId, firmB],
      ),
    ).rejects.toThrow(/check constraint/);
  });
});
