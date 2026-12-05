import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SapAccountRows } from '../src/account/queries.js';
import type { AccountSource } from '../src/account/sap-source.js';
import { pdfMatches, pdfText } from '../src/account/pdf-check.js';
import {
  MAX_RECHECKS_PER_RUN,
  publishFirmPdfs,
  resetSourceFailureStreak,
  SOURCE_ALERT_AFTER_MS,
} from '../src/account/pdf-publish.js';
import {
  financialYear,
  FsPdfSource,
  ObjectTooLarge,
  type ManifestRow,
  type PdfSource,
} from '../src/account/pdf-source.js';
import { S3PdfSource } from '../src/account/s3-pdf-source.js';
import { AccountSync } from '../src/account/sync.js';
import { createLogger } from '../src/logger.js';
import { sapRows } from './fixtures/account-sap.js';
import { useIsolatedDatabase } from './helpers/db.js';
import { makePdf } from './helpers/make-pdf.js';

// Synthetic GSTINs (valid shape, not real registrations).
const GSTIN = '24AAAAA0000A1Z5';
const OTHER_GSTIN = '24BBBBB1111B1Z5';
const NOW = () => new Date('2026-11-20T06:00:00Z');
const HEADER =
  'type,doc_entry,doc_num,doc_date,card_code,status,irn,no_irn_reason,s3_key,uploaded_at,sap_update';

let sync: pg.Pool;
let api: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let dir: string;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_pdf');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  api = new pg.Pool({ connectionString: db.urls.API, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});

afterAll(async () => {
  await Promise.all([sync.end(), api.end(), admin.end()]);
  await release();
});

beforeEach(async () => {
  lines.length = 0;
  resetSourceFailureStreak();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), 'mygronext-pdf-'));
  await admin.query(
    `TRUNCATE dealer.document_pdf, dealer.document, dealer.open_item, dealer.ledger_line,
              dealer.account, dealer.credit_snapshot, audit.alert, audit.event, core.firm CASCADE`,
  );
});

async function firm(gstin: string | null = GSTIN): Promise<{ id: string; card: string }> {
  const id = randomUUID();
  const card = `C-T-${randomUUID().slice(0, 6)}`;
  await sync.query(
    `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Test Firm', 'g1', true)`,
    [id, card],
  );
  await sync.query(
    `INSERT INTO dealer.account (firm_id, card_name, gstin, window_start, opening, sap_balance, synced_at)
     VALUES ($1, 'Test Firm', $2, '2025-04-01', 0, 0, now())`,
    [id, gstin],
  );
  return { id, card };
}

async function doc(
  firmId: string,
  o: { sapType?: 13 | 14; docEntry: number; number: string; date: string },
): Promise<string> {
  const sapType = o.sapType ?? 13;
  const r = await sync.query<{ id: string }>(
    `INSERT INTO dealer.document (firm_id, code, sap_type, doc_entry, number, doc_date, total, cancelled)
     VALUES ($1, $2, $3, $4, $5, $6, 100, false) RETURNING id`,
    [firmId, sapType === 13 ? 'IN' : 'CN', sapType, o.docEntry, o.number, o.date],
  );
  return r.rows[0]!.id;
}

interface Row {
  type?: 'INV' | 'CN';
  docEntry: number;
  docNum: number;
  date: string;
  card: string;
  status?: string;
  key?: string | null;
  /** The manifest's uploaded_at (default: one fixed upload). */
  uploadedAt?: string;
}

function manifest(fy: string, rows: Row[]): void {
  const body = rows.map((r) =>
    [
      r.type ?? 'INV',
      r.docEntry,
      r.docNum,
      r.date,
      r.card,
      r.status ?? 'uploaded',
      '',
      '',
      r.key === undefined ? `pdf/${fy}/${r.type ?? 'INV'}-${r.docEntry}.pdf` : (r.key ?? ''),
      r.uploadedAt ??
        (r.status === undefined || r.status === 'uploaded' ? '2026-11-19 02:00:00' : ''),
      '',
    ].join(','),
  );
  const file = join(dir, 'manifest', fy, 'documents.csv');
  mkdirSync(dirname(file), { recursive: true });
  // Inkwell writes a UTF-8 BOM.
  writeFileSync(file, '\ufeff' + [HEADER, ...body].join('\r\n') + '\r\n');
}

