import { Directory, File, Paths } from 'expo-file-system';
import { requestBytes } from '../api/client';

/**
 * Opening a ledger or document PDF in the phone's own viewer (Ruling 135). This is the one file
 * allowed to touch the file system (test/no-device-storage.test.ts): a viewer app needs a file,
 * so the PDF is written into one cache folder, `cache/pdf/`, which is emptied before each new
 * PDF, at sign-out and when the app starts. Nothing else is ever written.
 */

export type PdfResult = 'ok' | 'rate_limited' | 'failed';

/** Shown for a 429 from either PDF route (as the web). */
export const TOO_MANY_DOWNLOADS = 'Too many downloads. Try again later.';
export const PDF_FAILED = 'The PDF could not be opened. Try again.';

/** A plain file name: letters, digits, dot, dash and underscore, ending ".pdf". */
export function safePdfName(name: string): string {
  const base = name
    .replace(/\.pdf$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  return `${base || 'document'}.pdf`;
}

const folder = () => new Directory(Paths.cache, 'pdf');

/** Empty the PDF folder (it is never backed up; this keeps it from holding old statements). */
export function clearPdfs(): void {
  try {
    const d = folder();
    if (d.exists) d.delete();
  } catch {
    // Nothing to clear, or the system is still reading it: the next clear removes it.
  }
}

/** GET the PDF with the bearer and open it in the system viewer. */
export async function openPdf(path: string, fallbackName: string): Promise<PdfResult> {
  const r = await requestBytes(path, 'application/pdf');
  if (!r.ok) return r.status === 429 ? 'rate_limited' : 'failed';
  try {
    clearPdfs();
    const d = folder();
    d.create({ idempotent: true, intermediates: true });
    const name = safePdfName(r.fileName ?? fallbackName);
    const f = new File(d, name);
    f.create({ overwrite: true });
    await f.write(r.bytes);
    await f.preview({ mimeType: 'application/pdf', title: name });
    return 'ok';
  } catch {
    return 'failed';
  }
}

export const pdfMessage = (r: PdfResult): string =>
  r === 'rate_limited' ? TOO_MANY_DOWNLOADS : r === 'failed' ? PDF_FAILED : '';
