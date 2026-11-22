/**
 * Copies checked invoice and credit note PDFs from the Inkwell source into the portal
 * (dealer.document_pdf), for documents dated on or after DATA_START only. A document is published once; it is never re-read afterwards.
 *
 * Every condition must hold (Ruling 75, no bypass): the manifest row for (type, doc_entry) names
 * this firm's card code and the document's number, its status is 'uploaded' with a key, the
 * object's size is at most 5 MB (checked before it is read) and it starts with '%PDF-', the firm
 * has a GSTIN, and the file's own text carries the document number next to a document label and
 * that GSTIN, each as a whole token (Ruling 96). A file that fails the in-file checks (or is too
 * large) raises a severity-2 `pdf_mismatch` alert, at most once per document per day; anything
 * else (not in the manifest yet, not uploaded yet, missing from the store, a read error) is
 * skipped quietly and retried next run. A manifest key that can never be read counts as a
 * mismatch. A manifest that cannot be read raises a severity-2 `pdf_source_failing` alert, at
 * most once a day (Ruling 288), and the firm's run stops there (retried next run).
 *
 * Logs and alerts carry ids only: never a partner name, card code, GSTIN, number or amount.
 */
import { createHash } from 'node:crypto';
import { DATA_START } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { gstinOrNull } from './build.js';
import { pdfMatches } from './pdf-check.js';
import {
  financialYear,
  InvalidObjectKey,
  MAX_PDF_BYTES,
  ObjectTooLarge,
  type ManifestRow,
  type PdfSource,
} from './pdf-source.js';

export { MAX_PDF_BYTES };
const ALERT_REPEAT_HOURS = 24;
const MANIFEST_TYPE: Readonly<Record<number, ManifestRow['type']>> = { 13: 'INV', 14: 'CN' };

export interface PdfPublishDeps {
  pool: pg.Pool;
  source: PdfSource;
  log: Logger;
  now?: () => Date;
}

interface PendingDoc {
  id: string;
  sap_type: number;
  doc_entry: number;
  number: string;
  doc_date: string;
}

