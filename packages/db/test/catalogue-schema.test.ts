import { randomUUID } from 'node:crypto';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 6 catalogue schema (migration 019).
const CATALOGUE = ['brand', 'item_group', 'item', 'photo', 'sync_state', 'search_miss'] as const;
const FIRM_TABLES = ['price_view', 'bought_item'] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;
let itemId: string;
const tag = randomUUID().slice(0, 8);

/** Run statements as portal_api in one transaction with app.dealer_id set (or not); rolls back. */
async function asApi<T extends pg.QueryResultRow>(
  dealerId: string | null,
  fn: (c: pg.Client) => Promise<T[]>,
): Promise<T[]> {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return await fn(api);
  } finally {
    await api.query('ROLLBACK');
  }
}

/** Price views are written only by the API (portal_sync may only read and prune them). */
async function recordView(firm: string, item: string): Promise<void> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    await api.query(
      `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on) VALUES ($1, $2, '2026-11-22')`,
      [firm, item],
    );
    await api.query('COMMIT');
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  const s = seed.sync;
  const b = await s.query<{ id: string }>(
    `INSERT INTO catalogue.brand (code, slug, name) VALUES ($1, $2, 'Test Brand') RETURNING id`,
    [`B-${tag}`, `brand-${tag}`],
  );
  const g = await s.query<{ id: string }>(
    `INSERT INTO catalogue.item_group (code, slug, name, category)
     VALUES ($1, $2, 'Test Group', 'IT') RETURNING id`,
    [`G-${tag}`, `group-${tag}`],
  );
  const i = await s.query<{ id: string }>(
    `INSERT INTO catalogue.item
       (code, name, model, brand_id, group_id, created_on, nlc_incl_gst, search, synced_at)
     VALUES ($1, 'Laptop i5 16GB 512GB', 'LX-15', $2, $3, '2026-11-01', 52000, $4, now())
     RETURNING id`,
    [`I-${tag}`, b.rows[0]?.id, g.rows[0]?.id, `laptop i5 16gb 512gb lx-15 ${tag}`],
  );
  itemId = i.rows[0]?.id ?? '';
  for (const f of [firmA, firmB]) {
    await recordView(f, itemId);
    await s.query(
      `INSERT INTO dealer.bought_item (firm_id, item_code, last_on) VALUES ($1, $2, '2026-11-01')`,
      [f, `I-${tag}`],
    );
  }
});

afterAll(async () => {
  try {
    const s = seed.sync;
    await s.query('DELETE FROM dealer.bought_item WHERE firm_id = ANY($1)', [[firmA, firmB]]);
    await s.query('DELETE FROM dealer.price_view WHERE firm_id = ANY($1)', [[firmA, firmB]]);
    await s.query('DELETE FROM catalogue.item WHERE code = $1', [`I-${tag}`]);
    await s.query('DELETE FROM catalogue.item_group WHERE code = $1', [`G-${tag}`]);
    await s.query('DELETE FROM catalogue.brand WHERE code = $1', [`B-${tag}`]);
    await s.query(`DELETE FROM catalogue.search_miss WHERE query LIKE $1`, [`%${tag}%`]);
  } finally {
    await api.end();
    await seed.close();
  }
});

