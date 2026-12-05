/**
 * Copies checked invoice and credit note PDFs from the Inkwell source into the portal
 * (dealer.document_pdf), for documents dated on or after DATA_START only.
 *
 * A published copy is replaced only by a newer upload (Ruling 293): Inkwell renders a document
 * again under the same key when SAP changes (an IRN added after the grace period, an edit), and
 * the manifest's `uploaded_at` then differs from the one stored with the copy. The new file must
 * pass every check below; if it does not, the published copy stays and `pdf_mismatch` is raised.
 * Each replacement is an `audit.event` (`document.pdf_replaced`: ids and hashes only). At most
 * MAX_RECHECKS_PER_RUN newer uploads are read per firm and run; the rest follow next run.
 *
 * Every condition must hold (Ruling 75, no bypass): the manifest row for (type, doc_entry) names
 * this firm's card code and the document's number, its status is 'uploaded' with a key, the
 * object's size is at most 5 MB (checked before it is read) and it starts with '%PDF-', the firm
 * has a GSTIN, and the file's own text carries the document number next to a document label and
 * that GSTIN, each as a whole token (Ruling 96). A file that fails the in-file checks (or is too
 * large) raises a severity-2 `pdf_mismatch` alert, at most once per document per day; anything
 * else (not in the manifest yet, not uploaded yet, missing from the store, a read error) is
 * skipped quietly and retried next run. A manifest key that can never be read counts as a
 * mismatch. A manifest that cannot be read stops the firm's run there (retried next run); when
 * reads have failed with no good read for SOURCE_ALERT_AFTER_MS, a severity-2 `pdf_source_failing`
 * alert is raised, at most once a day (Rulings 288 and 297: a short network drop is not an alert).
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
/** Ruling 297: the source must keep failing this long, with no good read, before the alert. */
export const SOURCE_ALERT_AFTER_MS = 30 * 60_000;
/** When the current run of failed manifest reads began (this process); null after a good read. */
let sourceFailingSince: number | null = null;

/** Tests only: forget the current run of failed reads. */
export function resetSourceFailureStreak(): void {
  sourceFailingSince = null;
}
/** Ruling 293: newer uploads of already published documents read per firm and run. */
export const MAX_RECHECKS_PER_RUN = 25;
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

interface PublishedDoc extends PendingDoc {
  sha256: string;
  source_key: string;
  source_uploaded_at: string | null;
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
  // Ruling 293: the copies already published, to see whether Inkwell uploaded a newer one.
  const held = (
    await pool.query<PublishedDoc>(
      `SELECT d.id, d.sap_type, d.doc_entry, d.number, d.doc_date::text AS doc_date,
              p.sha256, p.source_key, p.source_uploaded_at
         FROM dealer.document d
         JOIN dealer.document_pdf p ON p.document_id = d.id AND p.firm_id = d.firm_id
        WHERE d.firm_id = $1 AND d.doc_date >= $2::date
        ORDER BY d.doc_date DESC, d.sap_type, d.doc_entry`,
      [firmId, DATA_START],
    )
  ).rows;
  if (docs.length === 0 && held.length === 0) return { published: 0, skipped: 0 };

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

