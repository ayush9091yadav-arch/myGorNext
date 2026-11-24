import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 433 Part B (review points 77 to 79): catalogue.photo's quality (migration 063).
let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});
afterAll(async () => {
  await seed.sync.query(`DELETE FROM catalogue.item WHERE code LIKE 'PQ-%'`);
  await seed.sync.query(`DELETE FROM catalogue.item_group WHERE code = 'PQ-G'`);
  await seed.sync.query(`DELETE FROM catalogue.brand WHERE code = 'PQ-B'`);
  await api.end();
  await seed.close();
});

async function photo(code: string, w: number, h: number): Promise<string> {
  await seed.sync.query(
    `INSERT INTO catalogue.brand (code, slug, name) VALUES ('PQ-B', 'pq-b', 'Nimbus')
     ON CONFLICT (code) DO NOTHING`,
  );
  await seed.sync.query(
    `INSERT INTO catalogue.item_group (code, slug, name, category) VALUES ('PQ-G', 'pq-g', 'Fans', 'SDA')
     ON CONFLICT (code) DO NOTHING`,
  );
  await seed.sync.query(
    `INSERT INTO catalogue.item (code, name, brand_id, group_id, created_on, nlc_incl_gst, search, synced_at)
     SELECT $1, 'Synthetic', b.id, g.id, '2026-11-01', 0, 'synthetic', now()
       FROM catalogue.brand b, catalogue.item_group g WHERE b.code = 'PQ-B' AND g.code = 'PQ-G'`,
    [code],
  );
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height)
     SELECT id, 0, $2, $3, $3, $4, $5 FROM catalogue.item WHERE code = $1 RETURNING id`,
    [code, 'b'.repeat(64), Buffer.from('RIFF0000WEBP'), w, h],
  );
  return r.rows[0]!.id;
}

describe('catalogue.photo quality (063, Ruling 433)', () => {
  it('a photo is good with 800 px on its shorter side and a white edge of 0.98; unmeasured is not', async () => {
    const a = await photo('PQ-1', 1200, 1200);
    const b = await photo('PQ-2', 1200, 700);
    const good = async (id: string) =>
      (await api.query<{ good: boolean }>('SELECT good FROM catalogue.photo WHERE id = $1', [id]))
        .rows[0]!.good;
    expect(await good(a)).toBe(false);
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.98 WHERE id = $1`, [a]);
    expect(await good(a)).toBe(true);
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 0.97 WHERE id = $1`, [a]);
    expect(await good(a)).toBe(false);
    await seed.sync.query(`UPDATE catalogue.photo SET white_edge = 1 WHERE id = $1`, [b]);
    expect(await good(b)).toBe(false);
    await expect(
      seed.sync.query(`UPDATE catalogue.photo SET white_edge = 1.5 WHERE id = $1`, [a]),
    ).rejects.toThrow(/check/);
    await expect(
      seed.sync.query(`UPDATE catalogue.photo SET good = true WHERE id = $1`, [a]),
    ).rejects.toThrow(/"good"/);
    // the API reads the trimmed card picture; it never writes
    await seed.sync.query(`UPDATE catalogue.photo SET trim_thumb_webp = $2 WHERE id = $1`, [
      a,
      Buffer.from('RIFF0000WEBPVP8 '),
    ]);
    await expect(
      api.query(`UPDATE catalogue.photo SET white_edge = 1 WHERE id = $1`, [a]),
    ).rejects.toThrow(/permission/);
  });
});
