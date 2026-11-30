/**
 * The in-file check (Rulings 75, 96): a PDF is published to a partner only when its own text
 * names the document's number next to a document label (as a whole token) and the partner's
 * GSTIN (as a whole token). The manifest alone is never trusted for that.
 *
 * pdfjs-dist's legacy Node build, text only: no font faces, no system fonts, nothing fetched,
 * no XFA (a PDF's scripts are never run: only text is read).
 * A file is read only up to MAX_PAGES pages and TIMEOUT_MS milliseconds. The timeout fires
 * between pages (pdfjs parses in this thread), so one slow page still runs to its end before the
 * read is abandoned: the limits bound a crafted file, they do not make it free (security review
 * 30-11).
 */
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

export const MAX_PAGES = 50;
export const TIMEOUT_MS = 10_000;

/** The file has more pages than the check reads. */
export class PdfTooLarge extends Error {
  constructor() {
    super('pdf has too many pages');
    this.name = 'PdfTooLarge';
  }
}

/** The text was not read within the time limit. */
export class PdfTimeout extends Error {
  constructor() {
    super('pdf read timed out');
    this.name = 'PdfTimeout';
  }
}

export interface PdfLimits {
  maxPages?: number;
  timeoutMs?: number;
}

/**
 * The text of every page, joined with spaces, whitespace collapsed. Throws on a bad file,
 * PdfTooLarge over `maxPages`, PdfTimeout after `timeoutMs` (the pdfjs task is destroyed).
 */
export async function pdfText(
  bytes: Buffer,
  { maxPages = MAX_PAGES, timeoutMs = TIMEOUT_MS }: PdfLimits = {},
): Promise<string> {
  const task = getDocument({
    // pdfjs takes ownership of the array it is given: pass a copy.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    // No XFA forms (security review 30-11). pdfjs >= 6.2.108 for GHSA-hq66-cqwq-w95j; it has no
    // eval and no scripting option here (getDocument never runs a PDF's scripts).
    enableXfa: false,
    stopAtErrors: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  const read = async (): Promise<string> => {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new PdfTooLarge();
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      // pdfjs 6 passes its messages on promises only, so the timeout could never fire during a
      // read: let the event loop turn before each page (security review 30-11).
      await new Promise<void>((resolve) => setImmediate(resolve));
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
      page.cleanup();
    }
    return pages.join(' ').replace(/\s+/g, ' ').trim();
  };
  let timer: NodeJS.Timeout | undefined;
  const work = read();
  // After a timeout the read is abandoned; its later rejection (task destroyed) is expected.
  work.catch(() => undefined);
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PdfTimeout()), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await task.destroy();
  }
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One constant (Ruling 96 undo): a document label followed by No / No. / Number / #. */
const LABEL =
  /(?<![\p{L}\p{N}])(?:tax\s*invoice|invoice|credit\s*note|document|doc|bill|voucher)\s*(?:number|no\.?|#)(?!\p{L})/giu;
/** The number starts at most this many characters after the label ends. */
const LABEL_GAP = 40;
/** A character that, touching the number, makes it part of a longer reference. */
const TOUCH = /[\p{L}\p{N}/\-.,]/u;

/**
 * True when `number` stands as a whole token (no letter, digit, '/', '-', '.' or ',' touching
 * it; the label's own '.' directly before it is fine) starting within LABEL_GAP characters
 * after a document label.
 */
export function numberNearLabel(text: string, number: string): boolean {
  const n = number.trim();
  if (n === '') return false;
  for (const m of text.matchAll(LABEL)) {
    const end = m.index + m[0].length;
    const window = text.slice(end, end + LABEL_GAP + n.length);
    for (let i = window.indexOf(n); i !== -1 && i <= LABEL_GAP; i = window.indexOf(n, i + 1)) {
      const at = end + i;
      const before = at === end ? '' : (text[at - 1] ?? '');
      const after = text[at + n.length] ?? '';
      if (!TOUCH.test(before) && !TOUCH.test(after)) return true;
    }
  }
  return false;
}

/**
 * True when the file's text has `number` next to a document label (numberNearLabel) and
 * `gstin` as a whole token (case-insensitive). An extraction error, too many pages or a
 * timeout is false.
 */
export async function pdfMatches(
  bytes: Buffer,
  want: { number: string; gstin: string },
  limits: PdfLimits = {},
): Promise<boolean> {
  const number = want.number.trim();
  const gstin = want.gstin.trim().toUpperCase();
  if (number === '' || gstin === '') return false;
  let text: string;
  try {
    text = await pdfText(bytes, limits);
  } catch {
    return false;
  }
  const gstinToken = new RegExp(`(?<![\\p{L}\\p{N}])${escape(gstin)}(?![\\p{L}\\p{N}])`, 'iu');
  return numberNearLabel(text, number) && gstinToken.test(text);
}
