/**
 * Order-issue photos are decoded and written again as JPEG before they are stored or sent on to
 * Sales Connect (security review 30-11): the magic-byte check alone let trailing payloads and the
 * camera's EXIF (GPS included) through. sharp drops all metadata unless asked to keep it.
 */
import { ORDER_ISSUE_PHOTO_MAX_BYTES } from '@mygronext/shared';
import sharp from 'sharp';

export const ISSUE_PHOTO_STORED_TYPE = 'image/jpeg';

/** Tried in order; a busy picture that lands over the stored cap is written again smaller. */
const QUALITIES = [85, 70, 55] as const;

/** The photo as we store it (JPEG, at most ORDER_ISSUE_PHOTO_MAX_BYTES), or null when it does not decode. */
export async function reencodeIssuePhoto(bytes: Uint8Array): Promise<Buffer | null> {
  try {
    for (const quality of QUALITIES) {
      const out = await sharp(bytes, { failOn: 'error', limitInputPixels: 40e6, animated: false })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality })
        .toBuffer();
      if (out.length <= ORDER_ISSUE_PHOTO_MAX_BYTES) return out;
    }
    return null;
  } catch {
    return null;
  }
}
