import { getTableConfig } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// GroNext Schemes (migration 080): shared catalogue tables, per-firm progress and ledger under the
// firm's forced RLS (as every dealer.* table), the pop-up record, the scheme notice kind and the
// Schemes alert group.
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const RW = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
const tag = `SCHS${Date.now().toString(36)}`;

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let schemeId: string;

async function asApi<T>(dealerId: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return await fn(api);
  } finally {
    await api.query('ROLLBACK');
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  await seed.membership(personA, firmA);
  const s = await seed.admin.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
     VALUES ($1, 'Test scheme', 'buy_x_get_y', 'active', '2026-12-01', '2026-12-31') RETURNING id`,
    [`${tag}-1`],
  );
  schemeId = s.rows[0]!.id;
  for (const firm of [firmA, firmB]) {
    const p = await seed.admin.query<{ id: string }>(
      `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, units, updated_at)
       VALUES ($1, $2, 5, now()) RETURNING id`,
      [firm, schemeId],
    );
    await seed.admin.query(
      `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units, effect)
       VALUES ($1, $2, 0, '2026-12-02', 'IN 1', 5, 'counted')`,
      [p.rows[0]!.id, firm],
    );
    await seed.admin.query(
      `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind)
       SELECT $1, $2, $3, 'intro'`,
      [firm, personA, `${tag}-1`],
    );
  }
});

afterAll(async () => {
  await seed.admin.query('DELETE FROM catalogue.scheme WHERE code LIKE $1', [`${tag}-%`]);
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

describe('schemes schema (migration 080)', () => {
  it('the three dealer tables are forced-RLS with one dealer_scope policy', async () => {
    for (const t of ['scheme_progress', 'scheme_line', 'scheme_seen']) {
      const meta = await seed.admin.query<{ r: boolean; f: boolean }>(
        `SELECT relrowsecurity AS r, relforcerowsecurity AS f FROM pg_class WHERE oid = $1::regclass`,
        [`dealer.${t}`],
      );
      expect(meta.rows[0], t).toEqual({ r: true, f: true });
      const pol = await seed.admin.query<{ policyname: string; cmd: string }>(
        `SELECT policyname, cmd FROM pg_policies WHERE schemaname = 'dealer' AND tablename = $1`,
        [t],
      );
      expect(pol.rows, t).toEqual([{ policyname: 'dealer_scope', cmd: 'ALL' }]);
    }
  });

  it("firm A's session sees only its rows; firm B's progress, ledger and seen are invisible; no key sees none", async () => {
    for (const t of ['scheme_progress', 'scheme_line', 'scheme_seen']) {
      const a = await asApi(firmA, (c) =>
        c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`),
      );
      expect(
        a.rows.map((r) => r.firm_id),
        t,
      ).toEqual([firmA]);
      const b = await asApi(firmB, (c) =>
        c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`),
      );
      expect(
        b.rows.map((r) => r.firm_id),
        t,
      ).toEqual([firmB]);
      expect((await asApi(null, (c) => c.query(`SELECT 1 FROM dealer.${t}`))).rowCount, t).toBe(0);
    }
    // the API cannot record a pop-up for another firm
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind) VALUES ($1, $2, 'X', 'intro')`,
          [firmB, personA],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('grants: the API reads schemes and progress and only inserts pop-up records; the sync writes content and purges seen; auth nothing', async () => {
    const want: Record<string, { api: string[]; sync: string[] }> = {
      'catalogue.scheme': { api: ['SELECT'], sync: RW },
      'catalogue.scheme_slab': { api: ['SELECT'], sync: RW },
      'catalogue.scheme_item': { api: ['SELECT'], sync: RW },
      'catalogue.scheme_sync_state': { api: ['SELECT'], sync: RW },
      'dealer.scheme_progress': { api: ['SELECT'], sync: RW },
      'dealer.scheme_line': { api: ['SELECT'], sync: RW },
      'dealer.scheme_seen': { api: ['SELECT', 'INSERT'], sync: ['SELECT', 'DELETE'] },
    };
    for (const [t, w] of Object.entries(want)) {
      const r = await seed.admin.query<{ p: string; api: boolean; sync: boolean; auth: boolean }>(
        `SELECT p, has_table_privilege('portal_api', $1, p) AS api,
                has_table_privilege('portal_sync', $1, p) AS sync,
                has_table_privilege('portal_auth', $1, p) AS auth
           FROM unnest($2::text[]) p`,
        [t, PRIVS],
      );
      for (const row of r.rows) {
        expect(row.api, `${t} api ${row.p}`).toBe(w.api.includes(row.p));
        expect(row.sync, `${t} sync ${row.p}`).toBe(w.sync.includes(row.p));
        expect(row.auth, `${t} auth ${row.p}`).toBe(false);
      }
    }
  });

  it('checks refuse a bad kind, dates, slab, effect and pop-up kind; no NLC, cost or approver column exists', async () => {
    const bad = [
      `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
       VALUES ('${tag}-b1', 't', 'mystery', 'active', '2026-12-01', '2026-12-31')`,
      `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
       VALUES ('${tag}-b2', 't', 'buy_x_get_y', 'active', '2026-12-31', '2026-12-01')`,
      `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
       VALUES ('bad code!', 't', 'buy_x_get_y', 'active', '2026-12-01', '2026-12-31')`,
      `INSERT INTO catalogue.scheme_slab (scheme_id, ord, block_size) VALUES ('${schemeId}', 0, 0)`,
      `INSERT INTO catalogue.scheme_slab (scheme_id, ord, reward_options)
       VALUES ('${schemeId}', 0, ARRAY['cash'])`,
      `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at, reward_choice)
       VALUES ('${firmA}', '${schemeId}', now(), 'gold')`,
      `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units, effect)
       SELECT id, firm_id, 9, '2026-12-02', 'x', 1, 'bonus' FROM dealer.scheme_progress LIMIT 1`,
      `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind)
       VALUES ('${firmA}', '${personA}', 'X', 'milestone')`,
    ];
    for (const q of bad)
      await expect(seed.admin.query(q), q).rejects.toThrow(/check constraint|violates/);
    const cols = await seed.admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE (table_schema, table_name) IN (('catalogue','scheme'), ('catalogue','scheme_slab'),
              ('catalogue','scheme_item'), ('dealer','scheme_progress'), ('dealer','scheme_line'))`,
    );
    expect(
      cols.rows
        .map((c) => c.column_name)
        .filter((n) => /nlc|cost|fund|approv|deviat|stock/i.test(n)),
    ).toEqual([]);
  });

  it('deleting a scheme removes its slabs, items, progress and ledger', async () => {
    const s = await seed.admin.query<{ id: string }>(
      `INSERT INTO catalogue.scheme (code, title, kind, status, valid_from, valid_to)
       VALUES ($1, 't', 'price_support', 'active', '2026-12-01', '2026-12-31') RETURNING id`,
      [`${tag}-del`],
    );
    const id = s.rows[0]!.id;
    await seed.admin.query(`INSERT INTO catalogue.scheme_item VALUES ($1, 'I-1')`, [id]);
    await seed.admin.query(`INSERT INTO catalogue.scheme_slab (scheme_id, ord) VALUES ($1, 0)`, [
      id,
    ]);
    const p = await seed.admin.query<{ id: string }>(
      `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, updated_at) VALUES ($1, $2, now()) RETURNING id`,
      [firmA, id],
    );
    await seed.admin.query(
      `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units, effect)
       VALUES ($1, $2, 0, '2026-12-02', 'IN 2', 1, 'counted')`,
      [p.rows[0]!.id, firmA],
    );
    await seed.admin.query('DELETE FROM catalogue.scheme WHERE id = $1', [id]);
    for (const [t, col] of [
      ['catalogue.scheme_item', 'scheme_id'],
      ['catalogue.scheme_slab', 'scheme_id'],
      ['dealer.scheme_progress', 'scheme_id'],
      ['dealer.scheme_line', 'progress_id'],
    ] as const) {
      const n = await seed.admin.query(`SELECT 1 FROM ${t} WHERE ${col} = $1`, [
        col === 'progress_id' ? p.rows[0]!.id : id,
      ]);
      expect(n.rowCount, t).toBe(0);
    }
  });

  it('the notification table takes a scheme notice (code + event) and refuses a malformed one', async () => {
    const ins = (o: { kind?: string; ref?: string | null; ev?: string | null; key: string }) =>
      seed.admin.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, scheme_event)
         VALUES ($1, $2, $3, $4, 'Test', $5)`,
        [
          firmA,
          o.kind ?? 'scheme',
          o.key,
          o.ref === undefined ? 'S1' : o.ref,
          o.ev === undefined ? 'new' : o.ev,
        ],
      );
    await ins({ key: `scheme:${tag}:new` });
    await expect(ins({ key: `scheme:${tag}:x1`, ev: null })).rejects.toThrow(/check constraint/);
    await expect(ins({ key: `scheme:${tag}:x2`, ref: null })).rejects.toThrow(/check constraint/);
    await expect(ins({ key: `scheme:${tag}:x3`, ev: 'bonus' })).rejects.toThrow(/check constraint/);
    await expect(ins({ kind: 'offer', ref: 'O1', key: `offer:${tag}`, ev: 'new' })).rejects.toThrow(
      /check constraint/,
    );
    // api reads the new column
    const r = await asApi(firmA, (c) =>
      c.query(`SELECT scheme_event FROM dealer.notification WHERE scheme_event IS NOT NULL`),
    );
    expect(r.rows).toEqual([{ scheme_event: 'new' }]);
    await seed.admin.query(`DELETE FROM dealer.notification WHERE event_key LIKE $1`, [`%${tag}%`]);
  });

  it('the Schemes alert group is accepted in notify_pref', async () => {
    await seed.admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, ARRAY['schemes', 'orders'])`,
      [firmA, personA],
    );
    await expect(
      seed.admin.query(
        `UPDATE dealer.notify_pref SET enabled = ARRAY['bogus'] WHERE firm_id = $1`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    await seed.admin.query(`DELETE FROM dealer.notify_pref WHERE firm_id = $1`, [firmA]);
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [
      schema.catalogueScheme,
      schema.catalogueSchemeSlab,
      schema.catalogueSchemeItem,
      schema.catalogueSchemeSyncState,
      schema.catalogueNotifySettings,
      schema.schemeProgress,
      schema.schemeLine,
      schema.schemeSeen,
    ]) {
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

describe('notify settings and broadcasts (migration 081)', () => {
  it('catalogue.notify_settings: one row, the API reads it, the sync writes it, nobody else', async () => {
    const r = await seed.admin.query<{ p: string; api: boolean; sync: boolean; auth: boolean }>(
      `SELECT p, has_table_privilege('portal_api', 'catalogue.notify_settings', p) AS api,
              has_table_privilege('portal_sync', 'catalogue.notify_settings', p) AS sync,
              has_table_privilege('portal_auth', 'catalogue.notify_settings', p) AS auth
         FROM unnest($1::text[]) p`,
      [PRIVS],
    );
    for (const row of r.rows) {
      expect(row.api, row.p).toBe(row.p === 'SELECT');
      expect(row.sync, row.p).toBe(RW.includes(row.p));
      expect(row.auth, row.p).toBe(false);
    }
    await seed.admin.query('DELETE FROM catalogue.notify_settings');
    await seed.admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, quiet_from, quiet_to) VALUES (true, now(), 1260, 540)`,
    );
    await expect(
      seed.admin.query(
        `INSERT INTO catalogue.notify_settings (id, synced_at) VALUES (false, now())`,
      ),
    ).rejects.toThrow(/check constraint|duplicate/);
    for (const bad of [
      `UPDATE catalogue.notify_settings SET quiet_from = 2000`,
      `UPDATE catalogue.notify_settings SET quiet_to = NULL`,
      `UPDATE catalogue.notify_settings SET broadcast_daily_cap = 0`,
    ])
      await expect(seed.admin.query(bad), bad).rejects.toThrow(/check constraint/);
    await seed.admin.query('DELETE FROM catalogue.notify_settings');
  });

  it('a broadcast notice carries title, text, where it opens and its type; malformed ones are refused', async () => {
    const ins = (o: {
      opens?: string | null;
      ref?: string | null;
      body?: string | null;
      type?: string | null;
      key: string;
    }) =>
      seed.admin.query(
        `INSERT INTO dealer.notification (firm_id, kind, event_key, name, body, opens, ref, broadcast_type)
         VALUES ($1, 'broadcast', $2, 'Title', $3, $4, $5, $6)`,
        [
          firmA,
          o.key,
          o.body === undefined ? 'Text' : o.body,
          o.opens === undefined ? 'home' : o.opens,
          o.ref === undefined ? null : o.ref,
          o.type === undefined ? 'broadcast' : o.type,
        ],
      );
    await ins({ key: `broadcast:${tag}1` });
    await ins({ key: `broadcast:${tag}2`, opens: 'product', ref: 'I-1' });
    await ins({ key: `broadcast:ann:${tag}3`, type: 'announcement' });
    await expect(ins({ key: `broadcast:${tag}4`, opens: 'product', ref: null })).rejects.toThrow(
      /check constraint/,
    );
    await expect(ins({ key: `broadcast:${tag}5`, opens: 'orders' })).rejects.toThrow(
      /check constraint/,
    );
    await expect(ins({ key: `broadcast:${tag}6`, body: null })).rejects.toThrow(/check constraint/);
    await expect(ins({ key: `broadcast:${tag}7`, type: null })).rejects.toThrow(/check constraint/);
    await expect(ins({ key: `broadcast:${tag}8`, body: 'x'.repeat(181) })).rejects.toThrow(
      /check constraint/,
    );
    await expect(ins({ key: `broadcast:${tag}1` })).rejects.toThrow(/duplicate key/);
    const r = await asApi(firmA, (c) =>
      c.query(
        `SELECT body, opens, broadcast_type FROM dealer.notification WHERE broadcast_type IS NOT NULL ORDER BY broadcast_type`,
      ),
    );
    expect(r.rowCount).toBe(3);
    await seed.admin.query(`DELETE FROM dealer.notification WHERE event_key LIKE $1`, [`%${tag}%`]);
  });

  it('the Announcements alert group is accepted in notify_pref', async () => {
    await seed.admin.query(
      `INSERT INTO dealer.notify_pref (firm_id, person_id, enabled) VALUES ($1, $2, ARRAY['announcements'])`,
      [firmA, personA],
    );
    await seed.admin.query(`DELETE FROM dealer.notify_pref WHERE firm_id = $1`, [firmA]);
  });
});
