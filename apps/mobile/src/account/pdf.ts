import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { requestBytes } from '../api/client';

/**
 * Opening a document PDF in the phone's own viewer (Ruling 135; the ledger PDF went with Ruling
 * 399, and one an older build left behind is wiped when the app starts). This is the one file
 * allowed to touch the file system (test/no-device-storage.test.ts): a viewer app needs a file,
 * so the PDF is written into one cache folder, `cache/pdf/`, which is emptied before each new
 * PDF, on a firm switch, at sign-out and when the app starts. Nothing else is ever written. A
 * PDF still on its way when the folder is cleared from outside (sign-out, firm switch) is
 * dropped: it is never written or opened for the next session.
 *
 * Ruling 219: "Share" hands the same cached file to the system share sheet (`expo-sharing`),
 * where the partner can save it to Files or Drive or send it. The app itself never writes
 * outside `cache/pdf/` and never asks for storage permission; this is also the one file that
 * may import `expo-sharing`.
 *
 * Ruling 416: "Explain to customer" shares its image card the same way: the PNG (made on the
 * phone from the card, no GroNext price in it) is written to the same folder, emptied first,
 * and handed to the share sheet (WhatsApp and the rest).
 */

/**
 * Ruling 401: a letter's file may also be a picture; it goes the same way (the same folder, the
 * same clears), with its own type.
 */
export type FileType = 'pdf' | 'jpeg' | 'png';
const MIME: Record<FileType, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
};
const UTI: Record<FileType, string> = {
  pdf: 'com.adobe.pdf',
  jpeg: 'public.jpeg',
  png: 'public.png',
};

/** Open in the phone's viewer, or hand to the share sheet (save or send). */
export type PdfAction = 'open' | 'share';

export type PdfResult = 'ok' | 'rate_limited' | 'failed';

/** Shown for a 429 from either PDF route (as the web). */
export const TOO_MANY_DOWNLOADS = 'Too many downloads. Try again later.';
export const PDF_FAILED = 'The PDF could not be opened. Try again.';
export const SHARE_FAILED = 'The PDF could not be shared. Try again.';

/** A plain file name: letters, digits, dot, dash and underscore, ending ".pdf". */
export function safePdfName(name: string, type: FileType = 'pdf'): string {
  const ext = type === 'jpeg' ? 'jpg' : type;
  const base = name
    .replace(/\.(pdf|jpe?g|png)$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  return `${base || 'document'}.${ext}`;
}

const folder = () => new Directory(Paths.cache, 'pdf');

/** Bumped by every outside clear, so a PDF asked for before it is not kept after it. */
let cleared = 0;

/**
 * Empty the PDF folder (it is never backed up; this keeps it from holding old PDFs), and
 * drop any PDF that is still being fetched.
 */
export function clearPdfs(): void {
  cleared += 1;
  wipe();
}

function wipe(): void {
  try {
    const d = folder();
    if (d.exists) d.delete();
  } catch {
    // Nothing to clear, or the system is still reading it: the next clear removes it.
  }
}

/** GET the PDF with the bearer and open it in the system viewer, or share it. */
export async function openPdf(
  path: string,
  fallbackName: string,
  action: PdfAction = 'open',
  type: FileType = 'pdf',
): Promise<PdfResult> {
  const asked = cleared;
  const r = await requestBytes(path, MIME[type]);
  // Signed out or switched firm while it was on its way: this PDF belongs to the last session.
  if (asked !== cleared) return 'failed';
  if (!r.ok) return r.status === 429 ? 'rate_limited' : 'failed';
  try {
    wipe();
    const d = folder();
    d.create({ idempotent: true, intermediates: true });
    const name = safePdfName(r.fileName ?? fallbackName, type);
    const f = new File(d, name);
    f.create({ overwrite: true });
    await f.write(r.bytes);
    if (asked !== cleared) {
      wipe();
      return 'failed';
    }
    if (action === 'share')
      await shareAsync(f.uri, {
        mimeType: MIME[type],
        UTI: UTI[type],
        dialogTitle: name,
      });
    else await f.preview({ mimeType: MIME[type], title: name });
    return 'ok';
  } catch {
    wipe(); // a file that could not be written or opened is not left behind
    return 'failed';
  }
}

export const pdfMessage = (r: PdfResult, action: PdfAction = 'open'): string =>
  r === 'rate_limited'
    ? TOO_MANY_DOWNLOADS
    : r === 'failed'
      ? action === 'share'
        ? SHARE_FAILED
        : PDF_FAILED
      : '';

/** Ruling 416: hand a PNG (the offer explainer's card) to the share sheet, via the cache folder. */
export async function shareImage(png: Uint8Array, name: string): Promise<'ok' | 'failed'> {
  const asked = cleared;
  try {
    wipe();
    const d = folder();
    d.create({ idempotent: true, intermediates: true });
    const file = `${safePdfName(name).replace(/\.pdf$/, '')}.png`;
    const f = new File(d, file);
    f.create({ overwrite: true });
    await f.write(png);
    if (asked !== cleared) {
      wipe();
      return 'failed';
    }
    await shareAsync(f.uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: file });
    return 'ok';
  } catch {
    wipe();
    return 'failed';
  }
}

/**
 * Ruling 450: a product's share attaches its catalogue photo. The photo (GET with the bearer, as
 * every photo) is written to the same cache folder, emptied first, and its file URI handed back
 * for React Native's share sheet; null when it could not be fetched or written (the text is then
 * shared alone).
 */
export async function cachePhoto(path: string, name: string): Promise<string | null> {
  const asked = cleared;
  const r = await requestBytes(path, 'image/jpeg');
  if (asked !== cleared || !r.ok) return null;
  try {
    wipe();
    const d = folder();
    d.create({ idempotent: true, intermediates: true });
    const f = new File(d, safePdfName(name, 'jpeg'));
    f.create({ overwrite: true });
    await f.write(r.bytes);
    if (asked !== cleared) {
      wipe();
      return null;
    }
    return f.uri;
  } catch {
    wipe();
    return null;
  }
}
