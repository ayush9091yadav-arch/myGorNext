import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAs, Seeder } from './helpers/db.js';

// Migration 094 (owner 08-12-2026): brand logins. auth.person.kind / valid_until,
// auth.brand_scope, and analytics.event rows without a store.
let seed: Seeder;
let api: pg.Client;
let auth: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  [api, auth] = await Promise.all([connectAs('API'), connectAs('AUTH')]);
});
afterAll(async () => {
  await Promise.all([api.end(), auth.end()]);
  await seed.close();
});

async function insertBrand(): Promise<string> {
  const id = randomUUID();
  await seed.sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, kind, valid_until)
     VALUES ($1, $2, 'Brand Person', 'active', 'brand', '2031-12-31')`,
    [id, seed.mobile()],
  );
  // registered for clean-up through a membership-free person delete
  (seed as unknown as { persons: string[] }).persons.push(id);
  return id;
}

describe('brand login schema (migration 094)', () => {
  it('every existing person is a store person; kind never changes', async () => {
    const id = await seed.person();
    const r = await seed.sync.query<{ kind: string; valid_until: string | null }>(
      'SELECT kind, valid_until FROM auth.person WHERE id = $1',
      [id],
    );
    expect(r.rows[0]).toEqual({ kind: 'store', valid_until: null });
    await expect(
      seed.sync.query(
        `UPDATE auth.person SET kind = 'brand', version = version + 1 WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow(/cannot change kind/);
  });

  it('valid_until is for brand people only; changing it needs a version bump', async () => {
    const id = await seed.person();
    await expect(
      seed.sync.query(
        `UPDATE auth.person SET valid_until = '2031-01-01', version = version + 1 WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow(/person_valid_until_brand/);
    const b = await insertBrand();
    await expect(
      seed.sync.query(`UPDATE auth.person SET valid_until = '2031-01-01' WHERE id = $1`, [b]),
    ).rejects.toThrow(/version must increase/);
  });

  it('a brand person never joins a store, and only a brand person has a scope', async () => {
    const b = await insertBrand();
    const f = await seed.firm();
    await expect(seed.membership(b, f)).rejects.toThrow(/cannot join a store/);
    await seed.sync.query('INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, $2)', [
      b,
      'BRAND-1',
    ]);
    const s = await seed.person();
    await expect(
      seed.sync.query('INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, $2)', [
        s,
        'BRAND-1',
      ]),
    ).rejects.toThrow(/only a brand person/);
  });

  it('grants: the login role reads the scope, the API role has none, the worker writes', async () => {
    const b = await insertBrand();
    await seed.sync.query('INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, $2)', [
      b,
      'BRAND-2',
    ]);
    const r = await auth.query('SELECT brand_code FROM auth.brand_scope WHERE person_id = $1', [b]);
    expect(r.rows).toEqual([{ brand_code: 'BRAND-2' }]);
    await expect(auth.query('DELETE FROM auth.brand_scope')).rejects.toThrow(/permission denied/);
    await expect(api.query('SELECT * FROM auth.brand_scope')).rejects.toThrow(/permission denied/);
    await seed.sync.query('DELETE FROM auth.brand_scope WHERE person_id = $1', [b]);
  });

  it('analytics.event: a brand event has no store, a store event must have one', async () => {
    const b = await insertBrand();
    const f = await seed.firm();
    const s = await seed.person();
    await api.query(
      `INSERT INTO analytics.event (firm_id, person_id, client, kind, audience)
       VALUES (NULL, $1, 'app', 'product_view', 'brand')`,
      [b],
    );
    await api.query(
      `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES ($1, $2, 'app', 'login')`,
      [f, s],
    );
    await expect(
      api.query(
        `INSERT INTO analytics.event (firm_id, person_id, client, kind) VALUES (NULL, $1, 'app', 'login')`,
        [s],
      ),
    ).rejects.toThrow(/event_audience_firm/);
    await expect(
      api.query(
        `INSERT INTO analytics.event (firm_id, person_id, client, kind, audience)
         VALUES ($1, $2, 'app', 'login', 'brand')`,
        [f, b],
      ),
    ).rejects.toThrow(/event_audience_firm/);
    await seed.sync.query('DELETE FROM analytics.event WHERE person_id = ANY($1)', [[b, s]]);
  });
});
