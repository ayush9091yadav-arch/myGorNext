import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FsPdfSource } from '../src/account/pdf-source.js';
import { checkSource, currentFy, matchFile } from '../src/cli/pdf-source.js';
import { makePdf } from './helpers/make-pdf.js';

// Synthetic values only.
const GSTIN = '24AAAAA0000A1Z5';
const HEADER =
  'type,doc_entry,doc_num,doc_date,card_code,status,irn,no_irn_reason,s3_key,uploaded_at,sap_update';
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function store(files: Record<string, string | Buffer>): FsPdfSource {
  const d = mkdtempSync(join(tmpdir(), 'mygronext-pdfcli-'));
  dirs.push(d);
  for (const [k, v] of Object.entries(files)) {
    mkdirSync(dirname(join(d, k)), { recursive: true });
    writeFileSync(join(d, k), v);
  }
  return new FsPdfSource(d, 'test');
}

const run = async (f: (out: (l: string) => void) => Promise<number>) => {
  const lines: string[] = [];
  const code = await f((l) => lines.push(l));
  return { code, text: lines.join('\n') };
};

describe('pdf-source check (Ruling 291)', () => {
  it('reads the manifest and one uploaded PDF, printing counts only', async () => {
    const src = store({
      'manifest/2026-27/documents.csv': `${HEADER}\nINV,1,5001,2026-05-10,C-SECRET-1,uploaded,Y,,invoices/2026-27/5001.pdf,x,y\nINV,2,5002,2026-05-11,C-SECRET-1,waiting_irn,N,,,,\n`,
      'invoices/2026-27/5001.pdf': Buffer.alloc(2048, 1),
    });
    const r = await run((out) => checkSource(src, '2026-27', out));
    expect(r.code).toBe(0);
    expect(r.text).toContain('manifest 2026-27: 2 rows, 1 uploaded');
    expect(r.text).toContain('pdf source ok: one uploaded PDF read (2 KB)');
    expect(r.text).not.toMatch(/C-SECRET|5001|invoices\//);
  });

  it('fails when an uploaded PDF is missing, or the manifest cannot be read', async () => {
    const src = store({
      'manifest/2026-27/documents.csv': `${HEADER}\nINV,1,5001,2026-05-10,C1,uploaded,Y,,invoices/2026-27/5001.pdf,x,y\n`,
    });
    expect((await run((out) => checkSource(src, '2026-27', out))).code).toBe(1);
    const broken = {
      manifest: () =>
        Promise.reject(
          Object.assign(new Error('x'), {
            name: 'AccessDenied',
            $metadata: { httpStatusCode: 403 },
          }),
        ),
      size: () => Promise.resolve(null),
      get: () => Promise.resolve(null),
    };
    const r = await run((out) => checkSource(broken, '2026-27', out));
    expect(r).toEqual({
      code: 1,
      text: 'pdf source FAILED: the manifest of 2026-27 could not be read: AccessDenied (HTTP 403)',
    });
  });

  it('fails when a missing PDF is refused instead of "not there" (no s3:ListBucket, Ruling 296)', async () => {
    const real = store({
      'manifest/2026-27/documents.csv': `${HEADER}\nINV,1,5001,2026-05-10,C1,uploaded,Y,,invoices/2026-27/5001.pdf,x,y\n`,
      'invoices/2026-27/5001.pdf': Buffer.alloc(2048, 1),
    });
    const asked: string[] = [];
    const noList = {
      manifest: (fy: string) => real.manifest(fy),
      get: (key: string) => real.get(key),
      size: async (key: string) => {
        asked.push(key);
        const size = await real.size(key);
        if (size === null)
          throw Object.assign(new Error('x'), {
            name: 'AccessDenied',
            $metadata: { httpStatusCode: 403 },
          });
        return size;
      },
    };
    const r = await run((out) => checkSource(noList, '2026-27', out));
    expect(r.code).toBe(1);
    expect(r.text).toContain('s3:ListBucket');
    expect(r.text).toContain('AccessDenied (HTTP 403)');
    expect(asked).toEqual(['invoices/2026-27/not-there.pdf']);
  });

  it('an empty year is reachable but says so', async () => {
    const r = await run((out) => checkSource(store({}), '2027-28', out));
    expect(r.code).toBe(0);
    expect(r.text).toContain('has no uploaded PDF yet');
  });

  it('the current year is India time: 31 Mar 19:00 UTC is already 1 Apr', () => {
    expect(currentFy(new Date('2027-03-31T18:00:00Z'))).toBe('2026-27');
    expect(currentFy(new Date('2027-03-31T19:00:00Z'))).toBe('2027-28');
  });
});

describe('pdf-source match (Ruling 291)', () => {
  it('says which part passes, and MATCH only when all do', async () => {
    const good = await makePdf([
      ['TAX INVOICE', 'Invoice No. 5001   Date 10-05-2026', `GSTIN: ${GSTIN}`],
    ]);
    const r = await run((out) => matchFile(good, '5001', GSTIN, out));
    expect(r.code).toBe(0);
    expect(r.text).toContain('MATCH: this file would be published');
    expect(r.text).not.toContain('NO ');

    const noLabel = await makePdf([['Qty 5001', `GSTIN: ${GSTIN}`]]);
    const n = await run((out) => matchFile(noLabel, '5001', GSTIN, out));
    expect(n.code).toBe(1);
    expect(n.text).toContain(
      'NO   the number stands whole within 40 characters after a document label',
    );
    expect(n.text).toContain('yes  the GSTIN stands whole in the text');

    const notPdf = await run((out) => matchFile(Buffer.from('hello'), '5001', GSTIN, out));
    expect(notPdf.code).toBe(1);
    expect(notPdf.text).toContain('NO   starts with %PDF-');
  });
});