export async function publishFirmPdfs(
  deps: PdfPublishDeps,
  firmId: string,
): Promise<{ published: number; skipped: number }> {
  const { pool, source, log } = deps;
  const now = (deps.now ?? (() => new Date()))();

  const docs = (
    await pool.query<PendingDoc>(
      `SELECT d.id, d.sap_type, d.doc_entry, d.number, d.doc_date::text AS doc_date
         FROM dealer.document d
         LEFT JOIN dealer.document_pdf p ON p.document_id = d.id
        WHERE d.firm_id = $1 AND p.document_id IS NULL AND d.doc_date >= $2::date
        ORDER BY d.doc_date, d.sap_type, d.doc_entry`,
      [firmId, DATA_START],
    )
  ).rows;
  if (docs.length === 0) return { published: 0, skipped: 0 };

  const firm = (
    await pool.query<{ card_code: string; gstin: string | null }>(
      `SELECT f.card_code, a.gstin
         FROM core.firm f LEFT JOIN dealer.account a ON a.firm_id = f.id
        WHERE f.id = $1`,
      [firmId],
    )
  ).rows[0];
  // Only a GSTIN-shaped value counts (a junk 'NA' would match any file's text).
  const gstin = gstinOrNull(firm?.gstin) ?? '';
  if (firm === undefined || gstin === '') {
    log.info({ job: 'pdf_publish', firm_id: firmId, reason: 'no_gstin' }, 'pdf publish skipped');
    return { published: 0, skipped: docs.length };
  }

  // One read per financial year that has a pending document.
  const manifests = new Map<string, Map<string, ManifestRow>>();
  const rowFor = async (d: PendingDoc): Promise<ManifestRow | undefined> => {
    const fy = financialYear(d.doc_date);
    let rows = manifests.get(fy);
    if (rows === undefined) {
      let read: ManifestRow[];
      try {
        read = await source.manifest(fy);
      } catch (err) {
        // Ruling 288: a source that cannot be read (key, network, bucket, TLS) would leave every
        // document "PDF not available yet" with only a log line; operations hear of it daily.
        await alertSourceFailing(pool, now, err);
        throw err;
      }
      rows = new Map(read.map((r) => [`${r.type}:${r.docEntry}`, r]));
      manifests.set(fy, rows);
    }
    return rows.get(`${MANIFEST_TYPE[d.sap_type]}:${d.doc_entry}`);
  };

  let published = 0;
  for (const d of docs) {
    const row = await rowFor(d);
    if (
      row === undefined ||
      row.cardCode !== firm.card_code ||
      row.status !== 'uploaded' ||
      row.s3Key === null
    )
      continue;
    // The manifest's own number must be the document's: fail closed before any file is read.
    if (String(row.docNum) !== d.number) {
      await alertMismatch(pool, now, d.id);
      log.warn(
        { job: 'pdf_publish', firm_id: firmId, document_id: d.id, outcome: 'mismatch' },
        'manifest number differs from the document',
      );
      continue;
    }
    // One unreadable object never stops the firm's other documents. The size is checked
    // first: an oversized object is a mismatch and is never read (Ruling 96).
    let bytes: Buffer | null;
    try {
      const size = await source.size(row.s3Key);
      if (size === null) continue;
      bytes = size > MAX_PDF_BYTES ? Buffer.alloc(0) : await source.get(row.s3Key);
    } catch (err) {
      // A key that can never be read, or an object that grew past the cap while being read.
      if (err instanceof InvalidObjectKey || err instanceof ObjectTooLarge)
        bytes = Buffer.alloc(0); // fails the checks below
      else {
        log.warn(
          {
            job: 'pdf_publish',
            firm_id: firmId,
            document_id: d.id,
            reason: err instanceof Error ? err.constructor.name : 'unknown',
          },
          'pdf read failed, retried next run',
        );
        continue;
      }
    }
    if (bytes === null) continue;
    const ok =
      bytes.length > 0 &&
      bytes.length <= MAX_PDF_BYTES &&
      bytes.subarray(0, 5).toString('latin1') === '%PDF-' &&
      (await pdfMatches(bytes, { number: d.number, gstin }));
    if (!ok) {
      await alertMismatch(pool, now, d.id);
      log.warn(
        { job: 'pdf_publish', firm_id: firmId, document_id: d.id, outcome: 'mismatch' },
        'pdf failed the in-file check',
      );
      continue;
    }
    try {
      const r = await pool.query(
        `INSERT INTO dealer.document_pdf
           (document_id, firm_id, bytes, sha256, source_key, published_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (document_id) DO NOTHING`,
        [d.id, firmId, bytes, createHash('sha256').update(bytes).digest('hex'), row.s3Key, now],
      );
      published += r.rowCount ?? 0;
    } catch (err) {
      // The document was removed by a sync run meanwhile: nothing to attach the PDF to.
      if ((err as { code?: string }).code !== '23503') throw err;
    }
  }
  const skipped = docs.length - published;
  log.info({ job: 'pdf_publish', firm_id: firmId, published, skipped }, 'pdf publish done');
  return { published, skipped };
}

async function alertMismatch(pool: pg.Pool, now: Date, documentId: string): Promise<void> {
  await pool.query(
    `INSERT INTO audit.alert (at, severity, code, detail)
     SELECT $1, 2, 'pdf_mismatch', $2::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit.alert
         WHERE code = 'pdf_mismatch' AND detail->>'document_id' = $3
           AND at > $1::timestamptz - make_interval(hours => $4))`,
    [now, JSON.stringify({ document_id: documentId }), documentId, ALERT_REPEAT_HOURS],
  );
}

/** Ruling 288: at most one `pdf_source_failing` a day; the detail names the error class only. */
async function alertSourceFailing(pool: pg.Pool, now: Date, err: unknown): Promise<void> {
  const reason = err instanceof Error ? err.name || err.constructor.name : 'unknown';
  await pool.query(
    `INSERT INTO audit.alert (at, severity, code, detail)
     SELECT $1, 2, 'pdf_source_failing', $2::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM audit.alert
         WHERE code = 'pdf_source_failing'
           AND at > $1::timestamptz - make_interval(hours => $3))`,
    [
      now,
      JSON.stringify({ reason: reason.replace(/[^A-Za-z0-9_]/g, '').slice(0, 64) }),
      ALERT_REPEAT_HOURS,
    ],
  );
}