function put(key: string, bytes: Buffer): void {
  const file = join(dir, key);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/** A PDF shaped like an invoice: the number and the buyer's GSTIN on page 1. */
function invoicePdf(number: string, gstin: string): Promise<Buffer> {
  return makePdf([
    ['TAX INVOICE', `Invoice No. ${number}   Date 10-05-2026`],
    [`Buyer GSTIN: ${gstin}`, 'Page 2 of 2'],
  ]);
}

/** Counts reads; otherwise the filesystem source. */
class CountingSource implements PdfSource {
  readonly fs: FsPdfSource;
  gets = 0;
  sizes = 0;
  manifests: string[] = [];
  constructor(d: string) {
    this.fs = new FsPdfSource(d, 'test');
  }
  manifest(fy: string): Promise<ManifestRow[]> {
    this.manifests.push(fy);
    return this.fs.manifest(fy);
  }
  size(key: string): Promise<number | null> {
    this.sizes++;
    return this.fs.size(key);
  }
  get(key: string): Promise<Buffer | null> {
    this.gets++;
    return this.fs.get(key);
  }
}

async function pdfRows(firmId?: string) {
  return (
    await sync.query<{ document_id: string; bytes: Buffer; sha256: string; source_key: string }>(
      `SELECT document_id, bytes, sha256, source_key FROM dealer.document_pdf
        WHERE $1::uuid IS NULL OR firm_id = $1`,
      [firmId ?? null],
    )
  ).rows;
}

async function pdfVersions() {
  return (
    await sync.query<{ document_id: string; sha256: string; source_uploaded_at: string | null }>(
      'SELECT document_id, sha256, source_uploaded_at FROM dealer.document_pdf ORDER BY document_id',
    )
  ).rows;
}

async function events() {
  return (
    await admin.query<{ firm_id: string | null; action: string; detail: unknown }>(
      'SELECT firm_id, action, detail FROM audit.event ORDER BY id',
    )
  ).rows;
}

async function alerts() {
  return (
    await admin.query<{ severity: number; code: string; detail: unknown }>(
      'SELECT severity, code, detail FROM audit.alert ORDER BY id',
    )
  ).rows;
}

const deps = (source: PdfSource) => ({ pool: sync, source, log, now: NOW });

describe('financialYear', () => {
  it('April to March', () => {
    expect(financialYear('2026-04-01')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2026-03-31')).toBe('2025-26');
    expect(financialYear('2099-12-01')).toBe('2099-00');
  });
});

describe('pdf check', () => {
  it('text of all pages, whitespace collapsed', async () => {
    const t = await pdfText(await makePdf([['A   b'], ['c']]));
    expect(t).toBe('A b c');
  });

  it('number as a whole token next to its label, GSTIN case-insensitive', async () => {
    const pdf = await invoicePdf('5001', GSTIN.toLowerCase());
    expect(await pdfMatches(pdf, { number: '5001', gstin: GSTIN })).toBe(true);
    expect(await pdfMatches(pdf, { number: '500', gstin: GSTIN })).toBe(false);
    expect(await pdfMatches(pdf, { number: '15001', gstin: GSTIN })).toBe(false);
    expect(await pdfMatches(pdf, { number: '5001', gstin: OTHER_GSTIN })).toBe(false);
    expect(await pdfMatches(pdf, { number: '5001', gstin: '' })).toBe(false);
    expect(await pdfMatches(pdf, { number: '', gstin: GSTIN })).toBe(false);
  });

  it('an extraction error is not a match', async () => {
    const broken = Buffer.from('%PDF-1.7\nthis is not really a pdf\n%%EOF');
    expect(await pdfMatches(broken, { number: '5001', gstin: GSTIN })).toBe(false);
  });
});

describe('FsPdfSource', () => {
  it('reads the manifest of a financial year; none yet is empty', async () => {
    manifest('2026-27', [
      { docEntry: 11, docNum: 5001, date: '2026-05-10', card: 'C-X' },
      {
        type: 'CN',
        docEntry: 12,
        docNum: 6001,
        date: '2026-05-11',
        card: 'C-X',
        status: 'waiting_irn',
        key: null,
      },
    ]);
    const s = new FsPdfSource(dir, 'test');
    expect(await s.manifest('2026-27')).toEqual([
      {
        type: 'INV',
        docEntry: 11,
        docNum: 5001,
        docDate: '2026-05-10',
        cardCode: 'C-X',
        status: 'uploaded',
        s3Key: 'pdf/2026-27/INV-11.pdf',
        uploadedAt: '2026-11-19 02:00:00',
      },
      {
        type: 'CN',
        docEntry: 12,
        docNum: 6001,
        docDate: '2026-05-11',
        cardCode: 'C-X',
        status: 'waiting_irn',
        s3Key: null,
        uploadedAt: '',
      },
    ]);
    expect(await s.manifest('2025-26')).toEqual([]);
    await expect(s.manifest('../x')).rejects.toThrow();
  });

  it('refuses to exist outside development or test', () => {
    for (const env of ['production', 'staging', undefined, ''])
      expect(() => new FsPdfSource(dir, env), String(env)).toThrow(/development or test/);
    expect(() => new FsPdfSource(dir, 'development')).not.toThrow();
  });

  it('a key never leaves the directory', async () => {
    put('pdf/a.pdf', Buffer.from('%PDF-1'));
    const s = new FsPdfSource(join(dir, 'pdf'), 'test');
    expect(await s.get('a.pdf')).toEqual(Buffer.from('%PDF-1'));
    expect(await s.get('missing.pdf')).toBeNull();
    for (const bad of ['../pdf/a.pdf', '/etc/passwd', 'x/../../a.pdf', ''])
      await expect(s.get(bad), bad).rejects.toThrow();
  });
});

describe('publishFirmPdfs', () => {
  it('publishes a matching PDF', async () => {
    const f = await firm();
    const inv = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    // 31 March 2026 is before DATA_START (owner, 20-11-2026): never published, never read.
    const cn = await doc(f.id, { sapType: 14, docEntry: 12, number: '6001', date: '2026-03-31' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    manifest('2025-26', [
      // the same doc_entry as an invoice of that year: types never mix
      { type: 'INV', docEntry: 12, docNum: 4999, date: '2026-03-30', card: f.card },
      { type: 'CN', docEntry: 12, docNum: 6001, date: '2026-03-31', card: f.card },
    ]);
    const invPdf = await invoicePdf('5001', GSTIN.toLowerCase());
    const cnPdf = await invoicePdf('6001', GSTIN);
    put('pdf/2026-27/INV-11.pdf', invPdf);
    put('pdf/2025-26/CN-12.pdf', cnPdf);
    put('pdf/2025-26/INV-12.pdf', await invoicePdf('4999', GSTIN));

    const src = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(src), f.id)).toEqual({ published: 1, skipped: 0 });
    expect(src.manifests).toEqual(['2026-27']);
    const rows = await pdfRows(f.id);
    const byDoc = new Map(rows.map((r) => [r.document_id, r]));
    expect(byDoc.get(inv)).toMatchObject({
      bytes: invPdf,
      sha256: createHash('sha256').update(invPdf).digest('hex'),
      source_key: 'pdf/2026-27/INV-11.pdf',
    });
    expect(byDoc.get(cn)).toBeUndefined();
    expect(cnPdf.length).toBeGreaterThan(0);
    expect(await alerts()).toEqual([]);

    // The partner sees its own PDFs through RLS, and another firm sees none.
    const other = await firm();
    const seen = async (firmId: string) => {
      const c = await api.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmId]);
        const n = (await c.query('SELECT 1 FROM dealer.document_pdf')).rowCount;
        await c.query('COMMIT');
        return n;
      } finally {
        c.release();
      }
    };
    expect(await seen(f.id)).toBe(1);
    expect(await seen(other.id)).toBe(0);
  });

  it('wrong GSTIN in file is not published', async () => {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001', OTHER_GSTIN));
    const s = new FsPdfSource(dir, 'test');
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(await pdfRows()).toEqual([]);
    const expected = [{ severity: 2, code: 'pdf_mismatch', detail: { document_id: id } }];
    expect(await alerts()).toEqual(expected);
    // At most once per document per day.
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(await alerts()).toEqual(expected);
    // The wrong number is refused too.
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5002', GSTIN));
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(await pdfRows()).toEqual([]);
  });

  it('manifest doc_num that differs from the document number: mismatch, file never read', async () => {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5009, date: '2026-05-10', card: f.card }]);
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001 Invoice No. 5009', GSTIN));
    const src = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(src), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(src.gets).toBe(0);
    expect(await pdfRows()).toEqual([]);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: id } },
    ]);
  });

  it('manifest card_code of another firm is ignored', async () => {
    const f = await firm();
    const g = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: g.card }]);
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001', GSTIN));
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(s.gets).toBe(0);
    expect(await pdfRows()).toEqual([]);
  });

  it('status waiting_irn is not published', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    await doc(f.id, { docEntry: 13, number: '5003', date: '2026-05-12' });
    manifest('2026-27', [
      {
        docEntry: 11,
        docNum: 5001,
        date: '2026-05-10',
        card: f.card,
        status: 'waiting_irn',
        key: 'pdf/2026-27/INV-11.pdf',
      },
      // uploaded without a key
      { docEntry: 13, docNum: 5003, date: '2026-05-12', card: f.card, key: null },
    ]);
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001', GSTIN));
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 2 });
    expect(s.gets).toBe(0);
    expect(await pdfRows()).toEqual([]);
    expect(await alerts()).toEqual([]);
  });

  it('firm without GSTIN never gets a PDF', async () => {
    for (const gstin of [null, '', '  ']) {
      const f = await firm(gstin);
      await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
      manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
      // Even a file carrying an empty-looking GSTIN line.
      put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001', ''));
      const s = new CountingSource(dir);
      expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
      expect(s.gets).toBe(0);
    }
    expect(await pdfRows()).toEqual([]);
  });

  it('firm with a non-GSTIN value never gets a PDF (NA, URP, -, short)', async () => {
    for (const junk of ['NA', 'URP', '-', '24AAAAA0000A1Z']) {
      const f = await firm(junk);
      await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
      manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
      // The file carries the junk value too: it must still not count as a GSTIN match.
      put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001', junk));
      const s = new CountingSource(dir);
      expect(await publishFirmPdfs(deps(s), f.id), junk).toEqual({ published: 0, skipped: 1 });
      expect(s.gets, junk).toBe(0);
    }
    expect(await pdfRows()).toEqual([]);
  });

  it('not a PDF is refused', async () => {
    const f = await firm();
    const a = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    const b = await doc(f.id, { docEntry: 12, number: '5002', date: '2026-05-10' });
    await doc(f.id, { docEntry: 13, number: '5003', date: '2026-05-10' });
    manifest('2026-27', [
      { docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card },
      { docEntry: 12, docNum: 5002, date: '2026-05-10', card: f.card },
      { docEntry: 13, docNum: 5003, date: '2026-05-10', card: f.card },
    ]);
    // Text that would pass the content check, but is not a PDF.
    put('pdf/2026-27/INV-11.pdf', Buffer.from(`Invoice 5001 GSTIN ${GSTIN}`));
    // A PDF over 5 MB.
    const big = await invoicePdf('5002', GSTIN);
    put('pdf/2026-27/INV-12.pdf', Buffer.concat([big, Buffer.alloc(5 * 1024 * 1024)]));
    // INV-13.pdf missing from the store: skipped quietly, a later run tries again.
    expect(await publishFirmPdfs(deps(new FsPdfSource(dir, 'test')), f.id)).toEqual({
      published: 0,
      skipped: 3,
    });
    expect(await pdfRows()).toEqual([]);
    expect((await alerts()).map((x) => x.detail)).toEqual(
      expect.arrayContaining([{ document_id: a }, { document_id: b }]),
    );
    expect(await alerts()).toHaveLength(2);
  });

  it('an oversized object is never read', async () => {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    const big: PdfSource = {
      manifest: (fy) => new FsPdfSource(dir, 'test').manifest(fy),
      size: () => Promise.resolve(6 * 1024 * 1024),
      get: () => Promise.reject(new Error('get must not be called')),
    };
    expect(await publishFirmPdfs(deps(big), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(await pdfRows()).toEqual([]);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: id } },
    ]);
    expect(lines.join('\n')).not.toContain('pdf read failed');
  });

  it('an object that grows past the cap while being read is a mismatch (ObjectTooLarge)', async () => {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    const grows: PdfSource = {
      manifest: (fy) => new FsPdfSource(dir, 'test').manifest(fy),
      size: () => Promise.resolve(1000),
      get: () => Promise.reject(new ObjectTooLarge()),
    };
    expect(await publishFirmPdfs(deps(grows), f.id)).toEqual({ published: 0, skipped: 1 });
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: id } },
    ]);
  });

  it('pdf_source_failing waits for 30 minutes of failed reads, then at most once a day (Rulings 288, 297)', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    class AccessDenied extends Error {
      override name = 'AccessDenied';
    }
    const down: PdfSource = {
      manifest: () => Promise.reject(new AccessDenied('key 24AAAAA0000A1Z5 refused')),
      size: () => Promise.reject(new Error('not called')),
      get: () => Promise.reject(new Error('not called')),
    };
    const at = (iso: string) => ({ ...deps(down), now: () => new Date(iso) });
    // a short drop: failed reads for under 30 minutes raise nothing
    await expect(publishFirmPdfs(at('2026-11-20T06:00:00Z'), f.id)).rejects.toThrow();
    await expect(publishFirmPdfs(at('2026-11-20T06:15:00Z'), f.id)).rejects.toThrow();
    expect(await alerts()).toEqual([]);
    // still failing 30 minutes after the first failure: one alert, the error class only
    await expect(publishFirmPdfs(at('2026-11-20T06:30:00Z'), f.id)).rejects.toThrow();
    await expect(publishFirmPdfs(at('2026-11-20T06:45:00Z'), f.id)).rejects.toThrow();
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_source_failing', detail: { reason: 'AccessDenied' } },
    ]);
    // a day later, still failing: once more
    await expect(publishFirmPdfs(at('2026-11-21T07:00:00Z'), f.id)).rejects.toThrow();
    expect((await alerts()).map((a) => a.code)).toEqual([
      'pdf_source_failing',
      'pdf_source_failing',
    ]);
  });

  it('a good manifest read ends the run of failures (Ruling 297)', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    let up = false;
    const flaky: PdfSource = {
      manifest: () => (up ? Promise.resolve([]) : Promise.reject(new TypeError('fetch failed'))),
      size: () => Promise.reject(new Error('not called')),
      get: () => Promise.reject(new Error('not called')),
    };
    const at = (iso: string) => ({ ...deps(flaky), now: () => new Date(iso) });
    await expect(publishFirmPdfs(at('2026-11-20T06:00:00Z'), f.id)).rejects.toThrow();
    up = true;
    await publishFirmPdfs(at('2026-11-20T06:15:00Z'), f.id);
    up = false;
    // 31 minutes after the first failure, but the run began again at 06:20
    await expect(publishFirmPdfs(at('2026-11-20T06:20:00Z'), f.id)).rejects.toThrow();
    await expect(publishFirmPdfs(at('2026-11-20T06:31:00Z'), f.id)).rejects.toThrow();
    expect(await alerts()).toEqual([]);
    expect(SOURCE_ALERT_AFTER_MS).toBe(30 * 60_000);
  });

  it('publishes through S3PdfSource end to end (a path-style S3 stand-in over the same layout)', async () => {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [
      {
        docEntry: 11,
        docNum: 5001,
        date: '2026-05-10',
        card: f.card,
        key: 'invoices/2026-27/5001.pdf',
      },
    ]);
    put('invoices/2026-27/5001.pdf', await invoicePdf('5001', GSTIN));
    const fs = new FsPdfSource(dir, 'test');
    const server = createServer((req, res) => {
      const key = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(
        /^\/docs-test\//,
        '',
      );
      void fs.get(key).then(
        (b) => {
          if (b === null) {
            res.writeHead(404);
            return res.end();
          }
          res.writeHead(200, { 'content-length': b.length, etag: '"x"' });
          res.end(req.method === 'HEAD' ? undefined : b);
        },
        () => {
          res.writeHead(404);
          res.end();
        },
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const src = new S3PdfSource({
      bucket: 'docs-test',
      region: 'us-east-1',
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      pathStyle: true,
      accessKeyId: 'AKIDTEST',
      secretAccessKey: 'secret-for-tests-only',
      nodeEnv: 'test',
    });
    try {
      expect(await publishFirmPdfs(deps(src), f.id)).toEqual({ published: 1, skipped: 0 });
      expect((await pdfRows()).map((r) => [r.document_id, r.source_key])).toEqual([
        [id, 'invoices/2026-27/5001.pdf'],
      ]);
    } finally {
      src.destroy();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it('missing from the store is skipped quietly without a read', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 1 });
    expect([s.sizes, s.gets]).toEqual([1, 0]);
    expect(await alerts()).toEqual([]);
  });

  it('a bad key in the manifest does not stop the other documents', async () => {
    const f = await firm();
    const bad = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    const good = await doc(f.id, { docEntry: 12, number: '5002', date: '2026-05-11' });
    manifest('2026-27', [
      { docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card, key: '../outside.pdf' },
      { docEntry: 12, docNum: 5002, date: '2026-05-11', card: f.card },
    ]);
    put('pdf/2026-27/INV-12.pdf', await invoicePdf('5002', GSTIN));
    expect(await publishFirmPdfs(deps(new FsPdfSource(dir, 'test')), f.id)).toEqual({
      published: 1,
      skipped: 1,
    });
    expect((await pdfRows()).map((r) => r.document_id)).toEqual([good]);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: bad } },
    ]);
  });

  it('a read error skips only that document', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    const good = await doc(f.id, { docEntry: 12, number: '5002', date: '2026-05-11' });
    manifest('2026-27', [
      { docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card },
      { docEntry: 12, docNum: 5002, date: '2026-05-11', card: f.card },
    ]);
    put('pdf/2026-27/INV-12.pdf', await invoicePdf('5002', GSTIN));
    const fs = new FsPdfSource(dir, 'test');
    const flaky: PdfSource = {
      manifest: (fy) => fs.manifest(fy),
      size: (key) => fs.size(key),
      get: (key) => (key.endsWith('INV-11.pdf') ? Promise.reject(new Error('EIO')) : fs.get(key)),
    };
    expect(await publishFirmPdfs(deps(flaky), f.id)).toEqual({ published: 1, skipped: 1 });
    expect((await pdfRows()).map((r) => r.document_id)).toEqual([good]);
    // Transient: no alert, retried next run.
    expect(await alerts()).toEqual([]);
    expect(lines.join('\n')).not.toContain('EIO');
  });

  it('a published copy is not read again while the manifest names the same upload', async () => {
    const f = await firm();
    await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    manifest('2026-27', [{ docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card }]);
    const first = await invoicePdf('5001', GSTIN);
    put('pdf/2026-27/INV-11.pdf', first);
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 1, skipped: 0 });
    expect(s.gets).toBe(1);
    expect((await pdfVersions())[0]).toMatchObject({ source_uploaded_at: '2026-11-19 02:00:00' });
    // A different file under the same key, but the manifest still names the first upload.
    put('pdf/2026-27/INV-11.pdf', await invoicePdf('5001 v2', GSTIN));
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 0 });
    expect(s.gets).toBe(1);
    expect(s.sizes).toBe(1);
    expect((await pdfRows())[0]?.bytes).toEqual(first);
    expect(await events()).toEqual([]);
  });
});

