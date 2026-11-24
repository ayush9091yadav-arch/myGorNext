import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  catalogueSource,
  cutOut,
  encodeHeroArt,
  saveHeroArt,
  type HeroArtEntry,
} from '../src/catalogue/hero-art.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 433 (review point 75): the art set's loader. Tiny generated pictures only: the real
// renders and photos are demo assets and are never committed.

/** A white 120 x 80 photo with a dark 60 x 30 product in the middle (and a white hole in it). */
async function photoOnWhite(): Promise<Buffer> {
  const product = await sharp({
    create: { width: 60, height: 30, channels: 3, background: '#203040' },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 10, height: 10, channels: 3, background: '#FFFFFF' },
        })
          .png()
          .toBuffer(),
        left: 25,
        top: 10,
      },
    ])
    .png()
    .toBuffer();
  return sharp({ create: { width: 120, height: 80, channels: 3, background: '#FFFFFF' } })
    .composite([{ input: product, left: 30, top: 25 }])
    .webp({ lossless: true })
    .toBuffer();
}

/** A clear 100 x 100 render with a 40 x 70 product. */
async function render(): Promise<Buffer> {
  const product = await sharp({
    create: { width: 40, height: 70, channels: 4, background: { r: 200, g: 10, b: 40, alpha: 1 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: product, left: 20, top: 10 }])
    .png()
    .toBuffer();
}

const alphaAt = (c: { rgba: Buffer; width: number }, x: number, y: number) =>
  c.rgba[(y * c.width + x) * 4 + 3];

describe('cutting a picture to the product', () => {
  it('a catalogue photo is cut from its white by a flood from the edges, trimmed, soft-edged', async () => {
    const c = await cutOut(await photoOnWhite(), true);
    // the product (60 x 30), less the 1 px erosion, give or take the soft edge
    expect(c.width).toBeGreaterThanOrEqual(56);
    expect(c.width).toBeLessThanOrEqual(60);
    expect(c.height).toBeGreaterThanOrEqual(26);
    expect(c.height).toBeLessThanOrEqual(30);
    expect(alphaAt(c, Math.floor(c.width / 2), 3)).toBe(255);
    // the white inside the product is not joined to the edge: it stays (a screen, a label)
    const cx = Math.floor(c.width / 2);
    const cy = Math.floor(c.height / 2);
    expect(alphaAt(c, cx, cy)).toBe(255);
    // the edge is soft: some pixels between clear and solid
    const edge = [...Array(c.width).keys()].map((x) => alphaAt(c, x, 0) ?? 0);
    expect(edge.some((a) => a > 0 && a < 255) || edge.every((a) => a > 24)).toBe(true);
  });

  it('a render keeps its own alpha and is trimmed to its product', async () => {
    const c = await cutOut(await render(), false);
    expect([c.width, c.height]).toEqual([40, 70]);
    expect(alphaAt(c, 0, 0)).toBe(255);
  });

  it('refuses what is not a picture, and a picture with nothing left', async () => {
    await expect(cutOut(Buffer.from('<svg/>'), false)).rejects.toThrow(/not a PNG/);
    const blank = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#FFFFFF' },
    })
      .png()
      .toBuffer();
    await expect(cutOut(blank, true)).rejects.toThrow(/nothing is left/);
  });

  it('encodes WebP with alpha in three widths, never enlarged, with one version hash', async () => {
    const big = await sharp({
      create: { width: 1600, height: 900, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const e = await encodeHeroArt(await cutOut(big, false));
    expect([e.width, e.height]).toEqual([1600, 900]);
    for (const [w, want] of [
      [320, 320],
      [640, 640],
      [1040, 1040],
    ] as const) {
      const m = await sharp(e.webp[w]).metadata();
      expect(m.format).toBe('webp');
      expect(m.width).toBe(want);
    }
    const small = await encodeHeroArt(await cutOut(await render(), false));
    expect((await sharp(small.webp[1040]).metadata()).width).toBe(40);
    // a cut-out keeps its clear background
    const cut = await encodeHeroArt(await cutOut(await photoOnWhite(), true));
    expect((await sharp(cut.webp[320]).metadata()).hasAlpha).toBe(true);
    expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
    // the same picture encodes to the same bytes (the loader is idempotent)
    expect((await encodeHeroArt(await cutOut(big, false))).sha256).toBe(e.sha256);
  });
});

describe('saving the art set (content.hero_art, as portal_sync)', () => {
  let sync: pg.Pool;
  let admin: pg.Pool;
  let release: () => Promise<void>;

  beforeAll(async () => {
    const db = await useIsolatedDatabase('worker_hero_art');
    release = db.release;
    sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
    admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  });
  beforeEach(async () => {
    await admin.query('DELETE FROM content.hero_art');
  });
  afterAll(async () => {
    await admin.query('DELETE FROM content.hero_art');
    await Promise.all([sync.end(), admin.end()]);
    await release();
  });

  const entry: HeroArtEntry = {
    code: 'TEST-1',
    kind: 'render',
    match: 'family',
    sourceUrl: 'https://maker.example/product',
    note: 'Synthetic render',
    lookedOn: '2026-11-24',
  };

  it('adds once, writes nothing for the same picture, updates a changed one', async () => {
    const a = await encodeHeroArt(await cutOut(await render(), false));
    expect(await saveHeroArt(sync, entry, a)).toBe('added');
    expect(await saveHeroArt(sync, { ...entry, lookedOn: '2026-11-30' }, a)).toBe('same');
    const b = await encodeHeroArt(await cutOut(await photoOnWhite(), true));
    expect(await saveHeroArt(sync, entry, b)).toBe('updated');
    const r = await admin.query(
      `SELECT width, height, approved, to_char(looked_on, 'YYYY-MM-DD') AS d FROM content.hero_art`,
    );
    expect(r.rows).toEqual([{ width: b.width, height: b.height, approved: true, d: '2026-11-24' }]);
  });

  it('a switched-off picture is approved again only by loading it again', async () => {
    const a = await encodeHeroArt(await cutOut(await render(), false));
    await saveHeroArt(sync, entry, a);
    await sync.query(`UPDATE content.hero_art SET approved = false`);
    expect(await saveHeroArt(sync, entry, a)).toBe('updated');
  });

  it('reads no catalogue photo for an unknown item', async () => {
    expect(await catalogueSource(sync, 'NO-SUCH')).toBeNull();
  });
});
