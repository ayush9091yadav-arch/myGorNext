import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 3 account tables (migration 017): forced RLS, read-only for portal_api.
const TABLES = ['account', 'ledger_line', 'open_item', 'document', 'document_pdf'] as const;

let seed: Seeder;
let api: pg.Client;
let firmA: string;
let firmB: string;

/** Run a query as portal_api in a transaction with app.dealer_id set (or not). */
async function asApi<T extends pg.QueryResultRow>(dealerId: string | null, sql: string) {
  await api.query('BEGIN');
  try {
    if (dealerId !== null)
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [dealerId]);
    return (await api.query<T>(sql)).rows;
  } finally {
    await api.query('ROLLBACK');
  }
}

/** One synthetic row per account table for `firm`, written as portal_sync (BYPASSRLS). */
async function seedFirm(firm: string): Promise<void> {
  const s = seed.sync;
  await s.query(
    `INSERT INTO dealer.account (firm_id, card_name, gstin, window_start, opening, sap_balance, synced_at)
     VALUES ($1, 'Test Partner', NULL, '2026-04-01', 100.00, 250.50, now())`,
    [firm],
  );
  await s.query(
    `INSERT INTO dealer.ledger_line
       (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
     VALUES ($1, 1, '2026-04-02', 'IN', 'T-1', 'test', 150.50, 0, 250.50, false)`,
    [firm],
  );
  await s.query(
    `INSERT INTO dealer.open_item (id, firm_id, kind, code, number, posted_on, due_on, amount, open, seq)
     VALUES ($1, $2, 'document', 'IN', 'T-1', '2026-04-02', '2026-05-02', 150.50, 150.50, 1)`,
    [randomUUID(), firm],
  );
  const doc = await s.query<{ id: string }>(
    `INSERT INTO dealer.document
       (id, firm_id, code, sap_type, doc_entry, number, doc_date, due_on, total, cancelled)
     VALUES ($1, $2, 'IN', 13, 1, 'T-1', '2026-04-02', NULL, 150.50, false) RETURNING id`,
    [randomUUID(), firm],
  );
  await s.query(
    `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
     VALUES ($1, $2, '\\x25504446'::bytea, 'test', 'test-key', now())`,
    [doc.rows[0]?.id, firm],
  );
}

async function clearFirms(): Promise<void> {
  const ids = [firmA, firmB].filter((x) => x !== undefined);
  for (const t of ['document_pdf', 'document', 'open_item', 'ledger_line', 'account'])
    await seed.sync.query(`DELETE FROM dealer.${t} WHERE firm_id = ANY($1)`, [ids]);
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  firmA = await seed.firm();
  firmB = await seed.firm();
  await seedFirm(firmA);
  await seedFirm(firmB);
});

afterAll(async () => {
  try {
    await clearFirms();
  } finally {
    await api.end();
    await seed.close();
  }
});

