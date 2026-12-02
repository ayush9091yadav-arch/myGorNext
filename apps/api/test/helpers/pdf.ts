import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Page sizes (points) and the text of each page, whitespace collapsed. No fonts, no fetch. */
export async function readPdf(
  bytes: Buffer,
): Promise<{ pages: { width: number; height: number; text: string }[]; text: string }> {
  const task = getDocument({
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
  try {
    const pdf = await task.promise;
    const pages: { width: number; height: number; text: string }[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const text = content.items
        .map((i) => ('str' in i ? i.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        // ₹ is drawn in its own font run (another Inter subset): rejoin it with its amount
        .replace(/₹ /g, '₹')
        .trim();
      pages.push({ width, height, text });
      page.cleanup();
    }
    return { pages, text: pages.map((p) => p.text).join(' ') };
  } finally {
    await task.destroy();
  }
}
