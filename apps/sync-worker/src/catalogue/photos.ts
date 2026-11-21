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
    };
  } catch (err) {
    if (err instanceof PhotoRejected) throw err;
    throw new PhotoRejected('decode');
  }
}