describe('catalogue schema (migration 019)', () => {
  it('catalogue tables are readable by the api and written only by sync', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('catalogue.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...CATALOGUE], PRIVS],
    );
    expect(r.rows).toHaveLength(CATALOGUE.length * 3 * PRIVS.length);
    for (const row of r.rows) {
      let want: boolean;
      if (row.role === 'portal_auth') want = false;
      else if (row.role === 'portal_sync')
        want = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(row.priv);
      // search_miss: column grants only (table-level has_table_privilege is false), see below
      else want = row.t !== 'search_miss' && row.priv === 'SELECT';
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(want);
    }
    const usage = await seed.admin.query<{ role: string; ok: boolean }>(
      `SELECT role, has_schema_privilege(role, 'catalogue', 'USAGE') AS ok
         FROM unnest(ARRAY['portal_api','portal_sync','portal_auth','public']) role`,
    );
    expect(Object.fromEntries(usage.rows.map((x) => [x.role, x.ok]))).toEqual({
      portal_api: true,
      portal_sync: true,
      portal_auth: false,
      public: false,
    });
    const rows = await asApi(
      null,
      async (c) => (await c.query('SELECT * FROM catalogue.item')).rows,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const sql of [
      `INSERT INTO catalogue.brand (code, slug, name) VALUES ('x', 'x', 'x')`,
      `UPDATE catalogue.item SET nlc_incl_gst = 0`,
      `DELETE FROM catalogue.photo`,
      `UPDATE catalogue.sync_state SET items = 0`,
      `DELETE FROM catalogue.search_miss`,
      `CREATE TABLE catalogue.t_probe (i int)`,
    ])
      await expect(api.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it('the api can only count search misses (upsert), not edit or remove them', async () => {
    const upsert = `INSERT INTO catalogue.search_miss (day, query) VALUES ('2026-11-22', $1)
                    ON CONFLICT (day, query) DO UPDATE SET count = search_miss.count + 1`;
    const q = `no such thing ${tag}`;
    await api.query(upsert, [q]);
    await api.query(upsert, [q]);
    const r = await seed.sync.query<{ count: number }>(
      'SELECT count FROM catalogue.search_miss WHERE query = $1',
      [q],
    );
    expect(r.rows).toEqual([{ count: 2 }]);
    await expect(
      api.query(`UPDATE catalogue.search_miss SET query = 'x' WHERE query = $1`, [q]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      api.query(
        `INSERT INTO catalogue.search_miss (day, query, count) VALUES ('2026-11-22', $1, 9)`,
        [`${q} 2`],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      api.query(`INSERT INTO catalogue.search_miss (day, query) VALUES ('2026-11-22', $1)`, [
        `${'x'.repeat(61)}${tag}`,
      ]),
    ).rejects.toThrow(/check constraint/);
  });

  it('price_view and bought_item are forced-RLS and scoped', async () => {
    const meta = await seed.admin.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname = ANY($1)`,
      [[...FIRM_TABLES]],
    );
    expect(meta.rows.map((r) => r.relname).sort()).toEqual([...FIRM_TABLES].sort());
    for (const r of meta.rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
    }
    for (const t of FIRM_TABLES) {
      const sel = async (f: string | null) =>
        (
          await asApi<{ firm_id: string }>(
            f,
            async (c) =>
              (await c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`)).rows,
          )
        ).map((r) => r.firm_id);
      expect(await sel(firmA), t).toEqual([firmA]);
      expect(await sel(firmB), t).toEqual([firmB]);
      expect(await sel(null), t).toEqual([]);
    }
  });

  it("the api records a price view for its own firm only, never firm B's", async () => {
    const ins = `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on) VALUES ($1, $2, '2026-11-23')
                 ON CONFLICT DO NOTHING`;
    const own = await asApi(firmA, async (c) => {
      await c.query(ins, [firmA, itemId]);
      await c.query(ins, [firmA, itemId]); // the same item the same day costs once
      return (await c.query(`SELECT 1 FROM dealer.price_view WHERE viewed_on = '2026-11-23'`)).rows;
    });
    expect(own).toHaveLength(1);
    await expect(
      asApi(firmA, async (c) => (await c.query(ins, [firmB, itemId])).rows),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asApi(null, async (c) => (await c.query(ins, [firmA, itemId])).rows),
    ).rejects.toThrow(/row-level security/);
    for (const sql of [
      `UPDATE dealer.price_view SET viewed_on = viewed_on`,
      `DELETE FROM dealer.price_view`,
      `INSERT INTO dealer.bought_item (firm_id, item_code, last_on) VALUES ('${firmA}', 'x', '2026-11-01')`,
      `UPDATE dealer.bought_item SET last_on = last_on`,
      `DELETE FROM dealer.bought_item`,
    ])
      await expect(
        asApi(firmA, async (c) => (await c.query(sql)).rows),
        sql,
      ).rejects.toThrow(/permission denied/);
  });

  it('per-firm grants are exact', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('dealer.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...FIRM_TABLES], PRIVS],
    );
    const want: Record<string, string[]> = {
      'portal_api price_view': ['SELECT', 'INSERT'],
      'portal_sync price_view': ['SELECT', 'DELETE'],
      'portal_api bought_item': ['SELECT'],
      'portal_sync bought_item': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    };
    for (const row of r.rows)
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(
        (want[`${row.role} ${row.t}`] ?? []).includes(row.priv),
      );
  });

  it('a price view goes when its item leaves the catalogue', async () => {
    const s = seed.sync;
    const i = await s.query<{ id: string }>(
      `INSERT INTO catalogue.item (code, name, brand_id, group_id, created_on, nlc_incl_gst, search, synced_at)
       SELECT $1, 'Gone', brand_id, group_id, created_on, 0, 'gone', now() FROM catalogue.item WHERE id = $2
       RETURNING id`,
      [`I2-${tag}`, itemId],
    );
    const gone = i.rows[0]?.id;
    await recordView(firmA, gone ?? '');
    await s.query(
      `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height)
       VALUES ($1, 0, 'x', '\\x00'::bytea, '\\x00'::bytea, 1, 1)`,
      [gone],
    );
    await s.query('DELETE FROM catalogue.item WHERE id = $1', [gone]);
    const left = await s.query(
      `SELECT (SELECT count(*) FROM dealer.price_view WHERE item_id = $1)::int AS v,
              (SELECT count(*) FROM catalogue.photo WHERE item_id = $1)::int AS p`,
      [gone],
    );
    expect(left.rows[0]).toEqual({ v: 0, p: 0 });
  });

  it('checks: category set, NLC never negative, at most 6 photos, one sync_state row', async () => {
    const s = seed.sync;
    await expect(
      s.query(
        `INSERT INTO catalogue.item_group (code, slug, name, category) VALUES ($1, $2, 'x', 'TOYS')`,
        [`GX-${tag}`, `gx-${tag}`],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`INSERT INTO catalogue.brand (code, slug, name) VALUES ($1, 'Bad Slug', 'x')`, [
        `BX-${tag}`,
      ]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE catalogue.item SET nlc_incl_gst = -1 WHERE id = $1`, [itemId]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(
        `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height)
         VALUES ($1, 6, 'x', '\\x00'::bytea, '\\x00'::bytea, 1, 1)`,
        [itemId],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`INSERT INTO catalogue.sync_state (id, synced_at, items) VALUES (false, now(), 0)`),
    ).rejects.toThrow(/check constraint/);
  });

  it('no stock-like column in catalogue or dealer', async () => {
    const r = await seed.admin.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
    }>(
      `SELECT table_schema, table_name, column_name FROM information_schema.columns
        WHERE table_schema IN ('catalogue', 'dealer')`,
    );
    expect(r.rows.some((c) => c.table_schema === 'catalogue')).toBe(true);
    // The schemes' own thresholds (migration 085: from_qty, to_qty, free_qty, limit_qty) are not stock.
    const SCHEME_THRESHOLDS = new Set([
      'catalogue.scheme_slab.from_qty',
      'catalogue.scheme_slab.to_qty',
      'catalogue.scheme_slab.free_qty',
      'catalogue.scheme.limit_qty',
    ]);
    const bad = r.rows.filter(
      (c) =>
        !SCHEME_THRESHOLDS.has(`${c.table_schema}.${c.table_name}.${c.column_name}`) &&
        /credit_?limit|credit_?line|available|stock|on_?hand|open_?box|warehouse|qty|quantity/i.test(
          c.column_name,
        ),
    );
    expect(bad).toEqual([]);
  });

  it('trigram index exists and serves fragment search', async () => {
    const idx = await seed.admin.query<{ def: string }>(
      `SELECT indexdef AS def FROM pg_indexes WHERE schemaname = 'catalogue' AND tablename = 'item'`,
    );
    expect(idx.rows.map((x) => x.def).join('\n')).toMatch(
      /USING gin \(search catalogue\.gin_trgm_ops\)/,
    );
    const hit = await asApi(
      null,
      async (c) =>
        (
          await c.query<{ id: string }>(
            `SELECT id FROM catalogue.item WHERE search LIKE ALL ($1::text[])`,
            [['%i5%', '%16gb%', '%512%', `%${tag}%`]],
          )
        ).rows,
    );
    expect(hit.map((x) => x.id)).toEqual([itemId]);
    const sim = await asApi(
      null,
      async (c) =>
        (
          await c.query<{ s: number }>(
            `SELECT catalogue.similarity(search, 'laptop i5') AS s FROM catalogue.item WHERE id = $1`,
            [itemId],
          )
        ).rows,
    );
    expect(sim[0]?.s).toBeGreaterThan(0);
  });

  it('schema.ts mirrors the new tables', async () => {
    const tables = [
      schema.catalogueBrand,
      schema.catalogueItemGroup,
      schema.catalogueItem,
      schema.cataloguePhoto,
      schema.catalogueSyncState,
      schema.catalogueSearchMiss,
      schema.priceView,
      schema.boughtItem,
    ];
    for (const t of tables) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema, cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), `${cfg.schema ?? ''}.${cfg.name}`).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});

describe('item HP content (migration 089)', () => {
  it('is a nullable jsonb object, written by sync, read by the api, capped at 64 KB', async () => {
    const s = seed.sync;
    const col = await seed.admin.query<{ data_type: string; is_nullable: string }>(
      `SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'catalogue' AND table_name = 'item' AND column_name = 'hp'`,
    );
    expect(col.rows).toEqual([{ data_type: 'jsonb', is_nullable: 'YES' }]);

    await s.query(`UPDATE catalogue.item SET hp = $1::jsonb WHERE code = $2`, [
      JSON.stringify({ sku: 'A', name: 'N', syncedOn: '2026-12-06' }),
      `I-${tag}`,
    ]);
    const read = await asApi(
      null,
      async (c) =>
        (
          await c.query<{ hp: { sku: string } | null }>(
            `SELECT hp FROM catalogue.item WHERE code = $1`,
            [`I-${tag}`],
          )
        ).rows,
    );
    expect(read[0]?.hp?.sku).toBe('A');
    await expect(
      api.query(`UPDATE catalogue.item SET hp = '{}'::jsonb WHERE code = $1`, [`I-${tag}`]),
    ).rejects.toThrow(/permission denied/);

    await expect(
      s.query(`UPDATE catalogue.item SET hp = $1::jsonb WHERE code = $2`, ['[1]', `I-${tag}`]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      s.query(`UPDATE catalogue.item SET hp = $1::jsonb WHERE code = $2`, [
        JSON.stringify({ x: 'y'.repeat(70000) }),
        `I-${tag}`,
      ]),
    ).rejects.toThrow(/check constraint/);
    await s.query(`UPDATE catalogue.item SET hp = NULL WHERE code = $1`, [`I-${tag}`]);
  });
});
