/**
 * Delivery states for one firm (Rulings 92-94, 177): the firm's live invoices of the last 90
 * days are asked in batches of 200, and the answers replace the firm's `dealer.delivery_state`
 * rows for those invoices in one transaction.
 *
 * - `out_for_delivery` and `delivered` are stored; `pending`, `cancelled` and an invoice the
 *   answer leaves out clear a state stored earlier.
 * - A row for an invoice that was not asked is ignored (another firm's, or a mistake).
 * - `delivered` without a date, or any status dated after IST today, is ignored and the state
 *   stored earlier is kept: the portal never shows a date that has not happened.
 * - Any failure (feed down, a bad answer) throws before anything is written, so stored states
 *   stay; the caller logs it and the firm's account sync is not failed.
 *
 * Logs carry the firm id and counts only: never a card code, an invoice number or a date.
 */
import { DELIVERY_FEED_MAX_INVOICES, istToday } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { DeliverySource } from './source.js';

/** Invoices older than this many days are not asked about any more. */
export const DELIVERY_LOOKBACK_DAYS = 90;

/** The fast pass asks only about invoices dated within this many days. */
export const DELIVERY_FRESH_LOOKBACK_DAYS = 30;

/** How often the fast pass runs (main.ts). */
export const DELIVERY_FRESH_EVERY_MS = 2 * 60_000;

export interface DeliverySyncDeps {
  pool: pg.Pool;
  source: DeliverySource;
  log: Logger;
  now?: () => Date;
}

export interface DeliverySyncResult {
  asked: number;
  stored: number;
  cleared: number;
  ignored: number;
}

export async function syncFirmDeliveries(
  deps: DeliverySyncDeps,
  firmId: string,
  /**
   * `fresh`: the fast pass. Only invoices of the last 30 days that are not yet delivered are
   * asked about, and nothing is ever cleared (the full pass owns clearing), so a state can only
   * move forward here.
   */
  opts: { fresh?: boolean } = {},
): Promise<DeliverySyncResult> {
  const fresh = opts.fresh === true;
  const { pool, source, log } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const today = istToday(now);
  const firm = (
    await pool.query<{ card_code: string; demo: boolean }>(
      'SELECT card_code, demo FROM core.firm WHERE id = $1',
      [firmId],
    )
  ).rows[0];
  // Ruling 527: the demo store is never asked about (Sales Connect does not know its card).
  if (firm === undefined || firm.demo) return { asked: 0, stored: 0, cleared: 0, ignored: 0 };
  const docs = (
    await pool.query<{ id: string; doc_entry: number }>(
      `SELECT id, doc_entry FROM dealer.document
        WHERE firm_id = $1 AND sap_type = 13 AND NOT cancelled
          AND doc_date >= $2::date - $3::int
          AND (NOT $4::boolean OR NOT EXISTS (
                SELECT 1 FROM dealer.delivery_state s
                 WHERE s.document_id = dealer.document.id AND s.state = 'delivered'))
        ORDER BY doc_entry`,
      [firmId, today, fresh ? DELIVERY_FRESH_LOOKBACK_DAYS : DELIVERY_LOOKBACK_DAYS, fresh],
    )
  ).rows;
  const idOf = new Map(docs.map((d) => [d.doc_entry, d.id]));

  // Read every batch first: nothing is written unless the whole feed answered.
  const store = new Map<string, { state: 'out_for_delivery' | 'delivered'; on: string | null }>();
  const keep = new Set<string>();
  let ignored = 0;
  for (let i = 0; i < docs.length; i += DELIVERY_FEED_MAX_INVOICES) {
    const batch = docs.slice(i, i + DELIVERY_FEED_MAX_INVOICES).map((d) => d.doc_entry);
    const asked = new Set(batch);
    for (const row of await source.states(firm.card_code, batch)) {
      const id = asked.has(row.invoiceDocEntry) ? idOf.get(row.invoiceDocEntry) : undefined;
      if (id === undefined || store.has(id) || keep.has(id)) {
        ignored += 1;
        continue;
      }
      if (row.status !== 'out_for_delivery' && row.status !== 'delivered') continue;
      if ((row.status === 'delivered' && row.statusOn === null) || (row.statusOn ?? '') > today) {
        keep.add(id);
        ignored += 1;
        continue;
      }
      store.set(id, { state: row.status, on: row.statusOn });
    }
  }

  const c = await pool.connect();
  let cleared = 0;
  try {
    await c.query('BEGIN');
    const clear = fresh
      ? []
      : docs.map((d) => d.id).filter((id) => !store.has(id) && !keep.has(id));
    cleared =
      (
        await c.query(
          'DELETE FROM dealer.delivery_state WHERE firm_id = $1 AND document_id = ANY($2::uuid[])',
          [firmId, clear],
        )
      ).rowCount ?? 0;
    const rows = [...store];
    await c.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       SELECT d, $1, s, o, $5 FROM unnest($2::uuid[], $3::text[], $4::date[]) AS t (d, s, o)
       ON CONFLICT (document_id) DO UPDATE SET state = EXCLUDED.state,
         state_on = EXCLUDED.state_on, synced_at = EXCLUDED.synced_at`,
      [
        firmId,
        rows.map(([id]) => id),
        rows.map(([, r]) => r.state),
        rows.map(([, r]) => r.on),
        now,
      ],
    );
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
  if (fresh && store.size === 0) return { asked: docs.length, stored: 0, cleared: 0, ignored };
  const result = { asked: docs.length, stored: store.size, cleared, ignored };
  log.info(
    { job: 'delivery_sync', firm_id: firmId, ...result },
    fresh ? 'delivery states refreshed (fast pass)' : 'delivery states synced',
  );
  return result;
}

/**
 * The fast pass over every firm that has a recent invoice not yet delivered (cheap query first,
 * so a firm with nothing to ask about costs no feed call). Returns how many states were stored.
 * One firm's failure is logged and the others still run.
 */
export async function syncFreshDeliveries(deps: DeliverySyncDeps): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const today = istToday(now);
  const { rows } = await deps.pool.query<{ firm_id: string }>(
    `SELECT DISTINCT d.firm_id FROM dealer.document d JOIN core.firm f ON f.id = d.firm_id
      WHERE d.sap_type = 13 AND NOT d.cancelled AND f.active AND NOT f.demo
        AND d.doc_date >= $1::date - $2::int
        AND NOT EXISTS (SELECT 1 FROM dealer.delivery_state s
                         WHERE s.document_id = d.id AND s.state = 'delivered')`,
    [today, DELIVERY_FRESH_LOOKBACK_DAYS],
  );
  let stored = 0;
  for (const { firm_id } of rows) {
    try {
      stored += (await syncFirmDeliveries(deps, firm_id, { fresh: true })).stored;
    } catch (err) {
      deps.log.warn(
        {
          job: 'delivery_fresh',
          firm_id,
          reason:
            err instanceof Error && 'reason' in err && typeof err.reason === 'string'
              ? err.reason
              : err instanceof Error
                ? err.constructor.name
                : 'unknown',
        },
        'fast delivery pass failed for a store, stored states kept',
      );
    }
  }
  return stored;
}
