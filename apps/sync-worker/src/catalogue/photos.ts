/**
 * Catalogue photo re-encode (decision 105). Every photo from the feed is decoded and written
 * again as WebP by sharp, so what partners download is bytes we produced: no metadata (EXIF,
 * GPS, ICC, XMP; sharp drops it unless asked to keep it), no trailing payloads, a bounded size.
 *
 * Order of checks: size (10 MB), then magic bytes (JPEG / PNG / WebP only, so SVG, PDF, GIF,
 * TIFF or HEIC never reach a decoder), then a strict decode (`failOn: 'warning'`: a truncated
 * or damaged file is refused, not half-rendered) with a 40 Mpx pixel limit against
 * decompression bombs. A refused photo throws PhotoRejected; the sync skips it.
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { MAX_PHOTO_BYTES } from './source.js';

export const FULL_SIDE = 1200;
export const THUMB_SIDE = 400;
const MAX_INPUT_PIXELS = 40_000_000;
const WEBP_QUALITY = 80;

export type ImageKind = 'jpeg' | 'png' | 'webp';

export class PhotoRejected extends Error {
  constructor(readonly reason: 'too_large' | 'not_image' | 'decode') {
    super(`photo rejected: ${reason}`);
    this.name = 'PhotoRejected';
  }
}

export interface EncodedPhoto {
  full: Buffer;
  thumb: Buffer;
  /** Of the full-size WebP. */
  width: number;
  height: number;
  /** sha-256 (hex) of the SOURCE bytes: an unchanged source is not re-encoded. */
  sha256: string;
  /** Ruling 433 (points 77-79): the share of the edge that is white, 0 to 1. */
  whiteEdge: number;
  /** Ruling 433 (point 78): the card picture trimmed to the product; null when not white-edged. */
  trimThumb: Buffer | null;
}

/** A pixel whose every channel is this bright counts as white (the review's photo scan). */
const EDGE_WHITE = 240;
/** A photo is trimmed for its card only when this much of its edge is white. */
export const TRIM_MIN_EDGE = 0.98;

/**
 * Ruling 433 (review points 77 to 79): a photo's white edge (the review's scan: about 40 samples
 * along each side, white when every channel is 240 or more) and, for a white-edged photo, its card
 * picture trimmed to the product's own edges (a thumbnail of 400 px at most). Measured on the
 * full-size WebP the sync stored, so the same photo always measures the same.
 */
export async function measurePhoto(
  full: Buffer,
): Promise<{ whiteEdge: number; trimThumb: Buffer | null }> {
  const { data, info } = await sharp(full, { limitInputPixels: MAX_INPUT_PIXELS })
    .flatten({ background: '#FFFFFF' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const white = (x: number, y: number) => {
    const i = (y * W + x) * 3;
    return Math.min(data[i]!, data[i + 1]!, data[i + 2]!) >= EDGE_WHITE;
  };
  let n = 0;
  let w = 0;
  const sx = Math.max(1, Math.floor(W / 40));
  const sy = Math.max(1, Math.floor(H / 40));
  for (let x = 0; x < W; x += sx) {
    n += 2;
    w += (white(x, 0) ? 1 : 0) + (white(x, H - 1) ? 1 : 0);
  }
  for (let y = 0; y < H; y += sy) {
    n += 2;
    w += (white(0, y) ? 1 : 0) + (white(W - 1, y) ? 1 : 0);
  }
  const whiteEdge = Math.round((w / n) * 100) / 100;
  if (whiteEdge < TRIM_MIN_EDGE) return { whiteEdge, trimThumb: null };
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1)
      if (!white(x, y)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return { whiteEdge, trimThumb: null };
  const trimThumb = await sharp(data, { raw: { width: W, height: H, channels: 3 } })
    .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
    .resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
  return { whiteEdge, trimThumb };
}

/** The image type from its first bytes, or null for anything but JPEG, PNG and WebP. */
export function sniffImage(b: Buffer): ImageKind | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    return 'png';
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  return null;
}

export async function reencode(bytes: Buffer): Promise<EncodedPhoto> {
  if (bytes.length > MAX_PHOTO_BYTES) throw new PhotoRejected('too_large');
  const kind = sniffImage(bytes);
  if (kind === null) throw new PhotoRejected('not_image');
  const open = () =>
    sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_INPUT_PIXELS, animated: false });
  try {
    // The decoder must agree with the magic bytes (no polyglot handed to another loader).
    const meta = await open().metadata();
    if (meta.format !== kind) throw new PhotoRejected('not_image');
    const encode = (side: number) =>
      open()
        .rotate() // apply the EXIF orientation before the EXIF is dropped
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
    const full = await encode(FULL_SIDE);
    const thumb = await encode(THUMB_SIDE);
    return {
      full: full.data,
      thumb: thumb.data,
      width: full.info.width,
      height: full.info.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      ...(await measurePhoto(full.data)),
    };
  } catch (err) {
    if (err instanceof PhotoRejected) throw err;
    throw new PhotoRejected('decode');
  }
}

/**
 * Ruling 433: measures the stored photos not measured yet (older than migration 063), as
 * portal_sync, a batch at a time. Idempotent: a measured photo is never read again. Returns how
 * many were measured and how many of those are good.
 */
export async function measureStoredPhotos(
  db: { query: <R extends object>(sql: string, args?: unknown[]) => Promise<{ rows: R[] }> },
  batch = 20,
): Promise<{ measured: number; trimmed: number }> {
  let measured = 0;
  let trimmed = 0;
  for (;;) {
    const r = await db.query<{ id: string; full_webp: Buffer }>(
      `SELECT id, full_webp FROM catalogue.photo WHERE white_edge IS NULL ORDER BY id LIMIT $1`,
      [batch],
    );
    if (r.rows.length === 0) break;
    for (const row of r.rows) {
      let m: { whiteEdge: number; trimThumb: Buffer | null };
      try {
        m = await measurePhoto(row.full_webp);
      } catch {
        // a stored photo that no longer decodes: measured as weak, never picked
        m = { whiteEdge: 0, trimThumb: null };
      }
      await db.query(
        `UPDATE catalogue.photo SET white_edge = $2, trim_thumb_webp = $3
          WHERE id = $1 AND white_edge IS NULL`,
        [row.id, m.whiteEdge, m.trimThumb],
      );
      measured += 1;
      if (m.trimThumb !== null) trimmed += 1;
    }
  }
  return { measured, trimmed };
}
