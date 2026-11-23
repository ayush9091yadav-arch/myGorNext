import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder } from './helpers/db.js';

// Ruling 419: content.home_banner (migration 058), set by the admin CLI as the login slides are.
let seed: Seeder;
let api: pg.Client;

beforeAll(async () => {
  seed = await Seeder.open();
  api = await connectAs('API');
});
beforeEach(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
});
afterAll(async () => {
  await seed.admin.query('DELETE FROM content.home_banner');
  await api.end();
  await seed.close();
});

interface Row {
  slot?: number;
  headline?: string;
  sub?: string | null;
  image?: string | null;
  photo?: string | null;
  target?: string;
  audience?: string;
  from?: string | null;
  to?: string | null;
}

const insert = (r: Row = {}) =>
  seed.sync.query(
    `INSERT INTO content.home_banner
       (slot, headline, sub, image_url, photo_item, target, audience, active_from, active_to)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      r.slot ?? 1,
      r.headline ?? 'Laptops for the new term',
      r.sub ?? null,
      r.image === undefined ? null : r.image,
      r.photo === undefined ? 'I0002043' : r.photo,
      r.target ?? 'category:IT',
      r.audience ?? 'all',
      r.from ?? null,
      r.to ?? null,
    ],
  );

describe('content.home_banner (058, Ruling 419)', () => {
  it('holds one banner per slot, 1 to 8', async () => {
    await insert({ slot: 1 });
    await expect(insert({ slot: 1 })).rejects.toThrow(/duplicate key/);
    for (const slot of [0, 9]) await expect(insert({ slot })).rejects.toThrow(/check/);
    await insert({ slot: 8 });
  });

  it('needs exactly one picture: an https URL or a catalogue item code', async () => {
    await expect(insert({ photo: null })).rejects.toThrow(/check/);
    await expect(insert({ image: 'https://cdn.example/b.png' })).rejects.toThrow(/check/);
    await expect(insert({ photo: null, image: 'http://cdn.example/b.png' })).rejects.toThrow(
      /check/,
    );
    await expect(insert({ photo: 'I 0002043; DROP' })).rejects.toThrow(/check/);
    await insert({ slot: 2, photo: null, image: 'https://cdn.example/b.webp' });
  });

  it('refuses empty or long words, an unknown audience and dates out of order', async () => {
    await expect(insert({ headline: '  ' })).rejects.toThrow(/check/);
    await expect(insert({ headline: 'x'.repeat(61) })).rejects.toThrow(/check/);
    await expect(insert({ sub: 'y'.repeat(91) })).rejects.toThrow(/check/);
    await expect(insert({ audience: 'OTHER' })).rejects.toThrow(/check/);
    await expect(insert({ from: '2026-12-02', to: '2026-12-01' })).rejects.toThrow(/check/);
  });

  it('the API role reads banners and cannot write them; the sync role never deletes', async () => {
    await insert({ slot: 3 });
    const r = await api.query('SELECT slot, headline, active FROM content.home_banner');
    expect(r.rows).toEqual([{ slot: 3, headline: 'Laptops for the new term', active: true }]);
    await expect(api.query('UPDATE content.home_banner SET active = false')).rejects.toThrow(
      /permission denied/,
    );
    await expect(seed.sync.query('DELETE FROM content.home_banner')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('usage events accept banner_view and banner_click with a banner subject, keeping the others', async () => {
    const defs = (
      await seed.admin.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'`,
      )
    ).rows.map((x) => x.def);
    const kinds = defs.find((d) => d.includes('session_resume')) ?? '';
    for (const k of [
      'banner_view',
      'banner_click',
      'product_view',
      'search_history_clear',
      'letter_view',
      'announcement_view',
    ])
      expect(kinds, k).toContain(`'${k}'`);
    const subjects =
      defs.find((d) => d.includes("'notification'") && !d.includes('session_resume')) ?? '';
    for (const k of ['banner', 'product', 'letter', 'announcement'])
      expect(subjects, k).toContain(`'${k}'`);
  });
});
