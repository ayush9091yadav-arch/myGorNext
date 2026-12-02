import { randomUUID } from 'node:crypto';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Plan 7 offers and bundles schema (migration 022).
const TABLES = [
  'offer',
  'offer_line',
  'offer_line_item',
  'bundle',
  'bundle_add_on',
  'offer_sync_state',
] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
const tag = randomUUID().slice(0, 8);

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});

afterAll(async () => {
  try {
    await seed.sync.query('DELETE FROM catalogue.offer WHERE code LIKE $1', [`%${tag}`]);
    await seed.sync.query('DELETE FROM catalogue.bundle WHERE code LIKE $1', [`%${tag}`]);
  } finally {
    await api.end();
    await seed.close();
  }
});

async function offer(code: string): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience,
                                  valid_from, valid_to)
     VALUES ($1, 'B1', 'IT', 'Card cashback', 'card_cashback', 'customers',
             '2026-11-01', '2026-11-30') RETURNING id`,
    [code],
  );
  return r.rows[0]?.id ?? '';
}

describe('offers schema (migration 022)', () => {
  it('offers tables are readable by the api and written only by sync', async () => {
    const r = await seed.admin.query<{ t: string; role: string; priv: string; ok: boolean }>(
      `SELECT t, role, p AS priv, has_table_privilege(role, ('catalogue.' || t)::regclass, p) AS ok
         FROM unnest($1::text[]) t, unnest(ARRAY['portal_api','portal_sync','portal_auth']) role,
              unnest($2::text[]) p`,
      [[...TABLES], PRIVS],
    );
    expect(r.rows).toHaveLength(TABLES.length * 3 * PRIVS.length);
    for (const row of r.rows) {
      const want =
        row.role === 'portal_sync'
          ? ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(row.priv)
          : row.role === 'portal_api' && row.priv === 'SELECT';
      expect(row.ok, `${row.role} ${row.t} ${row.priv}`).toBe(want);
    }
    for (const sql of [
      `INSERT INTO catalogue.offer (code, brand_code, category, title, offer_type, audience,
        valid_from, valid_to) VALUES ('x', 'x', 'IT', 'x', 'other', 'customers', now(), now())`,
      `UPDATE catalogue.bundle SET valid_to = NULL`,
      `DELETE FROM catalogue.offer_line`,
      `UPDATE catalogue.offer_sync_state SET offers = 0`,
    ])
      await expect(api.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it('lines and line items go with their offer; add-ons with their bundle', async () => {
    const id = await offer(`BO-1-${tag}`);
    const line = await seed.sync.query<{ id: string }>(
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, card_cashback)
       VALUES ($1, 0, 'items', 2000) RETURNING id`,
      [id],
    );
    await seed.sync.query(
      `INSERT INTO catalogue.offer_line_item (line_id, item_code) VALUES ($1, 'ITEM-1')`,
      [line.rows[0]?.id],
    );
    const b = await seed.sync.query<{ id: string }>(
      `INSERT INTO catalogue.bundle (code, main_item_code, valid_from)
       VALUES ($1, 'ITEM-1', '2026-11-01') RETURNING id`,
      [`SB-1-${tag}`],
    );
    await seed.sync.query(
      `INSERT INTO catalogue.bundle_add_on (bundle_id, ord, item_code, name, units)
       VALUES ($1, 0, 'BAG-1', 'Laptop bag', 1)`,
      [b.rows[0]?.id],
    );
    await seed.sync.query('DELETE FROM catalogue.offer WHERE id = $1', [id]);
    await seed.sync.query('DELETE FROM catalogue.bundle WHERE id = $1', [b.rows[0]?.id]);
    const left = await seed.admin.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM catalogue.offer_line WHERE offer_id = $1)
            + (SELECT count(*) FROM catalogue.offer_line_item WHERE line_id = $2)
            + (SELECT count(*) FROM catalogue.bundle_add_on WHERE bundle_id = $3) AS n`,
      [id, line.rows[0]?.id, b.rows[0]?.id],
    );
    expect(Number(left.rows[0]?.n)).toBe(0);
  });

  it('checks refuse bad dates, a group line without a group and a bad bundle period', async () => {
    const id = await offer(`BO-2-${tag}`);
    const bad = [
      `UPDATE catalogue.offer SET valid_to = '2026-10-01' WHERE id = '${id}'`,
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to) VALUES ('${id}', 0, 'group')`,
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, group_code)
       VALUES ('${id}', 1, 'brand', 'LAPTOP')`,
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, line_from)
       VALUES ('${id}', 2, 'brand', '2026-11-02')`,
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, card_cashback_pct)
       VALUES ('${id}', 3, 'brand', 101)`,
      `INSERT INTO catalogue.bundle (code, main_item_code, valid_from, valid_to)
       VALUES ('SB-x-${tag}', 'I', '2026-11-02', '2026-11-01')`,
    ];
    for (const sql of bad) await expect(seed.sync.query(sql), sql).rejects.toThrow(/check/);
  });

  it('an offer holds lines 0-99 (migration 033, Ruling 337: HP sends 42)', async () => {
    const id = await offer(`BO-3-${tag}`);
    const line = (ord: number) =>
      `INSERT INTO catalogue.offer_line (offer_id, ord, applies_to, card_cashback)
       VALUES ('${id}', ${ord}, 'brand', 100)`;
    for (const ord of [29, 30, 41, 99]) await seed.sync.query(line(ord));
    for (const ord of [-1, 100])
      await expect(seed.sync.query(line(ord)), String(ord)).rejects.toThrow(/check/);
  });

  it('no stock-like or price column on bundles; no stock-like column on offers', async () => {
    const r = await seed.admin.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'catalogue' AND table_name = ANY($1)`,
      [[...TABLES]],
    );
    expect(r.rows.length).toBeGreaterThan(30);
    const stock = r.rows.filter((c) =>
      /available|stock|on_?hand|open_?box|warehouse|qty|quantity/i.test(c.column_name),
    );
    expect(stock).toEqual([]);
    const bundlePrice = r.rows.filter(
      (c) => c.table_name.startsWith('bundle') && /price|nlc|amount|cost|mrp/i.test(c.column_name),
    );
    expect(bundlePrice).toEqual([]);
  });

  it('schema.ts mirrors the offers tables', async () => {
    for (const t of [
      schema.catalogueOffer,
      schema.catalogueOfferLine,
      schema.catalogueOfferLineItem,
      schema.catalogueBundle,
      schema.catalogueBundleAddOn,
      schema.catalogueOfferSyncState,
    ]) {
      const cfg = getTableConfig(t);
      const r = await seed.admin.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
        [cfg.schema, cfg.name],
      );
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(
        r.rows.map((x) => x.column_name).sort(),
      );
    }
  });
});