describe('a newer upload of a published document (Ruling 293)', () => {
  const LATER = '2026-11-20 09:00:00';
  /** One invoice published from its first upload (as rendered before its IRN). */
  async function publishedOnce() {
    const f = await firm();
    const id = await doc(f.id, { docEntry: 11, number: '5001', date: '2026-05-10' });
    const row = { docEntry: 11, docNum: 5001, date: '2026-05-10', card: f.card };
    manifest('2026-27', [row]);
    const first = await invoicePdf('5001', GSTIN);
    put('pdf/2026-27/INV-11.pdf', first);
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 1, skipped: 0 });
    return { f, id, row, first, s };
  }
  /** The same invoice rendered again (the IRN line added). */
  const withIrn = (number = '5001', gstin = GSTIN): Promise<Buffer> =>
    makePdf([
      ['TAX INVOICE', `Invoice No. ${number}   Date 10-05-2026`],
      [`Buyer GSTIN: ${gstin}`, 'IRN 9f2c synthetic'],
    ]);

  it('replaces the copy once the new file passes the same checks, and records it', async () => {
    const { f, id, row, first, s } = await publishedOnce();
    const second = await withIrn();
    put('pdf/2026-27/INV-11.pdf', second);
    manifest('2026-27', [{ ...row, uploadedAt: LATER }]);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 0 });
    const sum = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    expect(await pdfVersions()).toEqual([
      { document_id: id, sha256: sum(second), source_uploaded_at: LATER },
    ]);
    expect((await pdfRows())[0]?.bytes).toEqual(second);
    expect(await events()).toEqual([
      {
        firm_id: f.id,
        action: 'document.pdf_replaced',
        detail: { document_id: id, old_sha256: sum(first), new_sha256: sum(second) },
      },
    ]);
    expect(await alerts()).toEqual([]);
    // Settled: the next run reads nothing more.
    const gets = s.gets;
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(gets);
    expect(await events()).toHaveLength(1);
    expect(lines.join('\n')).not.toContain(GSTIN);
  });

  it.each([
    ['another number', () => withIrn('5002')],
    ["another firm's GSTIN", () => withIrn('5001', OTHER_GSTIN)],
    ['not a PDF', () => Promise.resolve(Buffer.from('<html>not a pdf</html>'))],
    ['too large', () => Promise.resolve(Buffer.alloc(5 * 1024 * 1024 + 1, 0x20))],
  ])('a newer file that fails the checks (%s) never replaces the copy', async (_what, make) => {
    const { f, id, row, first, s } = await publishedOnce();
    put('pdf/2026-27/INV-11.pdf', await make());
    manifest('2026-27', [{ ...row, uploadedAt: LATER }]);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: 0, skipped: 0 });
    expect((await pdfRows())[0]?.bytes).toEqual(first);
    expect((await pdfVersions())[0]?.source_uploaded_at).toBe('2026-11-19 02:00:00');
    expect(await events()).toEqual([]);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: id } },
    ]);
  });

  it('the manifest rules hold for a newer upload too (card code, status, number)', async () => {
    const { f, id, row, first, s } = await publishedOnce();
    put('pdf/2026-27/INV-11.pdf', await withIrn());
    const gets = s.gets;
    // Another firm's card code, or a re-upload that failed: nothing is read, the copy stays.
    manifest('2026-27', [{ ...row, card: 'C-OTHER', uploadedAt: LATER }]);
    await publishFirmPdfs(deps(s), f.id);
    manifest('2026-27', [{ ...row, status: 'failed', uploadedAt: LATER }]);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(gets);
    expect(await alerts()).toEqual([]);
    // A manifest number that is not the document's: a mismatch, the file is never read.
    manifest('2026-27', [{ ...row, docNum: 5002, uploadedAt: LATER }]);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(gets);
    expect(await alerts()).toEqual([
      { severity: 2, code: 'pdf_mismatch', detail: { document_id: id } },
    ]);
    expect((await pdfRows())[0]?.bytes).toEqual(first);
    expect(await events()).toEqual([]);
  });

  it('a newer upload that cannot be read is retried; the copy stays meanwhile', async () => {
    const { f, row, first, s } = await publishedOnce();
    manifest('2026-27', [{ ...row, uploadedAt: LATER }]);
    rmSync(join(dir, 'pdf/2026-27/INV-11.pdf'));
    await publishFirmPdfs(deps(s), f.id);
    expect((await pdfRows())[0]?.bytes).toEqual(first);
    expect(await alerts()).toEqual([]);
    const second = await withIrn();
    put('pdf/2026-27/INV-11.pdf', second);
    await publishFirmPdfs(deps(s), f.id);
    expect((await pdfRows())[0]?.bytes).toEqual(second);
    expect(await events()).toHaveLength(1);
  });

  it('the same file uploaded again, or a copy from before migration 031, is only noted', async () => {
    const { f, row, first, s } = await publishedOnce();
    await admin.query('UPDATE dealer.document_pdf SET source_uploaded_at = NULL');
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(2);
    expect((await pdfVersions())[0]?.source_uploaded_at).toBe('2026-11-19 02:00:00');
    manifest('2026-27', [{ ...row, uploadedAt: LATER }]);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(3);
    expect((await pdfVersions())[0]?.source_uploaded_at).toBe(LATER);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(3);
    expect((await pdfRows())[0]?.bytes).toEqual(first);
    expect(await events()).toEqual([]);
  });

  it(`reads at most ${MAX_RECHECKS_PER_RUN} newer uploads per firm and run`, async () => {
    const f = await firm();
    const n = MAX_RECHECKS_PER_RUN + 2;
    const rows: Row[] = [];
    for (let i = 1; i <= n; i++) {
      await doc(f.id, { docEntry: i, number: String(7000 + i), date: '2026-05-10' });
      rows.push({ docEntry: i, docNum: 7000 + i, date: '2026-05-10', card: f.card });
      put(`pdf/2026-27/INV-${i}.pdf`, await invoicePdf(String(7000 + i), GSTIN));
    }
    manifest('2026-27', rows);
    const s = new CountingSource(dir);
    expect(await publishFirmPdfs(deps(s), f.id)).toEqual({ published: n, skipped: 0 });
    manifest(
      '2026-27',
      rows.map((r) => ({ ...r, uploadedAt: LATER })),
    );
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(n + MAX_RECHECKS_PER_RUN);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(n + n);
    await publishFirmPdfs(deps(s), f.id);
    expect(s.gets).toBe(n + n);
  });
});

