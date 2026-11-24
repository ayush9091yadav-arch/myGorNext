import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 433 (review points 69 to 75): content.hero_art (migration 062), the Home slider's art set
// and approved list, written by the loader as portal_sync and read by the API.
let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.hero_art');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.hero_art');
  await api.end();
  await seed.close();
});

const SHA = 'a'.repeat(64);
const bytes = Buffer.from('RIFF0000WEBP');

const insert = (
  code: string,
  o: Partial<{ kind: string; match: string; url: string | null; w: number; sha: string }> = {},
) =>
  seed.sync.query(
    `INSERT INTO content.hero_art (item_code, kind, match, source_url, looked_on, width, height,
                                   sha256, webp_320, webp_640, webp_1040)
     VALUES ($1, $2, $3, $4, '2026-11-24', $5, 900, $6, $7, $7, $7)`,
    [
      code,
      o.kind ?? 'render',
      o.match ?? 'family',
      o.url === undefined ? 'https://www.example.com/p' : o.url,
      o.w ?? 1200,
      o.sha ?? SHA,
      bytes,
    ],
  );

describe('content.hero_art (062, Ruling 433)', () => {
  it('holds one row per item code, with its kind, match and source checked', async () => {
    await insert('I0001');
    await expect(insert('I0001')).rejects.toThrow(/duplicate key/);
    await expect(insert('bad code')).rejects.toThrow(/check/);
    await expect(insert('I0002', { kind: 'stock' })).rejects.toThrow(/check/);
    await expect(insert('I0003', { match: 'close' })).rejects.toThrow(/check/);
    // a render names the maker's page, over https
    await expect(insert('I0004', { url: null })).rejects.toThrow(/check/);
    await expect(insert('I0005', { url: 'http://x.example.com' })).rejects.toThrow(/check/);
    // our own photo is always the exact model
    await expect(
      insert('I0006', { kind: 'catalogue', match: 'family', url: null }),
    ).rejects.toThrow(/check/);
    await insert('I0007', { kind: 'catalogue', match: 'exact', url: null });
    await expect(insert('I0008', { w: 0 })).rejects.toThrow(/check/);
    await expect(insert('I0009', { sha: 'xyz' })).rejects.toThrow(/check/);
  });

  it('the API role reads it and cannot write it; the sync role never deletes', async () => {
    await insert('I0010');
    const r = await api.query('SELECT item_code, kind, approved FROM content.hero_art');
    expect(r.rows).toEqual([{ item_code: 'I0010', kind: 'render', approved: true }]);
    await expect(api.query('UPDATE content.hero_art SET approved = false')).rejects.toThrow(
      /permission denied/,
    );
    await seed.sync.query('UPDATE content.hero_art SET approved = false');
    await expect(seed.sync.query('DELETE FROM content.hero_art')).rejects.toThrow(
      /permission denied/,
    );
  });
});
