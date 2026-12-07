import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAs, Seeder } from './helpers/db.js';

/*
 * Ruling 533 (migration 090): auth.app_attest_key, the iPhone keys Apple App Attest vouched for.
 * Only the login role reads and writes it; it holds no person and no store.
 */

let seed: Seeder;
let auth: pg.Client;
let api: pg.Client;
const mine: Buffer[] = [];

beforeAll(async () => {
  seed = await Seeder.open();
  [auth, api] = await Promise.all([connectAs('AUTH'), connectAs('API')]);
});

afterAll(async () => {
  await auth.query('DELETE FROM auth.app_attest_key WHERE key_id_hash = ANY($1)', [mine]);
  await Promise.all([auth.end(), api.end()]);
  await seed.close();
});

const insert = (
  db: pg.Client,
  o: { hash?: Buffer; key?: Buffer; env?: string; counter?: number } = {},
) => {
  const hash = o.hash ?? randomBytes(32);
  mine.push(hash);
  return db.query(
    `INSERT INTO auth.app_attest_key (key_id_hash, public_key, env, counter)
     VALUES ($1, $2, $3, $4) RETURNING counter, receipt, created_at, last_used_at`,
    [hash, o.key ?? randomBytes(91), o.env ?? 'production', o.counter ?? 0],
  );
};

describe('auth.app_attest_key', () => {
  it('the login role stores a key (counter 0, used now), raises its counter and deletes it', async () => {
    const hash = randomBytes(32);
    const r = await insert(auth, { hash });
    expect(r.rows[0]).toMatchObject({ counter: '0', receipt: null });
    expect(r.rows[0].last_used_at).toEqual(r.rows[0].created_at);
    const up = await auth.query(
      'UPDATE auth.app_attest_key SET counter = 4 WHERE key_id_hash = $1 AND counter < 4',
      [hash],
    );
    expect(up.rowCount).toBe(1);
    expect(
      (await auth.query('DELETE FROM auth.app_attest_key WHERE key_id_hash = $1', [hash])).rowCount,
    ).toBe(1);
  });

  it('one row per key', async () => {
    const hash = randomBytes(32);
    await insert(auth, { hash });
    await expect(insert(auth, { hash })).rejects.toThrow(/duplicate key/);
  });

  it.each([
    ['a key id hash that is not 32 bytes', { hash: randomBytes(31) }],
    ['a public key that is too short', { key: randomBytes(10) }],
    ['a public key that is too long', { key: randomBytes(300) }],
    ['an unknown environment', { env: 'staging' }],
    ['a negative counter', { counter: -1 }],
  ])('refuses %s', async (_n, o) => {
    await expect(insert(auth, o)).rejects.toThrow(/check constraint/);
  });

  it('the API role and the sync role cannot read or write it', async () => {
    await expect(api.query('SELECT 1 FROM auth.app_attest_key')).rejects.toThrow(
      /permission denied/,
    );
    await expect(insert(api)).rejects.toThrow(/permission denied/);
    await expect(seed.sync.query('SELECT 1 FROM auth.app_attest_key')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('has no store or person column (nothing per store, so no row-level security)', async () => {
    const cols = await auth.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'auth' AND table_name = 'app_attest_key' ORDER BY ordinal_position`,
    );
    expect(cols.rows.map((c) => c.column_name)).toEqual([
      'key_id_hash',
      'public_key',
      'counter',
      'receipt',
      'env',
      'created_at',
      'last_used_at',
    ]);
  });
});
