/** Synthetic PDFs for tests (pdfkit): one page per entry, each page's text lines. */
import PDFDocument from 'pdfkit';

export async function makePdf(pages: string[][]): Promise<Buffer> {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    doc.on('end', () => resolve());
    doc.on('error', reject);
  });
  for (const lines of pages) {
    doc.addPage();
    for (const l of lines) doc.text(l);
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
