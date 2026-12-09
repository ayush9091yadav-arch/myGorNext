import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { Seeder, useIsolatedDatabase } from './helpers/db.js';

// Migration 101 (deep review 09-12-2026): narrower UPDATE grants (L3), audit and usage rows the
// API cannot forge as freely (L4), and two indexes (L1, L2).
let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;
const connect = async (role: string): Promise<pg.Client> => {
  const c = new pg.Client({ connectionString: process.env[`DATABASE_URL_${role}`] ?? '' });
  await c.connect();
  return c;
};
const denied = { code: '42501' };

beforeAll(async () => {
  await useIsolatedDatabase('reviewgrants');
  seed = await Seeder.open();
  [api, auth] = await Promise.all([connect('API'), connect('AUTH')]);
});
afterAll(async () => {
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

/** One statement as portal_api inside a store-scoped transaction, always rolled back. */
async function asStore<T>(firm: string, fn: () => Promise<T>): Promise<T> {
  await api.query('BEGIN');
  try {
    await api.query(`SELECT set_config('app.dealer_id', $1, true)`, [firm]);
    return await fn();
  } finally {
    await api.query('ROLLBACK');
  }
}

describe('101 L3: portal_api updates only the columns the API writes', () => {
  it('the written columns may be updated; keys, store and person may not; wish_item not at all', async () => {
    const firm = await seed.firm();
    const person = await seed.person();
    await seed.membership(person, firm);
    await asStore(firm, async () => {
      await api.query('INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2)', [
        firm,
        person,
      ]);
      await api.query('UPDATE dealer.cart SET version = version + 1, updated_at = now()');
    });
    for (const sql of [
      'UPDATE dealer.cart SET person_id = person_id WHERE false',
      'UPDATE dealer.cart SET firm_id = firm_id WHERE false',
      'UPDATE dealer.cart_line SET cart_id = cart_id WHERE false',
      'UPDATE dealer.cart_line SET price_at_add = price_at_add WHERE false',
      'UPDATE dealer.saved_line SET person_id = person_id WHERE false',
      'UPDATE dealer.recent_view SET ref = ref WHERE false',
      'UPDATE dealer.search_history SET q = q WHERE false',
      'UPDATE dealer.wish_item SET brand = brand WHERE false',
    ])
      await expect(
        asStore(firm, () => api.query(sql)),
        sql,
      ).rejects.toMatchObject(denied);
    for (const sql of [
      'UPDATE dealer.cart_line SET units = units WHERE false',
      'UPDATE dealer.saved_line SET units = units, item_name = item_name, brand = brand, saved_at = saved_at WHERE false',
      'UPDATE dealer.recent_view SET viewed_at = viewed_at WHERE false',
      'UPDATE dealer.search_history SET searched_at = searched_at WHERE false',
    ])
      await expect(
        asStore(firm, () => api.query(sql)),
        sql,
      ).resolves.toBeDefined();
  });
});

describe('101 L4: audit rows', () => {
  it('audit rows: the API and login roles cannot choose id, time or "already sent"', async () => {
    for (const c of [api, auth]) {
      await expect(
        c.query(
          `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
           VALUES (NULL, NULL, 'test.ok', '{}', 'r-1')`,
        ),
      ).resolves.toBeDefined();
      await expect(
        c.query(
          `INSERT INTO audit.event (at, action) VALUES (now() - interval '1 year', 'test.old')`,
        ),
      ).rejects.toMatchObject(denied);
      await expect(
        c.query(`INSERT INTO audit.event (id, action) VALUES (1, 'test.id')`),
      ).rejects.toMatchObject(denied);
      await expect(
        c.query(`INSERT INTO audit.alert (severity, code, detail) VALUES (2, 'test_ok', '{}')`),
      ).resolves.toBeDefined();
      await expect(
        c.query(
          `INSERT INTO audit.alert (severity, code, sent_at) VALUES (1, 'test_hidden', now())`,
        ),
      ).rejects.toMatchObject(denied);
    }
    await seed.admin.query(`DELETE FROM audit.event WHERE action LIKE 'test.%'`);
    await seed.admin.query(`DELETE FROM audit.alert WHERE code LIKE 'test_%'`);
  });
});

describe('101 L1/L2 indexes', () => {
  it('exist', async () => {
    const r = await seed.admin.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE indexname IN ('event_actor_at_idx', 'document_line_firm_item_idx') ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.indexname)).toEqual([
      'document_line_firm_item_idx',
      'event_actor_at_idx',
    ]);
  });
});
