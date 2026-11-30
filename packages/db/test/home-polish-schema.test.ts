import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 406 (migration 055): recent views and search history are per person within the firm,
// forced RLS as the cart; Trending is a SECURITY DEFINER function returning words only.
let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;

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

/** Inside asPartner: one statement under a savepoint, so a refusal does not end the test's tx. */
async function tryIn(sql: string, params: unknown[]): Promise<string> {
  await api.query('SAVEPOINT s');
  const c = await code(api.query(sql, params));
  await api.query(c === 'ok' ? 'RELEASE SAVEPOINT s' : 'ROLLBACK TO SAVEPOINT s');
  return c;
}

const search = (firm: string, person: string, q: string, results = 3, fix = 'none', ago = '0') =>
  api.query(
    `INSERT INTO analytics.event (firm_id, person_id, client, kind, props, occurred_at)
     VALUES ($1, $2, 'web', 'search',
             jsonb_build_object('q', $3::text, 'results', $4::int, 'fix', $5::text, 'exact', false),
             now() - ($6 || ' days')::interval)`,
    [firm, person, q, results, fix, ago],
  );

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
});

afterAll(async () => {
  await seed.admin.query('DELETE FROM dealer.recent_view WHERE firm_id = ANY($1)', [
    [firmA, firmB],
  ]);
  await seed.admin.query('DELETE FROM dealer.search_history WHERE firm_id = ANY($1)', [
    [firmA, firmB],
  ]);
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

describe('recent views and search history (migration 055, Ruling 406)', () => {
  it('both tables are forced-RLS with the dealer_scope policy', async () => {
    const r = await seed.admin.query<{ t: string; r: boolean; f: boolean; p: string[] }>(
      `SELECT c.relname AS t, c.relrowsecurity AS r, c.relforcerowsecurity AS f,
              array(SELECT policyname::text FROM pg_policies p
                     WHERE p.schemaname = 'dealer' AND p.tablename = c.relname) AS p
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname IN ('recent_view', 'search_history')
        ORDER BY 1`,
    );
    expect(r.rows).toEqual([
      { t: 'recent_view', r: true, f: true, p: ['dealer_scope'] },
      { t: 'search_history', r: true, f: true, p: ['dealer_scope'] },
    ]);
  });

  it('two-firm leak: a session reads and writes only its own firm', async () => {
    await asPartner(firmA, async () => {
      await api.query(
        `INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref) VALUES ($1, $2, 'product', 'I-1')`,
        [firmA, personA],
      );
      await api.query(
        `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'hp laptop')`,
        [firmA, personA],
      );
      // Another firm's row is refused by the policy's check.
      expect(
        await tryIn(
          `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'x')`,
          [firmB, personB],
        ),
      ).toBe('42501');
      const n = await api.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM dealer.search_history',
      );
      expect(n.rows[0]?.n).toBe(1);
    });
    await asPartner(firmB, async () => {
      const n = await api.query<{ n: number }>(
        `SELECT (SELECT count(*) FROM dealer.recent_view WHERE firm_id = $1)::int
              + (SELECT count(*) FROM dealer.search_history WHERE firm_id = $1)::int AS n`,
        [firmA],
      );
      expect(n.rows[0]?.n).toBe(0);
    });
    // No key at all: nothing.
    const none = await api.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dealer.recent_view',
    );
    expect(none.rows[0]?.n).toBe(0);
  });

  it('checks: kind, ref and q lengths, one row per thing', async () => {
    await asPartner(firmA, async () => {
      const ins = (sql: string) => tryIn(sql, [firmA, personA]);
      expect(
        await ins(
          `INSERT INTO dealer.recent_view (firm_id, person_id, kind, ref) VALUES ($1, $2, 'brand', 'x')`,
        ),
      ).toBe('23514');
      expect(
        await ins(
          `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, repeat('x', 121))`,
        ),
      ).toBe('23514');
      expect(
        await ins(`INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, '')`),
      ).toBe('23514');
      await ins(`INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'tv')`);
      expect(
        await ins(
          `INSERT INTO dealer.search_history (firm_id, person_id, q) VALUES ($1, $2, 'tv')`,
        ),
      ).toBe('23505');
    });
  });

  it('grants: the API owns them; sync reads and purges; auth nothing', async () => {
    const r = await seed.admin.query<{
      t: string;
      p: string;
      api: boolean;
      sync: boolean;
      auth: boolean;
    }>(
      `SELECT t, p,
              has_table_privilege('portal_api', t, p) AS api,
              has_table_privilege('portal_sync', t, p) AS sync,
              has_table_privilege('portal_auth', t, p) AS auth
         FROM unnest(ARRAY['dealer.recent_view', 'dealer.search_history']) t,
              unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p`,
    );
    for (const row of r.rows) {
      expect(row.api, `${row.t} ${row.p}`).toBe(row.p !== 'TRUNCATE');
      expect(row.sync, `${row.t} ${row.p}`).toBe(row.p === 'SELECT' || row.p === 'DELETE');
      expect(row.auth, `${row.t} ${row.p}`).toBe(false);
    }
  });

  // Security review 30-11: 5 firms (was 2), so a word never points at a small set of dealers.
  it('trending: words searched by 5+ firms in 7 days that found something; nothing else', async () => {
    const tag = `zt${seed.run}`;
    const firmC = await seed.firm();
    const firmD = await seed.firm();
    const firmE = await seed.firm();
    const personC = await seed.person();
    const five = [firmA, firmB, firmC, firmD, firmE];
    // Five firms, three people: shows.
    for (const [i, f] of five.entries())
      await search(f, [personA, personB, personC][i % 3] ?? personA, `${tag} fridge`);
    // Five firms, two people: shows, ranked below.
    for (const [i, f] of five.entries())
      await search(f, i % 2 === 0 ? personA : personB, `${tag} laptop`);
    // Four firms only, many people and times: never shows.
    for (const f of five.slice(0, 4)) {
      await search(f, personA, `${tag} four`);
      await search(f, personB, `${tag} four`);
      await search(f, personC, `${tag} four`);
    }
    // One firm only, many times: never shows.
    for (let i = 0; i < 5; i += 1) await search(firmA, personA, `${tag} secret`);
    // Nothing found, or corrected (a typo), or older than 7 days: never shows.
    for (const f of five) {
      await search(f, personA, `${tag} zero`, 0);
      await search(f, personB, `${tag} frdge`, 3, 'corrected');
      await search(f, personA, `${tag} old`, 3, 'none', '8');
    }
    const r = await api.query<{ q: string }>('SELECT q FROM analytics.trending_searches(7, 5, 20)');
    const mine = r.rows.map((x) => x.q).filter((q) => q.startsWith(tag));
    expect(mine).toEqual([`${tag} fridge`, `${tag} laptop`]);
    // Words only: the function's one column.
    const res = await seed.admin.query<{ r: string }>(
      `SELECT pg_get_function_result('analytics.trending_searches(int, int, int)'::regprocedure) AS r`,
    );
    expect(res.rows[0]?.r).toBe('TABLE(q text)');
    // A minimum below 5 firms is raised to 5.
    for (const min of [1, 2, 4]) {
      const low = await api.query<{ q: string }>(
        'SELECT q FROM analytics.trending_searches(7, $1, 20)',
        [min],
      );
      const got = low.rows.map((x) => x.q);
      expect(got, String(min)).not.toContain(`${tag} four`);
      expect(got, String(min)).not.toContain(`${tag} secret`);
    }
    await seed.sync.query(`DELETE FROM analytics.event WHERE props ->> 'q' LIKE $1`, [`${tag}%`]);
  });

  it('the API still cannot read events; auth cannot call trending', async () => {
    expect(await code(api.query('SELECT 1 FROM analytics.event LIMIT 1'))).toBe('42501');
    expect(await code(auth.query('SELECT * FROM analytics.trending_searches(7, 2, 8)'))).toBe(
      '42501',
    );
    const fn = await seed.admin.query<{ definer: boolean; cfg: string[] }>(
      `SELECT p.prosecdef AS definer, p.proconfig AS cfg FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'analytics' AND p.proname = 'trending_searches'`,
    );
    expect(fn.rows[0]?.definer).toBe(true);
    expect(fn.rows[0]?.cfg).toEqual(['search_path=pg_catalog, pg_temp']);
  });

  it('search_history_clear is an allowed event kind', async () => {
    expect(
      await code(
        api.query(
          `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES ($1, $2, 'web', 'search_history_clear')`,
          [firmA, personA],
        ),
      ),
    ).toBe('ok');
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [schema.recentView, schema.searchHistory]) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema ?? 'public', cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});
