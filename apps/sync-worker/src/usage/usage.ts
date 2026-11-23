/**
 * Usage events in the worker (Ruling 398): the retention purge and the owner's CSV export.
 * Both run as portal_sync, the reporting role (migration 043: SELECT and DELETE on
 * analytics.event; the API may only INSERT). Logs carry counts only, never an event.
 */
import { chmod, open } from 'node:fs/promises';
import type pg from 'pg';

/** Deletes the events older than `months` (USAGE_RETENTION_MONTHS, default 24), in slices. */
export async function purgeOldUsageEvents(
  pool: pg.Pool,
  months: number,
  now: Date = new Date(),
  slice = 10_000,
): Promise<number> {
  let total = 0;
  for (;;) {
    const r = await pool.query(
      `DELETE FROM analytics.event WHERE id IN (
         SELECT id FROM analytics.event
          WHERE occurred_at < $1::timestamptz - make_interval(months => $2::int)
          LIMIT $3)`,
      [now, months, slice],
    );
    total += r.rowCount ?? 0;
    if ((r.rowCount ?? 0) < slice) return total;
  }
}

/** Excel reads a UTF-8 CSV as UTF-8 only with this mark first. */
const BOM = String.fromCharCode(0xfeff);

export const USAGE_CSV_COLUMNS = [
  'occurred_at_ist',
  'firm_code',
  'firm_name',
  'person_id',
  'client',
  'kind',
  'subject_type',
  'subject_id',
  'subject_name',
  'search_words',
  'results',
  'units',
  'details',
] as const;

/**
 * One CSV cell. Quoted when needed; a cell Excel would read as a formula (=, +, -, @, tab, CR)
 * gets a leading apostrophe, since the search words are typed by partners.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface ExportRow {
  at: string;
  firm_code: string | null;
  firm_name: string | null;
  person_id: string;
  client: string;
  kind: string;
  subject_type: string | null;
  subject_id: string | null;
  subject_name: string | null;
  props: Record<string, unknown>;
}

/**
 * Writes the last `days` days of events to `path` as CSV (UTF-8 with a BOM so Excel reads
 * Gujarati and Hindi), readable by its owner only (mode 600, also when the file existed).
 * The firm's code and name and the product's name are joined in for Excel; nothing else.
 * Returns the number of rows.
 */
export async function exportUsageCsv(
  pool: pg.Pool,
  days: number,
  path: string,
  now: Date = new Date(),
): Promise<number> {
  const fh = await open(path, 'w', 0o600);
  let n = 0;
  try {
    await chmod(path, 0o600);
    await fh.write(`${BOM}${USAGE_CSV_COLUMNS.join(',')}\r\n`);
    let after: { at: string; id: string } | null = null;
    for (;;) {
      const r: pg.QueryResult<ExportRow & { at_key: string; id: string }> = await pool.query(
        `SELECT e.id, e.occurred_at::text AS at_key,
                to_char(e.occurred_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS at,
                f.card_code AS firm_code, f.name AS firm_name, e.person_id, e.client, e.kind,
                e.subject_type, e.subject_id,
                CASE e.subject_type WHEN 'product' THEN i.name WHEN 'offer' THEN o.title END
                  AS subject_name,
                e.props
           FROM analytics.event e
           LEFT JOIN core.firm f ON f.id = e.firm_id
           LEFT JOIN catalogue.item i
             ON e.subject_type = 'product' AND i.id::text = e.subject_id
           LEFT JOIN catalogue.offer o
             ON e.subject_type = 'offer' AND o.id::text = e.subject_id
          WHERE e.occurred_at >= $1::timestamptz - make_interval(days => $2::int)
            AND ($3::timestamptz IS NULL OR (e.occurred_at, e.id) > ($3::timestamptz, $4::uuid))
          ORDER BY e.occurred_at, e.id
          LIMIT 5000`,
        [now, days, after?.at ?? null, after?.id ?? null],
      );
      for (const row of r.rows) {
        const p = row.props;
        const rest = Object.fromEntries(
          Object.entries(p).filter(([k]) => !['q', 'results', 'units'].includes(k)),
        );
        const cells = [
          row.at,
          row.firm_code,
          row.firm_name,
          row.person_id,
          row.client,
          row.kind,
          row.subject_type,
          row.subject_id,
          row.subject_name,
          p['q'],
          p['results'],
          p['units'],
          Object.keys(rest).length === 0 ? '' : JSON.stringify(rest),
        ];
        await fh.write(`${cells.map(csvCell).join(',')}\r\n`);
        n += 1;
      }
      const last = r.rows.at(-1);
      if (last === undefined || r.rows.length < 5000) break;
      after = { at: last.at_key, id: last.id };
    }
  } finally {
    await fh.close();
  }
  return n;
}