describe('account tables (migration 017)', () => {
  it('every new dealer table is forced-RLS and scoped', async () => {
    const meta = await seed.admin.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'dealer' AND c.relname = ANY($1)`,
      [[...TABLES]],
    );
    expect(meta.rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const r of meta.rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
    }
    for (const t of TABLES) {
      const rows = await asApi<{ firm_id: string }>(firmA, `SELECT firm_id FROM dealer.${t}`);
      expect(
        rows.map((r) => r.firm_id),
        t,
      ).toEqual([firmA]);
      const b = await asApi<{ firm_id: string }>(firmB, `SELECT firm_id FROM dealer.${t}`);
      expect(
        b.map((r) => r.firm_id),
        t,
      ).toEqual([firmB]);
      expect(await asApi(null, `SELECT * FROM dealer.${t}`), t).toHaveLength(0);
      expect(await asApi('', `SELECT * FROM dealer.${t}`), t).toHaveLength(0);
    }
  });

  it('portal_api cannot write account tables', async () => {
    for (const t of TABLES) {
      const key = t === 'document_pdf' ? 'document_id' : 'firm_id';
      await expect(
        api.query(`INSERT INTO dealer.${t} (${key}) VALUES ($1)`, [randomUUID()]),
        t,
      ).rejects.toThrow(/permission denied/);
      await expect(api.query(`UPDATE dealer.${t} SET firm_id = firm_id`), t).rejects.toThrow(
        /permission denied/,
      );
      await expect(api.query(`DELETE FROM dealer.${t}`), t).rejects.toThrow(/permission denied/);
    }
  });

  it('portal_sync has exactly SELECT/INSERT/UPDATE/DELETE; portal_api only SELECT', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('dealer.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t,
              unnest(ARRAY['portal_api','portal_sync']) role,
              unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p`,
      [[...TABLES]],
    );
    for (const row of r.rows) {
      const want =
        row.role === 'portal_api'
          ? row.priv === 'SELECT'
          : ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(row.priv);
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(want);
    }
  });

  it('document keeps its id on upsert', async () => {
    const before = await seed.sync.query<{ id: string }>(
      `SELECT id FROM dealer.document WHERE firm_id = $1 AND sap_type = 13 AND doc_entry = 1`,
      [firmA],
    );
    const after = await seed.sync.query<{ id: string; total: string }>(
      `INSERT INTO dealer.document
         (firm_id, code, sap_type, doc_entry, number, doc_date, due_on, total, cancelled)
       VALUES ($1, 'IN', 13, 1, 'T-1', '2026-04-02', NULL, 99.99, true)
       ON CONFLICT (firm_id, sap_type, doc_entry) DO UPDATE
         SET total = EXCLUDED.total, cancelled = EXCLUDED.cancelled
       RETURNING id, total`,
      [firmA],
    );
    expect(after.rows[0]?.id).toBe(before.rows[0]?.id);
    expect(after.rows[0]?.total).toBe('99.99');
    const pdf = await seed.sync.query('SELECT 1 FROM dealer.document_pdf WHERE document_id = $1', [
      before.rows[0]?.id,
    ]);
    expect(pdf.rowCount).toBe(1);
  });

  it("document_pdf cannot point at another firm's document", async () => {
    const doc = await seed.sync.query<{ id: string }>(
      `INSERT INTO dealer.document
         (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
       VALUES ($1, 'CN', 14, 2, 'T-2', '2026-04-03', 10.00, false) RETURNING id`,
      [firmA],
    );
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.document_pdf (document_id, firm_id, bytes, sha256, source_key, published_at)
         VALUES ($1, $2, '\\x25504446'::bytea, 'test', 'test-key', now())`,
        [doc.rows[0]?.id, firmB],
      ),
    ).rejects.toThrow(/foreign key constraint/);
  });

  it('open_item ids default to a random uuid', async () => {
    const r = await seed.sync.query<{ id: string }>(
      `INSERT INTO dealer.open_item (firm_id, kind, code, number, posted_on, amount, open, seq)
       VALUES ($1, 'document', 'CN', 'T-3', '2026-04-03', 5.00, 5.00, 2) RETURNING id`,
      [firmA],
    );
    expect(r.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects document codes outside the standard set', async () => {
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.ledger_line
           (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
         VALUES ($1, 99, '2026-04-02', 'INV', 'x', 'x', 0, 0, 0, false)`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.document
           (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
         VALUES ($1, 'RCT', 13, 99, 'x', '2026-04-02', 0, false)`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      seed.sync.query(
        `INSERT INTO dealer.document
           (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
         VALUES ($1, 'IN', 15, 99, 'x', '2026-04-02', 0, false)`,
        [firmA],
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('no credit-limit or stock column exists', async () => {
    const r = await seed.admin.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'dealer'`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    const bad = r.rows.filter((c) =>
      /credit_?limit|credit_?line|available|stock|on_?hand|qty|quantity/i.test(c.column_name),
    );
    expect(bad).toEqual([]);
  });
});

describe('partner code on the RLS account row (migration 018)', () => {
  it('portal_api cannot read core.firm', async () => {
    const r = await seed.admin.query<{ usage: boolean; cols: string }>(
      `SELECT has_schema_privilege('portal_api', 'core', 'USAGE') AS usage,
              (SELECT count(*) FROM pg_attribute a
                WHERE a.attrelid = 'core.firm'::regclass AND a.attnum > 0 AND NOT a.attisdropped
                  AND has_column_privilege('portal_api', 'core.firm'::regclass, a.attname,
                                           'SELECT')) AS cols`,
    );
    expect(r.rows[0]).toEqual({ usage: false, cols: '0' });
    for (const sql of [
      'SELECT * FROM core.firm',
      'SELECT card_code FROM core.firm',
      'SELECT name FROM core.firm',
    ])
      await expect(api.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it("portal_api gets only its own firm's name and code, through RLS", async () => {
    const codes = await seed.sync.query<{ id: string; card_code: string }>(
      'SELECT id, card_code FROM core.firm WHERE id = ANY($1)',
      [[firmA, firmB]],
    );
    const codeOf = new Map(codes.rows.map((r) => [r.id, r.card_code]));
    for (const id of [firmA, firmB])
      await seed.sync.query('UPDATE dealer.account SET card_code = $2 WHERE firm_id = $1', [
        id,
        codeOf.get(id),
      ]);
    const a = await asApi<{ card_name: string; card_code: string }>(
      firmA,
      'SELECT card_name, card_code FROM dealer.account',
    );
    expect(a).toEqual([{ card_name: 'Test Partner', card_code: codeOf.get(firmA) }]);
    const leak = await asApi<{ n: string }>(
      firmA,
      `SELECT count(*) AS n FROM dealer.account WHERE card_code = '${codeOf.get(firmB) ?? ''}'`,
    );
    expect(leak).toEqual([{ n: '0' }]);
    expect(await asApi(null, 'SELECT card_code FROM dealer.account')).toHaveLength(0);
  });
});
