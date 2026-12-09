import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { USAGE_EVENT_KINDS } from '@mygronext/shared';
import * as schema from '../src/schema.js';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 400: the Wish List and "Saved for later" (migration 044), per person per firm under
// the firm's forced RLS, exactly as the cart (028).
const TABLES = ['wish_item', 'saved_line'] as const;
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
let firmA: string;
let firmB: string;
let personA: string;
let personB: string;

/** As portal_api in a transaction with the firm's RLS key, rolled back. */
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

async function commitApi(firm: string, sql: string, args: unknown[]): Promise<void> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    await api.query(sql, args);
    await api.query('COMMIT');
  } catch (err) {
    await api.query('ROLLBACK');
    throw err;
  }
}

const WISH = `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name, brand)
  VALUES ($1, $2, $3, 'Laptop', 'Nova')`;
const SAVED = `INSERT INTO dealer.saved_line (firm_id, person_id, item_code, item_name, units)
  VALUES ($1, $2, $3, 'Laptop', $4)`;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
  auth = await connectAs('AUTH');
  firmA = await seed.firm();
  firmB = await seed.firm();
  personA = await seed.person();
  personB = await seed.person();
  await seed.membership(personA, firmA);
  await seed.membership(personB, firmB);
  await commitApi(firmA, WISH, [firmA, personA, 'I-1']);
  await commitApi(firmB, WISH, [firmB, personB, 'I-1']);
  await commitApi(firmA, SAVED, [firmA, personA, 'I-1', 3]);
  await commitApi(firmB, SAVED, [firmB, personB, 'I-1', 2]);
});

afterAll(async () => {
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

describe('wish list schema (migration 044, Ruling 400)', () => {
  it('both tables are forced-RLS with one dealer_scope policy', async () => {
    for (const t of TABLES) {
      const meta = await seed.admin.query<{ r: boolean; f: boolean }>(
        `SELECT relrowsecurity AS r, relforcerowsecurity AS f FROM pg_class
          WHERE oid = $1::regclass`,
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

  it('grants: the API reads and writes; the sync only reads and purges; auth nothing', async () => {
    for (const t of TABLES) {
      const r = await seed.admin.query<{ p: string; api: boolean; sync: boolean; auth: boolean }>(
        `SELECT p, has_table_privilege('portal_api', $1, p) AS api,
                has_table_privilege('portal_sync', $1, p) AS sync,
                has_table_privilege('portal_auth', $1, p) AS auth
           FROM unnest($2::text[]) p`,
        [`dealer.${t}`, PRIVS],
      );
      const by = Object.fromEntries(r.rows.map((x) => [x.p, x]));
      for (const p of PRIVS) {
        // migration 101 (review 09-12 L3): UPDATE is a column grant on saved_line, none on wish_item
        expect(by[p]?.api, `${t} api ${p}`).toBe(['SELECT', 'INSERT', 'DELETE'].includes(p));
        expect(by[p]?.sync, `${t} sync ${p}`).toBe(['SELECT', 'DELETE'].includes(p));
        expect(by[p]?.auth, `${t} auth ${p}`).toBe(false);
      }
    }
  });

  it("firm A's API session never sees or writes firm B's rows; no key sees nothing", async () => {
    for (const t of TABLES) {
      const seen = await asApi(firmA, (c) =>
        c.query<{ firm_id: string }>(`SELECT firm_id FROM dealer.${t}`),
      );
      expect(
        seen.rows.map((r) => r.firm_id),
        t,
      ).toEqual([firmA]);
      const none = await asApi(null, (c) => c.query(`SELECT 1 FROM dealer.${t}`));
      expect(none.rowCount, t).toBe(0);
      const upd = asApi(firmA, (c) =>
        c.query(`UPDATE dealer.${t} SET item_name = 'x' WHERE firm_id = $1`, [firmB]),
      );
      // migration 101: the API never updates a wish_item row at all
      if (t === 'wish_item') await expect(upd, t).rejects.toThrow(/permission denied/);
      else expect((await upd).rowCount, t).toBe(0);
    }
    await expect(asApi(firmA, (c) => c.query(WISH, [firmB, personB, 'I-9']))).rejects.toThrow(
      /row-level security/,
    );
    await expect(asApi(firmA, (c) => c.query(SAVED, [firmB, personB, 'I-9', 1]))).rejects.toThrow(
      /row-level security/,
    );
  });

  it('one row per product per person; units 1 to 50; a name is required', async () => {
    await expect(asApi(firmA, (c) => c.query(WISH, [firmA, personA, 'I-1']))).rejects.toThrow(
      /duplicate key/,
    );
    await expect(asApi(firmA, (c) => c.query(SAVED, [firmA, personA, 'I-2', 51]))).rejects.toThrow(
      /check constraint/,
    );
    await expect(asApi(firmA, (c) => c.query(SAVED, [firmA, personA, 'I-2', 0]))).rejects.toThrow(
      /check constraint/,
    );
    await expect(
      asApi(firmA, (c) =>
        c.query(
          `INSERT INTO dealer.wish_item (firm_id, person_id, item_code, item_name)
           VALUES ($1, $2, 'I-3', '')`,
          [firmA, personA],
        ),
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('the new usage kinds are accepted by analytics.event', async () => {
    for (const k of ['wishlist_add', 'wishlist_remove', 'save_for_later', 'move_to_cart'])
      expect(USAGE_EVENT_KINDS).toContain(k);
    for (const k of USAGE_EVENT_KINDS) {
      await seed.admin.query('BEGIN');
      try {
        await seed.admin.query(
          `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES ($1, $2, 'web', $3)`,
          [firmA, personA, k],
        );
      } finally {
        await seed.admin.query('ROLLBACK');
      }
    }
  });

  it('schema.ts mirrors the new tables', async () => {
    for (const t of [schema.wishItem, schema.savedLine]) {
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
