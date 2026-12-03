import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { USAGE_EVENT_KINDS } from '@mygronext/shared';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 398: usage events (migration 043). The API may only add events; partners can never
// read them; portal_sync is the reporting role (reads, deletes for retention).
let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let owner: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;

const ev = (firm: string, person: string, kind = 'product_view', extra = '') =>
  `INSERT INTO analytics.event (firm_id, person_id, client, kind${extra ? ', subject_type, subject_id' : ''})
   VALUES ('${firm}', '${person}', 'app', '${kind}'${extra})`;

/** As portal_api in a transaction with the firm's RLS key (a partner request), rolled back. */
async function asPartner<T>(firm: string, fn: () => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    return await fn();
  } finally {
    await api.query('ROLLBACK');
  }
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? 'error',
  );

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  owner = await connectAs('OWNER');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
});

afterAll(async () => {
  await Promise.all([api.end(), auth.end(), owner.end()]);
  await seed.close();
});

describe('usage events schema (migration 043, Ruling 398)', () => {
  it('the table is forced-RLS with only an INSERT policy for portal_api', async () => {
    const meta = await seed.admin.query<{ r: boolean; f: boolean }>(
      `SELECT c.relrowsecurity AS r, c.relforcerowsecurity AS f FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics' AND c.relname = 'event'`,
    );
    expect(meta.rows[0]).toEqual({ r: true, f: true });
    const pol = await seed.admin.query<{ cmd: string; roles: string[] }>(
      `SELECT cmd, roles::text[] AS roles FROM pg_policies
        WHERE schemaname = 'analytics' AND tablename = 'event'`,
    );
    // 055 (Ruling 406): portal_owner (the migration role, owner of the table) may read search
    // events only, for analytics.trending_searches(); no runtime role gains a read.
    expect(pol.rows.sort((a, b) => a.cmd.localeCompare(b.cmd))).toEqual([
      { cmd: 'INSERT', roles: ['portal_api'] },
      { cmd: 'SELECT', roles: ['portal_owner'] },
    ]);
  });

  it('the API can only INSERT: no SELECT, UPDATE, DELETE or TRUNCATE', async () => {
    const privs = await seed.admin.query<{ p: string; api: boolean; sync: boolean; auth: boolean }>(
      `SELECT p,
              has_table_privilege('portal_api', 'analytics.event', p) AS api,
              has_table_privilege('portal_sync', 'analytics.event', p) AS sync,
              has_table_privilege('portal_auth', 'analytics.event', p) AS auth
         FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p`,
    );
    const by = Object.fromEntries(privs.rows.map((r) => [r.p, r]));
    expect(by['INSERT']?.api).toBe(true);
    for (const p of ['SELECT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
      expect(by[p]?.api).toBe(false);
    expect([by['SELECT']?.sync, by['DELETE']?.sync, by['INSERT']?.sync]).toEqual([
      true,
      true,
      false,
    ]);
    for (const r of privs.rows) expect(r.auth).toBe(false);
  });

  it('a partner session cannot SELECT events, not even its own firm', async () => {
    await api.query(ev(firmA, personA));
    const got = await asPartner(firmA, () =>
      code(api.query('SELECT count(*) FROM analytics.event WHERE firm_id = $1', [firmA])),
    );
    expect(got).toBe('42501');
    const views = await asPartner(firmA, () =>
      code(api.query('SELECT * FROM analytics.daily_active_dealers')),
    );
    expect(views).toBe('42501');
    for (const sql of [
      `UPDATE analytics.event SET kind = 'login' WHERE firm_id = '${firmA}'`,
      `DELETE FROM analytics.event WHERE firm_id = '${firmA}'`,
    ])
      expect(await asPartner(firmA, () => code(api.query(sql)))).toBe('42501');
    // INSERT ... RETURNING would read: refused too.
    expect(await code(api.query(`${ev(firmA, personA)} RETURNING id`))).toBe('42501');
  });

  it('auth sees nothing, owner no event but a search; sync (reporting) reads and deletes', async () => {
    expect(await code(auth.query('SELECT 1 FROM analytics.event'))).toBe('42501');
    // Only this file's own firms: other test files (home-polish-schema) write and delete search
    // events on the same database while this one runs, so a bare count races with them.
    const o = await owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM analytics.event WHERE firm_id = ANY($1)',
      [[firmA, firmB]],
    );
    expect(o.rows[0]?.n).toBe(0); // FORCE RLS; the owner's one policy covers search events only
    const nonSearch = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM analytics.event WHERE kind <> 'search'`,
    );
    expect(nonSearch.rows[0]?.n).toBe(0);
    await api.query(ev(firmB, personA, 'login'));
    const s = await seed.sync.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM analytics.event WHERE firm_id = ANY($1)',
      [[firmA, firmB]],
    );
    expect(s.rows[0]?.n).toBeGreaterThanOrEqual(2);
    for (const v of [
      'daily_active_dealers',
      'zero_result_searches',
      'product_views_vs_orders',
      'cart_abandonment',
    ])
      expect(await code(seed.sync.query(`SELECT * FROM analytics.${v} LIMIT 1`))).toBe('ok');
  });

  it('the kind list matches @mygronext/shared, reserved scheme kinds included', async () => {
    for (const k of USAGE_EVENT_KINDS)
      expect(await code(api.query(ev(firmA, personA, k)))).toBe('ok');
    expect(await code(api.query(ev(firmA, personA, 'photo_gallery_swipe')))).toBe('23514');
  });

  it('checks: client, subject pair, props an object of at most 1 KB', async () => {
    const ins = (cols: string, vals: string) =>
      code(
        api.query(
          `INSERT INTO analytics.event (firm_id, person_id, kind, ${cols})
           VALUES ('${firmA}', '${personA}', 'search', ${vals})`,
        ),
      );
    expect(await ins('client', `'desktop'`)).toBe('23514');
    expect(await ins('client, subject_type', `'web', 'product'`)).toBe('23514');
    expect(await ins('client, props', `'web', '[1]'::jsonb`)).toBe('23514');
    expect(await ins('client, props', `'web', jsonb_build_object('q', repeat('x', 1100))`)).toBe(
      '23514',
    );
    expect(await ins('client, props', `'web', '{"q":"hp laptop","results":0}'::jsonb`)).toBe('ok');
    expect(await ins('client, request_id', `'web', 'bad id with spaces'`)).toBe('23514');
  });

  it('views count what they should', async () => {
    const firm = await seed.firm();
    const person = await seed.person();
    await api.query(
      `INSERT INTO analytics.event (firm_id, person_id, client, kind, props)
       VALUES ($1, $2, 'web', 'search', '{"q":"zzq-none","results":0,"fix":"none","exact":false}')`,
      [firm, person],
    );
    const z = await seed.sync.query<{ searches: string }>(
      `SELECT searches FROM analytics.zero_result_searches WHERE query = 'zzq-none'`,
    );
    expect(Number(z.rows[0]?.searches)).toBeGreaterThanOrEqual(1);
    await api.query(ev(firm, person, 'cart_add'));
    const c = await seed.sync.query<{ adding: string; abandoned: string }>(
      `SELECT people_adding AS adding, abandoned FROM analytics.cart_abandonment
        WHERE day = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
    );
    expect(Number(c.rows[0]?.adding)).toBeGreaterThanOrEqual(1);
    expect(Number(c.rows[0]?.abandoned)).toBeGreaterThanOrEqual(1);
    const d = await seed.sync.query<{ firms: string }>(
      `SELECT firms FROM analytics.daily_active_dealers
        WHERE day = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
    );
    expect(Number(d.rows[0]?.firms)).toBeGreaterThanOrEqual(1);
  });

  it('PUBLIC has no usage on the analytics schema', async () => {
    const r = await seed.admin.query<{ ok: boolean }>(
      `SELECT has_schema_privilege('public', 'analytics', 'USAGE') AS ok`,
    );
    expect(r.rows[0]?.ok).toBe(false);
  });
});
