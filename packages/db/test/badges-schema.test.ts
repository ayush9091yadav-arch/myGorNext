import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 408: product badges (migration 051). The SAP sales aggregate is the worker's own; the
// API reads only the ranked result and the back-in-catalogue times.
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const API_READS = ['bestseller', 'item_presence'];
const SYNC_ONLY = ['item_sales', 'sales_state'];
const tag = randomUUID().slice(0, 8);

let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});

afterAll(async () => {
  try {
    const s = seed.sync;
    await s.query('DELETE FROM catalogue.bestseller WHERE item_code LIKE $1', [`%${tag}`]);
    await s.query('DELETE FROM catalogue.item_presence WHERE code LIKE $1', [`%${tag}`]);
    await s.query('DELETE FROM catalogue.item_sales WHERE item_code LIKE $1', [`%${tag}`]);
  } finally {
    await api.end();
    await seed.close();
  }
});

describe('product badges schema (migration 051, Ruling 408)', () => {
  it('the api reads the ranks and the presence times only; the sync writes all four', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('catalogue.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...API_READS, ...SYNC_ONLY], PRIVS],
    );
    expect(r.rows).toHaveLength(4 * 3 * PRIVS.length);
    for (const row of r.rows) {
      let want: boolean;
      if (row.role === 'portal_auth') want = false;
      else if (row.role === 'portal_sync')
        want = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(row.priv);
      else want = API_READS.includes(row.t) && row.priv === 'SELECT';
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(want);
    }
    for (const sql of [
      'SELECT * FROM catalogue.item_sales',
      'SELECT * FROM catalogue.sales_state',
      `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at) VALUES ('x', 1, now())`,
      `UPDATE catalogue.item_presence SET back_at = now()`,
    ])
      await expect(api.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it('the sync writes rows; checks refuse a zero rank, empty code or no units', async () => {
    const s = seed.sync;
    await s.query(
      `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at) VALUES ($1, 1, now())`,
      [`I-${tag}`],
    );
    await s.query(`INSERT INTO catalogue.item_presence (code, back_at) VALUES ($1, now())`, [
      `I-${tag}`,
    ]);
    await s.query(`INSERT INTO catalogue.item_sales (item_code, units, buyers) VALUES ($1, 4, 3)`, [
      `I-${tag}`,
    ]);
    const read = await api.query<{ group_rank: number }>(
      'SELECT group_rank FROM catalogue.bestseller WHERE item_code = $1',
      [`I-${tag}`],
    );
    expect(read.rows).toEqual([{ group_rank: 1 }]);
    for (const [sql, args] of [
      [
        `INSERT INTO catalogue.bestseller (item_code, group_rank, computed_at) VALUES ($1, 0, now())`,
        [`J-${tag}`],
      ],
      [`INSERT INTO catalogue.item_presence (code) VALUES ('')`, []],
      [
        `INSERT INTO catalogue.item_sales (item_code, units, buyers) VALUES ($1, 0, 3)`,
        [`K-${tag}`],
      ],
      [
        `INSERT INTO catalogue.sales_state (id, computed_at, since, items) VALUES (false, now(), now(), 0)`,
        [],
      ],
    ] as const)
      await expect(s.query(sql, [...args]), sql).rejects.toThrow(/check constraint/);
  });
});
