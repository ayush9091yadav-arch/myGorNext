import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vitest';
import { pdfText } from '../src/account/pdf-check.js';
import { makePdf } from './helpers/make-pdf.js';

// The real pdfjs, with getDocument watched so its options can be read.
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', async (load) => {
  const real = await load<typeof import('pdfjs-dist/legacy/build/pdf.mjs')>();
  return { ...real, getDocument: vi.fn(real.getDocument) };
});

describe('pdfText reads a file with pdfjs locked down (security review 30-11)', () => {
  it('pdfjs is past GHSA-hq66-cqwq-w95j (fixed in 6.2.108)', () => {
    const [major = 0, minor = 0, patch = 0] = pdfjs.version.split('.').map(Number);
    expect(major * 1e6 + minor * 1e3 + patch, pdfjs.version).toBeGreaterThanOrEqual(6_002_108);
  });

  it('no XFA, no fonts, nothing fetched', async () => {
    const text = await pdfText(await makePdf([['Invoice No. 5001']]));
    expect(text).toContain('Invoice No. 5001');
    const opts = vi.mocked(pdfjs.getDocument).mock.calls[0]?.[0];
    expect(opts).toMatchObject({
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
    });
  });
});
