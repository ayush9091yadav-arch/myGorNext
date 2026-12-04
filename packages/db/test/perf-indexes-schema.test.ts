import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Migration 083 (docs/performance.md): the indexes the RLS predicate (firm_id = app.dealer_id)
// needs. The plan checks run with enable_seqscan = off, so they hold on an empty test database
// too: a Seq Scan then means no index can serve the query at all.
let seed: Seeder;
let api: pg.Client;
let admin: pg.Client;
let firmA: string;
let firmB: string;

/** The plan text of `sql` as portal_api under firm `firm`'s RLS key, seq scans disabled. */
async function planAs(firm: string, sql: string, args: unknown[] = []): Promise<string> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    await api.query('SET LOCAL enable_seqscan = off');
    const r = await api.query(`EXPLAIN (COSTS OFF) ${sql}`, args);
    return r.rows.map((x: Record<string, string>) => x['QUERY PLAN']).join('\n');
  } finally {
    await api.query('ROLLBACK');
  }
}

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  admin = await connectAs('ADMIN');
  firmA = await seed.firm();
  firmB = await seed.firm();
});

afterAll(async () => {
  await api.end();
  await admin.end();
  await seed.close();
});

describe('083 perf indexes', () => {
  it('creates the indexes and drops only the one the new composite covers', async () => {
    const r = await admin.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname IN ('dealer', 'auth')`,
    );
    const names = new Set(r.rows.map((x) => x.indexname));
    for (const n of [
      'open_item_firm_number_idx',
      'document_pdf_firm_idx',
      'document_line_firm_doc_idx',
      'document_firm_code_number_idx',
      'ledger_line_firm_code_number_idx',
      'membership_firm_idx',
    ])
      expect(names.has(n), n).toBe(true);
    expect(names.has('document_line_firm_idx')).toBe(false);
    // the primary keys and the (firm, date) index stay
    expect(names.has('document_firm_date_idx')).toBe(true);
    expect(names.has('document_line_pkey')).toBe(true);
  });

  const CASES: [string, string][] = [
    ['open_item by firm', `SELECT 1 FROM dealer.open_item WHERE firm_id = $1`],
    [
      'open_item status join by (firm, number)',
      `SELECT sum(open) FROM dealer.open_item WHERE firm_id = $1 AND kind = 'document' AND code = 'IN' AND number = '5'`,
    ],
    ['document_pdf by firm', `SELECT 1 FROM dealer.document_pdf WHERE firm_id = $1`],
    [
      'document_line by (document, firm)',
      `SELECT 1 FROM dealer.document_line WHERE document_id = gen_random_uuid() AND firm_id = $1`,
    ],
    [
      'document by (firm, code, number)',
      `SELECT 1 FROM dealer.document WHERE firm_id = $1 AND code = 'IN' AND number = '5'`,
    ],
    [
      'ledger_line by (firm, code, number)',
      `SELECT 1 FROM dealer.ledger_line WHERE firm_id = $1 AND code = 'RCT' AND number = '5'`,
    ],
  ];
  for (const [name, sql] of CASES)
    it(`${name} is served by an index, with the RLS predicate`, async () => {
      const plan = await planAs(firmA, sql, [firmA]);
      expect(plan).not.toMatch(/Seq Scan/);
      expect(plan).toMatch(/Index/);
    });

  it('membership by firm is served by an index', async () => {
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL enable_seqscan = off');
      const p = await admin.query(
        `EXPLAIN (COSTS OFF) SELECT person_id FROM auth.membership WHERE firm_id = $1`,
        [firmA],
      );
      expect(p.rows.map((x: Record<string, string>) => x['QUERY PLAN']).join('\n')).toMatch(
        /membership_firm_idx/,
      );
    } finally {
      await admin.query('ROLLBACK');
    }
  });

  it('store A never reads store B open items or PDFs through the new indexes', async () => {
    await admin.query(
      `INSERT INTO dealer.open_item (firm_id, kind, code, number, posted_on, amount, open, seq)
       VALUES ($1, 'document', 'IN', 'PERF-A', current_date, 10, 10, 1), ($2, 'document', 'IN', 'PERF-B', current_date, 20, 20, 1)`,
      [firmA, firmB],
    );
    await api.query('BEGIN');
    try {
      await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmA]);
      const own = await api.query(`SELECT number FROM dealer.open_item WHERE number LIKE 'PERF-%'`);
      expect(own.rows.map((x: { number: string }) => x.number)).toEqual(['PERF-A']);
      const other = await api.query(`SELECT number FROM dealer.open_item WHERE firm_id = $1`, [
        firmB,
      ]);
      expect(other.rows).toEqual([]);
      const named = await api.query(`SELECT number FROM dealer.open_item WHERE number = 'PERF-B'`);
      expect(named.rows).toEqual([]);
    } finally {
      await api.query('ROLLBACK');
      await admin.query(`DELETE FROM dealer.open_item WHERE number LIKE 'PERF-%'`);
    }
  });
});
