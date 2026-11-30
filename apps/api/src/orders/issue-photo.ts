/**
 * Order-issue photos are decoded and written again as JPEG before they are stored or sent on to
 * Sales Connect (security review 30-11): the magic-byte check alone let trailing payloads and the
 * camera's EXIF (GPS included) through. sharp drops all metadata unless asked to keep it.
 */
import { ORDER_ISSUE_PHOTO_MAX_BYTES, ORDER_ISSUE_PHOTO_MAX_SIDE } from '@mygronext/shared';
import sharp from 'sharp';

export const ISSUE_PHOTO_STORED_TYPE = 'image/jpeg';

/** Tried in order; a busy picture that lands over the stored cap is written again smaller. */
const QUALITIES = [85, 70, 55] as const;

/**
 * Clients scale to ORDER_ISSUE_PHOTO_MAX_SIDE before sending, so a bigger picture is not one of
 * ours: refuse it before it costs memory (security review 30-11; was 40 MP).
 */
const MAX_INPUT_PIXELS = 16e6;

/** Photos decoded at once in this process; the rest wait (security review 30-11). */
const PHOTO_SLOTS = 2;
let busy = 0;
const waiting: (() => void)[] = [];

/** Runs `work` once one of the PHOTO_SLOTS is free. */
export async function withPhotoSlot<T>(work: () => Promise<T>): Promise<T> {
  if (busy >= PHOTO_SLOTS) await new Promise<void>((r) => waiting.push(r));
  else busy += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busy -= 1;
  }
}

/** The photo as we store it (JPEG, at most ORDER_ISSUE_PHOTO_MAX_BYTES), or null when it does not decode. */
export async function reencodeIssuePhoto(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    return await withPhotoSlot(async () => {
      // Decoded, turned, flattened on white (a transparent PNG/WebP is not black) and scaled
      // once; only the JPEG step runs again per quality.
      const { data, info } = await sharp(bytes, {
        failOn: 'error',
        limitInputPixels: MAX_INPUT_PIXELS,
        animated: false,
      })
        .rotate()
        .flatten({ background: '#ffffff' })
        .resize({
          width: ORDER_ISSUE_PHOTO_MAX_SIDE,
          height: ORDER_ISSUE_PHOTO_MAX_SIDE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const raw = { width: info.width, height: info.height, channels: info.channels };
      for (const quality of QUALITIES) {
        const out = await sharp(data, { raw }).jpeg({ quality }).toBuffer();
        if (out.length <= ORDER_ISSUE_PHOTO_MAX_BYTES) return out;
      }
      return null;
    });
  } catch {
    return null;
  }
}
