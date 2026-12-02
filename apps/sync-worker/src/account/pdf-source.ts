/**
 * Where invoice and credit note PDFs come from: Inkwell, GroNext's Windows renderer, uploads the
 * exact SAP PDFs to S3 plus one manifest per financial year (`manifest/<FY>/documents.csv`,
 * FY like '2026-27'; columns type, doc_entry, doc_num, doc_date, card_code, status, irn,
 * no_irn_reason, s3_key, uploaded_at, sap_update; status uploaded / pending / waiting_irn /
 * failed / cancelled). The manifest is a hint only: every PDF is checked before it is published,
 * and again before a newer upload replaces a published copy (Ruling 293).
 *
 * FsPdfSource reads the same layout from a directory (development and test); S3PdfSource
 * (s3-pdf-source.ts) reads Inkwell's bucket in production (Ruling 282). The contract is
 * docs/pdf-store-contract.md.
 */
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface ManifestRow {
  type: 'INV' | 'CN';
  docEntry: number;
  docNum: number;
  docDate: string;
  cardCode: string;
  status: string;
  s3Key: string | null;
  /** When Inkwell last uploaded the object ('yyyy-MM-dd HH:mm:ss' IST; '' until uploaded). */
  uploadedAt: string;
}

/** A manifest larger than this is refused unread (Ruling 96). */
export const MAX_MANIFEST_BYTES = 10 * 1024 * 1024;

/** A PDF larger than this is never read in full nor published (Ruling 96). */
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

/**
 * Every implementation must bound what it reads (Ruling 96): `manifest` refuses an object over
 * MAX_MANIFEST_BYTES before reading it, and the publisher calls `size` before `get` so an
 * oversized PDF is never read. A network source (S3PdfSource) must also not trust `size` alone:
 * `get` checks the response's Content-Length against MAX_PDF_BYTES and streams with a byte cap,
 * aborting past it with ObjectTooLarge, since the object can change between the two calls.
 */
export interface PdfSource {
  /** The rows of one financial year's manifest; none written yet is an empty list. */
  manifest(fy: string): Promise<ManifestRow[]>;
  /** The object's size in bytes, or null when it is not there; InvalidObjectKey for a bad key. */
  size(key: string): Promise<number | null>;
  /** The object's bytes, or null when it is not there; InvalidObjectKey for a bad key. */
  get(key: string): Promise<Buffer | null>;
}

const FY = /^\d{4}-\d{2}$/;

/** The Indian financial year (April to March) of an ISO date: '2026-05-10' -> '2026-27'. */
export function financialYear(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!m) throw new Error('not an ISO date');
  const start = Number(m[2]) >= 4 ? Number(m[1]) : Number(m[1]) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** RFC 4180 records (quoted fields, doubled quotes, CRLF or LF). */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    out.push(row);
  }
  return out.filter((r) => r.some((f) => f.trim() !== ''));
}

/** documents.csv text -> rows; rows of other types or without a whole doc_entry are dropped. */
export function parseManifest(text: string): ManifestRow[] {
  const [header, ...records] = parseCsv(text.replace(/^\uFEFF/, ''));
  if (header === undefined) return [];
  const col = new Map(header.map((h, i) => [h.trim(), i]));
  const get = (r: string[], name: string): string => (r[col.get(name) ?? -1] ?? '').trim();
  const rows: ManifestRow[] = [];
  for (const r of records) {
    const type = get(r, 'type');
    const docEntry = get(r, 'doc_entry');
    if ((type !== 'INV' && type !== 'CN') || !/^\d{1,9}$/.test(docEntry)) continue;
    const key = get(r, 's3_key');
    rows.push({
      type,
      docEntry: Number(docEntry),
      docNum: Number(get(r, 'doc_num')),
      docDate: get(r, 'doc_date'),
      cardCode: get(r, 'card_code'),
      status: get(r, 'status'),
      s3Key: key === '' ? null : key,
      uploadedAt: get(r, 'uploaded_at').slice(0, 40),
    });
  }
  return rows;
}

/** A manifest key that can never be read (empty, absolute, or leaving the store). */
export class InvalidObjectKey extends Error {
  constructor() {
    super('invalid object key');
    this.name = 'InvalidObjectKey';
  }
}

/** The object grew past MAX_PDF_BYTES between `size` and `get`; the publisher counts a mismatch. */
export class ObjectTooLarge extends Error {
  constructor() {
    super('object too large');
    this.name = 'ObjectTooLarge';
  }
}

const missing = (err: unknown): boolean =>
  (err as { code?: string }).code === 'ENOENT' || (err as { code?: string }).code === 'ENOTDIR';

/**
 * Reads `<dir>/manifest/<FY>/documents.csv` and `<dir>/<s3_key>`. Development/test only: it
 * refuses to exist elsewhere, as FixtureAccountSource does (config checks too).
 */
export class FsPdfSource implements PdfSource {
  private readonly root: string;

  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(dir: string, nodeEnv: string | undefined) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FsPdfSource is allowed only in development or test');
    this.root = resolve(dir);
  }

  async manifest(fy: string): Promise<ManifestRow[]> {
    if (!FY.test(fy)) throw new Error('invalid financial year');
    const file = join(this.root, 'manifest', fy, 'documents.csv');
    try {
      if ((await stat(file)).size > MAX_MANIFEST_BYTES) throw new Error('manifest too large');
      return parseManifest(await readFile(file, 'utf8'));
    } catch (err) {
      if (missing(err)) return [];
      throw err;
    }
  }

  async size(key: string): Promise<number | null> {
    const file = this.file(key);
    try {
      return (await stat(file)).size;
    } catch (err) {
      if (missing(err)) return null;
      throw err;
    }
  }

  async get(key: string): Promise<Buffer | null> {
    const file = this.file(key);
    try {
      return await readFile(file);
    } catch (err) {
      if (missing(err)) return null;
      throw err;
    }
  }

  /** An object key never names anything outside the source directory. */
  private file(key: string): string {
    if (key === '' || isAbsolute(key) || key.split(/[\\/]/).includes('..'))
      throw new InvalidObjectKey();
    const file = resolve(this.root, key);
    const rel = relative(this.root, file);
    if (rel === '' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new InvalidObjectKey();
    return file;
  }
}
