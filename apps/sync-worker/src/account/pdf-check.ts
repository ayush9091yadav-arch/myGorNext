/**
 * The in-file check (Ruling 75): a PDF is published to a partner only when its own text names
 * the document's number (as a whole token) and the partner's GSTIN. The manifest alone is never
 * trusted for that.
 *
 * pdfjs-dist's legacy Node build, text only: no font faces, no system fonts, nothing fetched.
 */
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** The text of every page, joined with spaces, whitespace collapsed. Throws on a bad file. */
export async function pdfText(bytes: Buffer): Promise<string> {
  const task = getDocument({
    // pdfjs takes ownership of the array it is given: pass a copy.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
      page.cleanup();
    }
    return pages.join(' ').replace(/\s+/g, ' ').trim();
  } finally {
    await task.destroy();
  }
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when the file's text contains `number` as a whole token (no letter or digit touching
 * it on either side) and `gstin` (case-insensitive). An extraction error is false.
 */
export async function pdfMatches(
  bytes: Buffer,
  want: { number: string; gstin: string },
): Promise<boolean> {
  const number = want.number.trim();
  const gstin = want.gstin.trim().toUpperCase();
  if (number === '' || gstin === '') return false;
  let text: string;
  try {
    text = await pdfText(bytes);
  } catch {
    return false;
  }
  const token = new RegExp(`(?<![\\p{L}\\p{N}])${escape(number)}(?![\\p{L}\\p{N}])`, 'u');
  return token.test(text) && text.toUpperCase().includes(gstin);
}
