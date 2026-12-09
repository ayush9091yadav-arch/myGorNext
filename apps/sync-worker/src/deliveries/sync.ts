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
 * - One advisory lock per firm (`pg_advisory_xact_lock`) is shared by the fast and the full pass:
 *   the fast pass holds it from before its feed call to its commit and skips a firm whose lock
 *   is taken; the full pass takes it for its write. A row changed after a pass began (its
 *   `synced_at` is later than the pass's start) is never cleared or overwritten by that pass, so
 *   neither pass can undo the other. Only rows whose state or date really changed are written,
 *   and `stored` counts those.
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

/** How often the fast pass runs (main.ts): a constant, not configurable. */
export const DELIVERY_FRESH_EVERY_MS = 3 * 60_000;

/**
 * The most stores the fast pass asks Sales Connect about in one pass, so its load is bounded.
 * Stores are taken oldest-asked first (never asked first), so every store is reached in turn.
 */
export const DELIVERY_FRESH_MAX_FIRMS = 200;

/** When each store was last asked by the fast pass (in memory; a restart starts the order over). */
const lastAsked = new Map<string, number>();
let askSeq = 0;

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

/** The fast pass failed for every store it asked (Ruling 549). */
export class DeliveryFeedFailing extends Error {
  constructor(
    readonly stores: number,
    readonly reason: string,
  ) {
    super(`delivery feed failed for every store asked (${stores})`);
  }
}

/** Lock key shared by both passes (class, per-firm object). */
const LOCK = `pg_advisory_xact_lock(hashtext('delivery_sync'), hashtext($1::text))`;
const TRY_LOCK = LOCK.replace('pg_advisory_xact_lock', 'pg_try_advisory_xact_lock');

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
  const clock = deps.now ?? (() => new Date());
  const startedAt = clock();
  const today = istToday(startedAt);
  const none = { asked: 0, stored: 0, cleared: 0, ignored: 0 };
  const firm = (
    await pool.query<{ card_code: string; demo: boolean }>(
      'SELECT card_code, demo FROM core.firm WHERE id = $1',
      [firmId],
    )
  ).rows[0];
  // Ruling 527: the demo store is never asked about (Sales Connect does not know its card).
  if (firm === undefined || firm.demo) return none;

  // The fast pass holds the firm's lock from before its feed call to its commit, and skips the
  // firm when the full pass has it. The full pass takes the lock only for its write.
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (fresh) {
      const got = (await c.query<{ ok: boolean }>(`SELECT ${TRY_LOCK} AS ok`, [firmId])).rows[0];
      if (got?.ok !== true) {
        await c.query('ROLLBACK');
        return none;
      }
    }
    const docs = (
      await c.query<{ id: string; doc_entry: number }>(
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
    let answered = 0;
    for (let i = 0; i < docs.length; i += DELIVERY_FEED_MAX_INVOICES) {
      const batch = docs.slice(i, i + DELIVERY_FEED_MAX_INVOICES).map((d) => d.doc_entry);
      const asked = new Set(batch);
      const answer = await source.states(firm.card_code, batch);
      answered += answer.length;
      for (const row of answer) {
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

    if (!fresh) await c.query(`SELECT ${LOCK}`, [firmId]);
    const writtenAt = clock();
    // Ruling 549 (worker review finding 3): an answer with no entry at all is "no news", never
    // "nothing is out or delivered": one empty answer (a Sales Connect glitch, a half-restored
    // database) must not take every "Delivered" off the store's screens. Only an answer that
    // lists something clears what it leaves out.
    const clear =
      fresh || answered === 0
        ? []
        : docs.map((d) => d.id).filter((id) => !store.has(id) && !keep.has(id));
    // A row written after this pass began is newer than this pass's answer: left alone.
    const cleared =
      (
        await c.query(
          `DELETE FROM dealer.delivery_state
            WHERE firm_id = $1 AND document_id = ANY($2::uuid[]) AND synced_at <= $3`,
          [firmId, clear, startedAt],
        )
      ).rowCount ?? 0;
    const rows = [...store];
    const stored =
      (
        await c.query(
          `INSERT INTO dealer.delivery_state AS t (document_id, firm_id, state, state_on, synced_at)
           SELECT d, $1, s, o, $5 FROM unnest($2::uuid[], $3::text[], $4::date[]) AS u (d, s, o)
           ON CONFLICT (document_id) DO UPDATE SET state = EXCLUDED.state,
             state_on = EXCLUDED.state_on, synced_at = EXCLUDED.synced_at
           WHERE t.synced_at <= $6
             AND (t.state, t.state_on) IS DISTINCT FROM (EXCLUDED.state, EXCLUDED.state_on)
             AND NOT ($7::boolean AND t.state = 'delivered' AND EXCLUDED.state <> 'delivered')`,
          [
            firmId,
            rows.map(([id]) => id),
            rows.map(([, r]) => r.state),
            rows.map(([, r]) => r.on),
            writtenAt,
            startedAt,
            fresh,
          ],
        )
      ).rowCount ?? 0;
    await c.query('COMMIT');
    if (fresh && stored === 0) return { asked: docs.length, stored: 0, cleared: 0, ignored };
    const result = { asked: docs.length, stored, cleared, ignored };
    log.info(
      { job: 'delivery_sync', firm_id: firmId, ...result },
      fresh ? 'delivery states refreshed (fast pass)' : 'delivery states synced',
    );
    return result;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/**
 * The fast pass over every firm that has a recent invoice not yet delivered (cheap query first,
 * so a firm with nothing to ask about costs no feed call). At most DELIVERY_FRESH_MAX_FIRMS
 * firms are asked per pass, oldest-asked first. Returns how many states really changed.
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
  const due = rows
    .map((r) => r.firm_id)
    .sort((a, b) => (lastAsked.get(a) ?? 0) - (lastAsked.get(b) ?? 0))
    .slice(0, DELIVERY_FRESH_MAX_FIRMS);
  const live = new Set(rows.map((r) => r.firm_id));
  for (const id of lastAsked.keys()) if (!live.has(id)) lastAsked.delete(id);
  let stored = 0;
  let failed = 0;
  let lastReason = 'unknown';
  for (const firm_id of due) {
    lastAsked.set(firm_id, (askSeq += 1));
    try {
      stored += (await syncFirmDeliveries(deps, firm_id, { fresh: true })).stored;
    } catch (err) {
      failed += 1;
      lastReason =
        err instanceof Error && 'reason' in err && typeof err.reason === 'string'
          ? err.reason
          : err instanceof Error
            ? err.constructor.name
            : 'unknown';
      deps.log.warn(
        { job: 'delivery_fresh', firm_id, reason: lastReason },
        'fast delivery pass failed for a store, stored states kept',
      );
    }
  }
  // Ruling 549 (worker review finding 3): the feed failed for every store asked (a rotated key,
  // SC-3 down): `delivery_feed_failing` once a day, and the pass fails, so the job watch counts it.
  if (due.length > 0 && failed === due.length) {
    const reason = /^[a-z][a-z_]{0,39}(_\d{3})?$/.test(lastReason) ? lastReason : 'error';
    await deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, 'delivery_feed_failing', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'delivery_feed_failing' AND at > $1::timestamptz - interval '24 hours')`,
      [now, JSON.stringify({ reason, count: failed })],
    );
    throw new DeliveryFeedFailing(failed, reason);
  }
  deps.log.info(
    {
      job: 'delivery_fresh',
      stores_asked: due.length,
      stores_waiting: rows.length - due.length,
      changed: stored,
    },
    'fast delivery pass done',
  );
  return stored;
}
