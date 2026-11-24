import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 423: content.brand_art (migration 061), GroNext's override of a brand's logo and hero
// slides, set by the admin CLI as the Home banners are.
let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.brand_art');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.brand_art');
  await api.end();
  await seed.close();
});

const insert = (kit: string, logo: string | null, slides: unknown = []) =>
  seed.sync.query('INSERT INTO content.brand_art (kit, logo_url, slides) VALUES ($1, $2, $3)', [
    kit,
    logo,
    JSON.stringify(slides),
  ]);

const slide = { image: 'https://cdn.example.com/hp-1.webp', headline: 'HP laptops', group: null };

describe('content.brand_art (061, Ruling 423)', () => {
  it('holds one row per kit, an https logo and at most 5 slides', async () => {
    await insert('hp', 'https://cdn.example.com/hp.png', [slide]);
    await expect(insert('hp', null)).rejects.toThrow(/duplicate key/);
    await expect(insert('asus', 'http://cdn.example.com/a.png')).rejects.toThrow(/check/);
    await expect(insert('Bad Kit', null)).rejects.toThrow(/check/);
    await expect(insert('dell', null, Array(6).fill(slide))).rejects.toThrow(/check/);
    await expect(insert('dell', null, { a: 1 })).rejects.toThrow(/check/);
    await insert('dell', null, Array(5).fill(slide));
  });

  it('the API role reads it and cannot write it; the sync role never deletes', async () => {
    await insert('midea', 'https://cdn.example.com/midea.png');
    const r = await api.query('SELECT kit, logo_url, active FROM content.brand_art');
    expect(r.rows).toEqual([
      { kit: 'midea', logo_url: 'https://cdn.example.com/midea.png', active: true },
    ]);
    await expect(api.query('UPDATE content.brand_art SET active = false')).rejects.toThrow(
      /permission denied/,
    );
    await expect(seed.sync.query('DELETE FROM content.brand_art')).rejects.toThrow(
      /permission denied/,
    );
  });
});
