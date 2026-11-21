import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  numberNearLabel,
  pdfMatches,
  pdfText,
  PdfTimeout,
  PdfTooLarge,
} from '../src/account/pdf-check.js';
import { FsPdfSource, MAX_MANIFEST_BYTES } from '../src/account/pdf-source.js';
import { makePdf } from './helpers/make-pdf.js';

// Synthetic GSTIN (valid shape, not a real registration).
const GSTIN = '24AAAAA0000A1Z5';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'mygronext-pdfcheck-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('numberNearLabel', () => {
  it.each([
    ['Invoice No. 2620027', '2620027', true],
    ['Tax Invoice No: 2620027', '2620027', true],
    ['TAX INVOICE NO.2620027', '2620027', true],
    ['Credit Note # 55', '55', true],
    ['Document Number : 7001', '7001', true],
    ['Voucher No 9', '9', true],
    ['Qty 12', '12', false],
    ['Invoice No. 2620027/1', '2620027', false],
    ['Invoice No. 12620027', '2620027', false],
    ['Invoice No. 2620027-A', '2620027', false],
    ['Invoice No. 2620027.5', '2620027', false],
    ['Invoice No. 1,2620027', '2620027', false],
    ['Invoice Notes 2620027', '2620027', false],
    ['Invoice 2620027', '2620027', false],
    [`Invoice No. ${'x'.repeat(41)} 2620027`, '2620027', false],
    [`Invoice No. ${'x'.repeat(30)} 2620027`, '2620027', true],
    ['HSN 8418 Invoice No. 5001 Qty 2', '8418', false],
  ])('%s / %s -> %s', (text, number, want) => {
    expect(numberNearLabel(text, number)).toBe(want);
  });

  it('an empty number never matches', () => {
    expect(numberNearLabel('Invoice No. ', '')).toBe(false);
  });
});

describe('pdfMatches', () => {
  it('a number without a label does not match', async () => {
    const pdf = await makePdf([['TAX INVOICE', 'Qty 5001'], [`GSTIN: ${GSTIN}`]]);
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(false);
  });

  it('a number inside a longer reference does not match', async () => {
    const pdf = await makePdf([['Invoice No. IN-5001/26'], [`GSTIN: ${GSTIN}`]]);
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(false);
  });

  it('a GSTIN inside a longer token does not match', async () => {
    const pdf = await makePdf([['Invoice No. 5001'], [`GSTIN: X${GSTIN}9`]]);
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(false);
    const ok = await makePdf([['Invoice No. 5001'], [`GSTIN: ${GSTIN.toLowerCase()} State`]]);
    expect(await pdfMatches(ok, { number: '5001', gstin: GSTIN })).toBe(true);
  });

  it('too many pages is no match', async () => {
    const pages = Array.from({ length: 51 }, (_, i) =>
      i === 0 ? ['Invoice No. 5001', `GSTIN: ${GSTIN}`] : [`Page ${i + 1}`],
    );
    const pdf = await makePdf(pages);
    await expect(pdfText(pdf)).rejects.toBeInstanceOf(PdfTooLarge);
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(false);
    // 50 pages is still read.
    expect(
      await pdfMatches(await makePdf(pages.slice(0, 50)), { number: '5001', gstin: GSTIN }),
    ).toBe(true);
  });

  it('a slow parse times out', async () => {
    const pages = Array.from({ length: 30 }, (_, i) => [`Page ${i + 1} Invoice No. 5001 ${GSTIN}`]);
    const pdf = await makePdf(pages);
    await expect(pdfText(pdf, { timeoutMs: 1 })).rejects.toBeInstanceOf(PdfTimeout);
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN }, { timeoutMs: 1 })).toBe(false);
    // The default limit reads it.
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(true);
  });
});

describe('FsPdfSource size', () => {
  it('stat size, null when missing, same key checks', async () => {
    const file = join(dir, 'pdf', 'a.pdf');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(1234));
    const s = new FsPdfSource(join(dir, 'pdf'), 'test');
    expect(await s.size('a.pdf')).toBe(1234);
    expect(await s.size('missing.pdf')).toBeNull();
    for (const bad of ['../pdf/a.pdf', '/etc/passwd', 'x/../../a.pdf', ''])
      await expect(s.size(bad), bad).rejects.toThrow();
  });

  it('manifest over 10 MB is refused', async () => {
    expect(MAX_MANIFEST_BYTES).toBe(10 * 1024 * 1024);
    const file = join(dir, 'big', 'manifest', '2026-27', 'documents.csv');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.alloc(MAX_MANIFEST_BYTES + 1, 0x20));
    const s = new FsPdfSource(join(dir, 'big'), 'test');
    await expect(s.manifest('2026-27')).rejects.toThrow(/too large/);
  });
});
