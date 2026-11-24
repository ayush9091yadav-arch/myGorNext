/**
 * Ruling 433 (review point 75; Fable's CHOICE.md "How the app gets the pictures"): the Home
 * slider's art set, content.hero_art. Every picture is decoded and written again by sharp as WebP
 * with alpha in three widths, so what partners download is bytes we produced. An official render
 * keeps its own clear background; an approved catalogue photo is cut from its white once, here:
 * a flood fill from the edges over near-white pixels, then a 1 px soft edge (the mock-ups' cut.py).
 * Both are trimmed to the product. Writing is idempotent: the same picture writes nothing.
 */
import { createHash } from 'node:crypto';
import { HERO_ART_WIDTHS } from '@mygronext/shared';
import type pg from 'pg';
import sharp from 'sharp';
import { sniffImage } from './photos.js';

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
/** A pixel this bright on every channel may be background (cut.py's threshold). */
const WHITE = 236;
/** Alpha above this counts as the product when trimming. */
const SOLID = 24;

export interface CutOut {
  /** Raw RGBA, trimmed to the product. */
  rgba: Buffer;
  width: number;
  height: number;
}

export interface HeroArtEncoded {
  width: number;
  height: number;
  sha256: string;
  webp: Record<(typeof HERO_ART_WIDTHS)[number], Buffer>;
}

async function decode(src: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  if (src.length > MAX_SOURCE_BYTES) throw new Error('the picture is larger than 20 MB');
  const kind = sniffImage(src);
  if (kind === null) throw new Error('the picture is not a PNG, JPEG or WebP');
  const { data, info } = await sharp(src, {
    failOn: 'warning',
    limitInputPixels: MAX_INPUT_PIXELS,
    animated: false,
  })
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** The box of pixels whose alpha is above SOLID, or null for an empty picture. */
function solidBox(a: Uint8Array, w: number, h: number) {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1)
      if (a[y * w + x]! > SOLID) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/**
 * The picture with a clear background, trimmed to the product. `fromWhite`: cut it from a white
 * background first (our catalogue photos); else keep its own alpha (the makers' renders).
 */
export async function cutOut(src: Buffer, fromWhite: boolean): Promise<CutOut> {
  const { data, width: w, height: h } = await decode(src);
  const n = w * h;
  const alpha = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) alpha[i] = data[i * 4 + 3]!;
  if (fromWhite) {
    // near-white (or already clear) pixels joined to the edge are the background
    const bg = new Uint8Array(n);
    const may = (i: number) =>
      data[i * 4 + 3]! <= 16 || Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) >= WHITE;
    const stack: number[] = [];
    const push = (i: number) => {
      if (bg[i] === 0 && may(i)) {
        bg[i] = 1;
        stack.push(i);
      }
    };
    for (let x = 0; x < w; x += 1) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += 1) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
    // the product's mask, eroded by 1 px (no white fringe) and softened (a feathered edge)
    const mask = new Uint8Array(n);
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        let keep = 255;
        for (let dy = -1; dy <= 1 && keep; dy += 1)
          for (let dx = -1; dx <= 1; dx += 1) {
            const yy = Math.min(h - 1, Math.max(0, y + dy));
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            if (bg[yy * w + xx] === 1) {
              keep = 0;
              break;
            }
          }
        mask[y * w + x] = keep;
      }
    const soft = await sharp(Buffer.from(mask), { raw: { width: w, height: h, channels: 1 } })
      .blur(0.9)
      .toColourspace('b-w')
      .extractChannel(0)
      .raw()
      .toBuffer();
    for (let i = 0; i < n; i += 1) alpha[i] = Math.min(alpha[i]!, soft[i]!);
  }
  const box = solidBox(alpha, w, h);
  if (box === null) throw new Error('nothing is left of the picture after the cut');
  const tw = box.x1 - box.x0 + 1;
  const th = box.y1 - box.y0 + 1;
  const out = Buffer.alloc(tw * th * 4);
  for (let y = 0; y < th; y += 1)
    for (let x = 0; x < tw; x += 1) {
      const si = ((box.y0 + y) * w + box.x0 + x) * 4;
      const di = (y * tw + x) * 4;
      out[di] = data[si]!;
      out[di + 1] = data[si + 1]!;
      out[di + 2] = data[si + 2]!;
      out[di + 3] = alpha[(box.y0 + y) * w + box.x0 + x]!;
    }
  return { rgba: out, width: tw, height: th };
}

/** The cut-out as WebP with alpha in the three kept widths (never enlarged). */
export async function encodeHeroArt(c: CutOut): Promise<HeroArtEncoded> {
  const webp = {} as HeroArtEncoded['webp'];
  const h = createHash('sha256');
  for (const w of HERO_ART_WIDTHS) {
    webp[w] = await sharp(c.rgba, { raw: { width: c.width, height: c.height, channels: 4 } })
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: 82, alphaQuality: 90, effort: 5 })
      .toBuffer();
    h.update(webp[w]);
  }
  return { width: c.width, height: c.height, sha256: h.digest('hex'), webp };
}

export interface HeroArtEntry {
  code: string;
  kind: 'render' | 'catalogue';
  match: 'exact' | 'family';
  sourceUrl: string | null;
  note: string | null;
  lookedOn: string;
}

/**
 * Writes one entry (approved) as portal_sync: 'added', 'updated', or 'same' when the stored row
 * already has these bytes and words. Never deletes.
 */
export async function saveHeroArt(
  db: pg.Pool | pg.Client,
  e: HeroArtEntry,
  art: HeroArtEncoded,
): Promise<'added' | 'updated' | 'same'> {
  const r = await db.query<{ added: boolean }>(
    `INSERT INTO content.hero_art AS h (item_code, kind, match, source_url, note, looked_on, approved,
                                        width, height, sha256, webp_320, webp_640, webp_1040)
     VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (item_code) DO UPDATE
       SET kind = EXCLUDED.kind, match = EXCLUDED.match, source_url = EXCLUDED.source_url,
           note = EXCLUDED.note, looked_on = EXCLUDED.looked_on, approved = true,
           width = EXCLUDED.width, height = EXCLUDED.height, sha256 = EXCLUDED.sha256,
           webp_320 = EXCLUDED.webp_320, webp_640 = EXCLUDED.webp_640,
           webp_1040 = EXCLUDED.webp_1040, updated_at = now()
     -- the same picture and words write nothing (the first look's day is kept)
     WHERE (h.kind, h.match, h.source_url, h.note, h.approved, h.sha256)
           IS DISTINCT FROM (EXCLUDED.kind, EXCLUDED.match, EXCLUDED.source_url, EXCLUDED.note,
                             true, EXCLUDED.sha256)
     RETURNING (xmax = 0) AS added`,
    [
      e.code,
      e.kind,
      e.match,
      e.sourceUrl,
      e.note,
      e.lookedOn,
      art.width,
      art.height,
      art.sha256,
      art.webp[320],
      art.webp[640],
      art.webp[1040],
    ],
  );
  const row = r.rows[0];
  return row === undefined ? 'same' : row.added ? 'added' : 'updated';
}

/** Our own catalogue photo of an item (its first, full size), or null. */
export async function catalogueSource(
  db: pg.Pool | pg.Client,
  code: string,
): Promise<Buffer | null> {
  const r = await db.query<{ full_webp: Buffer }>(
    `SELECT p.full_webp FROM catalogue.photo p JOIN catalogue.item i ON i.id = p.item_id
      WHERE i.code = $1 ORDER BY p.ord LIMIT 1`,
    [code],
  );
  return r.rows[0]?.full_webp ?? null;
}
