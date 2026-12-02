import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measurePhoto, measureStoredPhotos, reencode } from '../src/catalogue/photos.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 433 (review points 77 to 79): a photo's white edge and its card picture trimmed to the
// product. Tiny generated pictures only.

/** A 1000 x 1000 photo on `bg` with a dark 200 x 100 product at (300, 400). */
async function photo(bg: string): Promise<Buffer> {
  const product = await sharp({
    create: { width: 200, height: 100, channels: 3, background: '#203040' },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width: 1000, height: 1000, channels: 3, background: bg } })
    .composite([{ input: product, left: 300, top: 400 }])
    .webp({ quality: 90 })
    .toBuffer();
}

describe('measuring a photo', () => {
  it('a white-edged photo: edge 1, the card picture trimmed to the product', async () => {
    const m = await measurePhoto(await photo('#FFFFFF'));
    expect(m.whiteEdge).toBe(1);
    const t = await sharp(m.trimThumb!).metadata();
    expect(t.format).toBe('webp');
    // the product is 2:1; trimmed it fills the picture (give or take the WebP's soft edge)
    expect(t.width).toBeGreaterThanOrEqual(198);
    expect(t.width).toBeLessThanOrEqual(206);
    expect(t.height).toBeGreaterThanOrEqual(98);
    expect(t.height).toBeLessThanOrEqual(106);
  });

  it('a photo on a coloured background is weak and not trimmed', async () => {
    const m = await measurePhoto(await photo('#F4C2D0'));
    expect(m.whiteEdge).toBe(0);
    expect(m.trimThumb).toBeNull();
  });

  it('the sync measures every new photo as it re-encodes it', async () => {
    const e = await reencode(await photo('#FFFFFF'));
    expect(e.whiteEdge).toBe(1);
    expect(e.trimThumb).not.toBeNull();
  });
});

describe('measuring the stored photos (photo-measure, as portal_sync)', () => {
  let sync: pg.Pool;
  let release: () => Promise<void>;

  beforeAll(async () => {
    const db = await useIsolatedDatabase('worker_photo_measure');
    release = db.release;
    sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
    await sync.query(
      `INSERT INTO catalogue.brand (code, slug, name) VALUES ('PM-B', 'pm-b', 'Nimbus')`,
    );
    await sync.query(
      `INSERT INTO catalogue.item_group (code, slug, name, category)
       VALUES ('PM-G', 'pm-g', 'Fans', 'SDA')`,
    );
    for (const [code, bg] of [
      ['PM-1', '#FFFFFF'],
      ['PM-2', '#F4C2D0'],
    ] as const) {
      await sync.query(
        `INSERT INTO catalogue.item (code, name, brand_id, group_id, created_on, nlc_incl_gst,
                                     search, synced_at)
         SELECT $1, 'Synthetic', b.id, g.id, '2026-11-01', 0, 'synthetic', now()
           FROM catalogue.brand b, catalogue.item_group g
          WHERE b.code = 'PM-B' AND g.code = 'PM-G'`,
        [code],
      );
      const full = await photo(bg);
      await sync.query(
        `INSERT INTO catalogue.photo (item_id, ord, sha256, full_webp, thumb_webp, width, height)
         SELECT id, 0, $2, $3, $3, 1000, 1000 FROM catalogue.item WHERE code = $1`,
        [code, 'c'.repeat(64), full],
      );
    }
  });
  afterAll(async () => {
    await sync.query(`DELETE FROM catalogue.item WHERE code LIKE 'PM-%'`);
    await sync.query(`DELETE FROM catalogue.item_group WHERE code = 'PM-G'`);
    await sync.query(`DELETE FROM catalogue.brand WHERE code = 'PM-B'`);
    await sync.end();
    await release();
  });

  it('measures each once; a white 1000 px photo is good, a pink one is not', async () => {
    expect(await measureStoredPhotos(sync, 1)).toEqual({ measured: 2, trimmed: 1 });
    expect(await measureStoredPhotos(sync)).toEqual({ measured: 0, trimmed: 0 });
    const r = await sync.query<{ code: string; good: boolean; trimmed: boolean }>(
      `SELECT i.code, p.good, p.trim_thumb_webp IS NOT NULL AS trimmed
         FROM catalogue.photo p JOIN catalogue.item i ON i.id = p.item_id ORDER BY i.code`,
    );
    expect(r.rows).toEqual([
      { code: 'PM-1', good: true, trimmed: true },
      { code: 'PM-2', good: false, trimmed: false },
    ]);
  });
});