describe('AccountSync with a PDF source', () => {
  class OneCard implements AccountSource {
    constructor(private readonly r: SapAccountRows) {}
    rows(): Promise<SapAccountRows> {
      return Promise.resolve(structuredClone(this.r));
    }
  }

  async function syncedFirm(): Promise<{ id: string; source: AccountSource }> {
    const id = randomUUID();
    const card = `C-T-${randomUUID().slice(0, 6)}`;
    await sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Test Firm', 'g1', true)`,
      [id, card],
    );
    const r = sapRows();
    r.party = r.party.map((p) => ({ ...p, CardCode: card }));
    return { id, source: new OneCard(r) };
  }

  const MAY_5 = () => new Date('2026-05-05T06:00:00Z');

  it('publishes after a successful firm run', async () => {
    const f = await syncedFirm();
    const pdfs = new CountingSource(dir);
    const s = new AccountSync({ pool: sync, source: f.source, log, now: MAY_5, pdfSource: pdfs });
    expect(await s.runFirm(f.id)).toBe('ok');
    expect(pdfs.manifests).toEqual(['2026-27']);
  });

  it("a publish failure does not fail the firm's sync", async () => {
    const f = await syncedFirm();
    const failing: PdfSource = {
      manifest: () => Promise.reject(new Error('store down')),
      size: () => Promise.reject(new Error('store down')),
      get: () => Promise.reject(new Error('store down')),
    };
    const s = new AccountSync({
      pool: sync,
      source: f.source,
      log,
      now: MAY_5,
      pdfSource: failing,
    });
    expect(await s.runFirm(f.id)).toBe('ok');
    expect(lines.some((l) => l.includes('pdf publish failed'))).toBe(true);
    expect(lines.join('\n')).not.toContain('store down');
  });
});