  // One read per financial year that has a pending or a published document (the S3 source
  // reuses it for 60 s and then revalidates by ETag, so a run of many firms costs few GETs).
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
        // Ruling 297: only once it has failed for SOURCE_ALERT_AFTER_MS with no good read between.
        sourceFailingSince ??= now.getTime();
        if (now.getTime() - sourceFailingSince >= SOURCE_ALERT_AFTER_MS) {
          await alertSourceFailing(pool, now, err);
        }
        throw err;
      }
      sourceFailingSince = null;
      rows = new Map(read.map((r) => [`${r.type}:${r.docEntry}`, r]));
      manifests.set(fy, rows);
    }
    return rows.get(`${MANIFEST_TYPE[d.sap_type]}:${d.doc_entry}`);
  };

  /**
   * The manifest row's file, if it passes every check: the bytes; 'mismatch' when the manifest
   * number, the key, the size or the file itself fails (alerted, logged); 'retry' when it is not
   * there or could not be read (quiet, next run). The same for a first copy and a newer one.
   */
  const checked = async (
    d: PendingDoc,
    row: ManifestRow & { s3Key: string },
  ): Promise<Buffer | 'mismatch' | 'retry'> => {
    // The manifest's own number must be the document's: fail closed before any file is read.
    if (String(row.docNum) !== d.number) {
      await alertMismatch(pool, now, d.id);
      log.warn(
        { job: 'pdf_publish', firm_id: firmId, document_id: d.id, outcome: 'mismatch' },
        'manifest number differs from the document',
      );
      return 'mismatch';
    }
    // One unreadable object never stops the firm's other documents. The size is checked
    // first: an oversized object is a mismatch and is never read (Ruling 96).
    let bytes: Buffer | null;
    try {
      const size = await source.size(row.s3Key);
      if (size === null) return 'retry';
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
        return 'retry';
      }
    }
    if (bytes === null) return 'retry';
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
      return 'mismatch';
    }
    return bytes;
  };
  /** The manifest row, only if it is this firm's and names an uploaded file. */
  const uploadedRow = async (d: PendingDoc): Promise<(ManifestRow & { s3Key: string }) | null> => {
    const row = await rowFor(d);
    if (
      row === undefined ||
      row.cardCode !== firm.card_code ||
      row.status !== 'uploaded' ||
      row.s3Key === null
    )
      return null;
    return { ...row, s3Key: row.s3Key };
  };
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

  let published = 0;
  for (const d of docs) {
    const row = await uploadedRow(d);
    if (row === null) continue;
    const bytes = await checked(d, row);
    if (typeof bytes === 'string') continue;
    try {
      const r = await pool.query(
        `INSERT INTO dealer.document_pdf
           (document_id, firm_id, bytes, sha256, source_key, published_at, source_uploaded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (document_id) DO NOTHING`,
        [d.id, firmId, bytes, sha256(bytes), row.s3Key, now, row.uploadedAt],
      );
      published += r.rowCount ?? 0;
    } catch (err) {
      // The document was removed by a sync run meanwhile: nothing to attach the PDF to.
      if ((err as { code?: string }).code !== '23503') throw err;
    }
  }

  // Ruling 293: a newer upload replaces the published copy only after the same checks. A row
  // that is no longer 'uploaded' (a failed re-upload, a cancellation) leaves the copy as it is.
  let replaced = 0;
  let rechecks = 0;
  for (const d of held) {
    const row = await uploadedRow(d);
    if (row === null) continue;
    if (row.uploadedAt === d.source_uploaded_at && row.s3Key === d.source_key) continue;
    if (rechecks >= MAX_RECHECKS_PER_RUN) break;
    rechecks += 1;
    const bytes = await checked(d, row);
    if (typeof bytes === 'string') continue;
    const sum = sha256(bytes);
    if (sum === d.sha256) {
      // The same file (uploaded again unchanged, or a copy published before migration 031).
      await pool.query(
        `UPDATE dealer.document_pdf SET source_key = $3, source_uploaded_at = $4
          WHERE document_id = $1 AND firm_id = $2`,
        [d.id, firmId, row.s3Key, row.uploadedAt],
      );
      continue;
    }
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(
        `UPDATE dealer.document_pdf
            SET bytes = $3, sha256 = $4, source_key = $5, published_at = $6,
                source_uploaded_at = $7
          WHERE document_id = $1 AND firm_id = $2 AND sha256 = $8`,
        [d.id, firmId, bytes, sum, row.s3Key, now, row.uploadedAt, d.sha256],
      );
      if (r.rowCount === 1) {
        await c.query(
          'INSERT INTO audit.event (at, firm_id, action, detail) VALUES ($1, $2, $3, $4)',
          [
            now,
            firmId,
            'document.pdf_replaced',
            { document_id: d.id, old_sha256: d.sha256, new_sha256: sum },
          ],
        );
        replaced += 1;
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    log.info(
      { job: 'pdf_publish', firm_id: firmId, document_id: d.id, outcome: 'replaced' },
      'a newer upload replaced the published pdf',
    );
  }
  const skipped = docs.length - published;
  log.info(
    { job: 'pdf_publish', firm_id: firmId, published, skipped, replaced },
    'pdf publish done',
  );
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
