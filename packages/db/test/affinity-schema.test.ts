import { randomUUID } from 'node:crypto';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// "Frequently bought together" (owner 23-11-2026): the SC-2 affinity feed's tables (migration 059).
const TABLES = ['item_affinity', 'group_affinity', 'group_top', 'affinity_sync_state'] as const;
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
    await seed.sync.query('DELETE FROM catalogue.item_affinity WHERE item_code LIKE $1', [
      `%${tag}`,
    ]);
    await seed.sync.query('DELETE FROM catalogue.group_affinity WHERE group_code LIKE $1', [
      `%${tag}`,
    ]);
    await seed.sync.query('DELETE FROM catalogue.group_top WHERE group_code LIKE $1', [`%${tag}`]);
  } finally {
    await api.end();
    await seed.close();
  }
});

describe('affinity schema (migration 059)', () => {
  it('readable by the api, written only by sync', async () => {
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
      `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
       VALUES ('x', 1, 'y', 0.1, 2)`,
      `DELETE FROM catalogue.group_top`,
      `UPDATE catalogue.affinity_sync_state SET items = 0`,
    ])
      await expect(api.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it('checks refuse a bad rank, ratio, a pair with itself and a duplicate', async () => {
    const ok = `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
                VALUES ('A-${tag}', 1, 'B-${tag}', 0.5, 3)`;
    await seed.sync.query(ok);
    const bad = [
      `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
       VALUES ('A-${tag}', 9, 'C-${tag}', 0.5, 3)`,
      `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
       VALUES ('A-${tag}', 2, 'C-${tag}', 1.5, 3)`,
      `INSERT INTO catalogue.item_affinity (item_code, rank, with_code, confidence, lift)
       VALUES ('A-${tag}', 2, 'A-${tag}', 0.5, 3)`,
      `INSERT INTO catalogue.group_affinity (group_code, rank, with_group, confidence, lift)
       VALUES ('G-${tag}', 6, 'H-${tag}', 0.5, 3)`,
      `INSERT INTO catalogue.group_top (group_code, rank, item_code) VALUES ('G-${tag}', 11, 'I')`,
    ];
    for (const sql of bad) await expect(seed.sync.query(sql), sql).rejects.toThrow(/check/);
    await expect(seed.sync.query(ok)).rejects.toThrow(/duplicate/);
  });

  it('no customer, count or stock-like column', async () => {
    const r = await seed.admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'catalogue' AND table_name = ANY($1)`,
      [[...TABLES]],
    );
    expect(r.rows.length).toBeGreaterThan(10);
    expect(
      r.rows.filter((c) =>
        /available|stock|on_?hand|open_?box|warehouse|qty|quantity|card|firm|customer|basket/i.test(
          c.column_name,
        ),
      ),
    ).toEqual([]);
  });

  it('schema.ts mirrors the affinity tables', async () => {
    for (const t of [
      schema.catalogueItemAffinity,
      schema.catalogueGroupAffinity,
      schema.catalogueGroupTop,
      schema.catalogueAffinitySyncState,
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
