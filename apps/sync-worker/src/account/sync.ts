/**
 * Account sync: every activated partner firm, one at a time, full refresh from SAP.
 *
 * Gate (Ruling 78): the dataset is published only when opening + Σ(debit − credit) equals SAP's
 * all-time balance to the paisa; otherwise the previous data stays and a severity-2
 * `sync_mismatch` alert is raised. A refused card (not a customer, internal group 109/110,
 * missing) raises `sync_refused` and writes nothing. A firm whose run throws (SAP down, a query
 * error, an unexpected value) raises `sync_failed` (firm id + error class). A good dataset replaces the firm's rows in
 * ONE transaction, so a reader sees the old set or the new set, never a mix.
 *
 * Incremental (Ruling 95): with a source that has a change probe and ACCOUNT_SYNC_MODE
 * `incremental` (the default), each firm is first probed (one SAP SELECT). When the fingerprint
 * equals the stored one and the last full refresh was on the same IST day, nothing is refreshed:
 * the firm's as-of moves to now (its inputs were checked unchanged) and the outcome is
 * `unchanged`. Otherwise the full refresh runs with the gate, and on `ok` the fingerprint probed
 * BEFORE the refresh is stored with it (a change during the refresh is caught next tick). The
 * first run of each IST day is therefore a full refresh (the nightly refresh). The probe only
 * saves work: when it fails (Ruling 181) the firm gets the full refresh, the stored fingerprint
 * is left alone, and a severity-3 `probe_failed` alert is raised once the refresh has published.
 *
 * Outstanding-to-ledger check (Ruling 99): when open items less cheques in hand differ from the
 * ledger up to today, a severity-3 `os_ledger_gap` alert is raised; the data is published anyway.
 *
 * Purge (Ruling 97): a firm that is inactive or internal holds no partner data. firm:deactivate
 * purges in its own transaction; each run first purges any such firm that still has rows (a
 * deactivation made another way), audited as `firm.data_purged` (ids only).
 *
 * Logs and alerts carry the firm id only: never a partner name, card code or amount (the
 * mismatch alert's expected/got figures are the one exception, for the back office).
 */
import { bucketOpenItems, istToday, windowStart } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import type { DeliverySource } from '../deliveries/source.js';
import { syncFirmDeliveries } from '../deliveries/sync.js';
import { buildFirmDataset, type FirmDataset, RefusedFirm } from './build.js';
import { publishFirmPdfs } from './pdf-publish.js';
import type { PdfSource } from './pdf-source.js';
import type { AccountSource } from './sap-source.js';

export type { AccountSource } from './sap-source.js';

/** Internal SAP groups, never partner-facing (as provisioning). */
const INTERNAL_GROUPS = ['109', '110'];
/** The same alert for the same firm is raised at most once in this window. */
const ALERT_REPEAT_HOURS = 24;

type AlertCode =
  'sync_mismatch' | 'sync_refused' | 'sync_failed' | 'os_ledger_gap' | 'probe_failed';
const SEVERITY: Readonly<Record<AlertCode, 2 | 3>> = {
  sync_mismatch: 2,
  sync_refused: 2,
  sync_failed: 2,
  os_ledger_gap: 3,
  probe_failed: 3,
};

/** The firm's partner data, children first (FK order). The delivery state would cascade
 *  with its document; it is deleted explicitly so the count is honest. Bought items, served
 *  prices and the team card (plans 6 and 9) go too (Ruling 176), and the notifications, read
 *  marks, settings and messages (plan 10, Ruling 196); partner reports stay under their own
 *  retention (Ruling 157). */
const PURGE_ORDER = [
  // Notifications first (plan 10, Ruling 196): a notice cascades from its document, so deleting
  // it here keeps the count honest.
  'core.notify_message',
  'dealer.notification_read',
  'dealer.notification',
  'dealer.notify_pref',
  'core.notify_seen',
  'core.notify_firm_state',
  'dealer.delivery_state',
  'dealer.document_pdf',
  'dealer.document_line',
  'dealer.document',
  'dealer.ledger_line',
  'dealer.open_item',
  'dealer.credit_snapshot',
  'dealer.account',
  'dealer.bought_item',
  'dealer.price_view',
  'dealer.team_contact',
  // Plan 13 (Ruling 267): the cart and the ship-to addresses go with the account; the order
  // requests and their lines, steps, invoices and change requests are kept (as partner reports
  // are), and leave by the 3-year retention only.
  'dealer.cart_line',
  'dealer.cart',
  // Ruling 400: the Wish List and Saved for later go with the cart.
  'dealer.wish_item',
  'dealer.saved_line',
  // Ruling 401: the firm's letter read marks and its place in letter audiences (the letters
  // themselves are content, kept for their other firms).
  'dealer.letter_read',
  'dealer.letter_firm',
  // Ruling 411: a person's × on the announcement bar goes with the account too.
  'dealer.announcement_dismissal',
  // Schemes: the firm's progress, its ledger and the pop-ups its people saw go with the account
  // (the feed brings the progress back when the firm is active again).
  'dealer.scheme_line',
  'dealer.scheme_progress',
  'dealer.scheme_seen',
  // Ruling 406: the person's recent views and searches go with the cart.
  'dealer.recent_view',
  'dealer.search_history',
  'dealer.ship_to',
  'core.account_sync_state',
] as const;

/**
 * Deletes every row of one firm's account data and its sync state (Ruling 97); returns the
 * number of rows deleted. Run it inside the caller's transaction (portal_sync).
 */
/** `f` (core.firm) still holds a row in `table`. */
const holds = (table: string): string => `EXISTS (SELECT 1 FROM ${table} t WHERE t.firm_id = f.id)`;

export async function purgeFirmData(c: pg.PoolClient | pg.Pool, firmId: string): Promise<number> {
  let n = 0;
  for (const table of PURGE_ORDER)
    n += (await c.query(`DELETE FROM ${table} WHERE firm_id = $1`, [firmId])).rowCount ?? 0;
  return n;
}

/** The lock that keeps one firm's publish and its purge from interleaving. */
export const firmLockSql = `SELECT pg_advisory_xact_lock(hashtext('account_sync:' || $1))`;

export type FirmOutcome = 'ok' | 'unchanged' | 'mismatch' | 'refused';

/** ACCOUNT_SYNC_MODE: `full` turns the change probe off (Ruling 95 undo). */
export type AccountSyncMode = 'incremental' | 'full';

export interface AccountSyncDeps {
  pool: pg.Pool;
  source: AccountSource;
  log: Logger;
  now?: () => Date;
  /** Invoice/credit note PDFs (Inkwell). Unset: PDFs are not published. */
  pdfSource?: PdfSource;
  /** Default `incremental`. */
  mode?: AccountSyncMode;
  /** Delivery states (Ruling 94, DELIVERY_SOURCE). Unset: not synced. */
  deliverySource?: DeliverySource;
}

export class AccountSync {
  private readonly now: () => Date;

  constructor(private readonly deps: AccountSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Every active, non-internal firm in card-code order; one firm's failure never stops the rest.
   * Ruling 525: a demo firm (synthetic, nothing in SAP) keeps its seeded data: not in the run.
   */
  async runAll(): Promise<{ ok: string[]; failed: string[] }> {
    await this.purgeRetired();
    const { rows } = await this.deps.pool.query<{ id: string }>(
      `SELECT id FROM core.firm WHERE active AND NOT demo AND group_key <> ALL($1::text[])
        ORDER BY card_code`,
      [INTERNAL_GROUPS],
    );
    const ok: string[] = [];
    const failed: string[] = [];
    let unchanged = 0;
    for (const { id } of rows) {
      try {
        const outcome = await this.runFirm(id);
        if (outcome === 'ok' || outcome === 'unchanged') ok.push(id);
        else failed.push(id);
        if (outcome === 'unchanged') unchanged += 1;
      } catch (err) {
        failed.push(id);
        const reason = err instanceof Error ? err.constructor.name : 'unknown';
        this.deps.log.warn(
          { job: 'account_sync', firm_id: id, reason },
          'account sync failed for a firm',
        );
        // SAP down, a query error, an unexpected value: nobody is told otherwise, and after
        // 24 hours the partner only sees "being refreshed". Id and error class only.
        await this.alert(this.now(), 'sync_failed', { firm_id: id, reason }).catch((e: unknown) =>
          this.deps.log.error(
            {
              job: 'account_sync',
              firm_id: id,
              reason: e instanceof Error ? e.constructor.name : 'unknown',
            },
            'could not record sync_failed alert',
          ),
        );
      }
    }
    this.deps.log.info(
      { job: 'account_sync', ok: ok.length, unchanged, failed: failed.length },
      'account sync run done',
    );
    return { ok, failed };
  }

  async runFirm(firmId: string): Promise<FirmOutcome> {
    const now = this.now();
    const today = istToday(now);
    const start = windowStart();
    const { log, pool } = this.deps;

    const firm = (
      await pool.query<{ card_code: string; active: boolean; group_key: string }>(
        'SELECT card_code, active, group_key FROM core.firm WHERE id = $1',
        [firmId],
      )
    ).rows[0];
    if (firm === undefined || !firm.active || INTERNAL_GROUPS.includes(firm.group_key)) {
      const reason =
        firm === undefined ? 'missing' : !firm.active ? 'not_activated' : 'internal_group';
      return this.refuse(firmId, reason, now);
    }

    const { source } = this.deps;
    let fingerprint: string | undefined;
    let probeFailed: string | undefined;
    if ((this.deps.mode ?? 'incremental') === 'incremental' && source.probe !== undefined) {
      try {
        fingerprint = await source.probe(firm.card_code, start);
      } catch (err) {
        // Ruling 181: the probe is an optimisation, never a reason to leave a firm stale. The
        // full refresh below runs as in mode `full` (and fails the firm itself if SAP is down).
        probeFailed = err instanceof Error ? err.constructor.name : 'unknown';
        log.warn(
          { job: 'account_sync', firm_id: firmId, reason: probeFailed },
          'change probe failed, full refresh instead',
        );
      }
      if (
        fingerprint !== undefined &&
        (await this.markUnchanged(firmId, fingerprint, now, today))
      ) {
        log.info(
          { job: 'account_sync', firm_id: firmId, outcome: 'unchanged' },
          'account unchanged',
        );
        await this.afterPublish(firmId);
        return 'unchanged';
      }
    }

    const rows = await source.rows(firm.card_code, start, today);
    let ds: FirmDataset;
    try {
      ds = buildFirmDataset(rows, { cardCode: firm.card_code, windowStart: start, today });
    } catch (err) {
      if (err instanceof RefusedFirm) return this.refuse(firmId, err.reason, now);
      throw err;
    }

    if (!ds.check.ok) {
      await this.alert(now, 'sync_mismatch', {
        firm_id: firmId,
        expected: ds.check.expected,
        got: ds.check.got,
      });
      log.warn(
        { job: 'account_sync', firm_id: firmId, outcome: 'mismatch' },
        'account sync gate failed',
      );
      return 'mismatch';
    }

    // Deactivated while SAP was read: nothing is written back.
    if (!(await this.publish(firmId, ds, now, today, fingerprint)))
      return this.refuse(firmId, 'not_activated', now);
    log.info({ job: 'account_sync', firm_id: firmId, outcome: 'ok' }, 'account synced');
    // Only when the refresh itself worked: SAP being down is `sync_failed`, not this.
    if (probeFailed !== undefined)
      await this.alert(now, 'probe_failed', { firm_id: firmId, reason: probeFailed });
    if (!ds.osCheck.ok) {
      // Never blocks: a post-dated receipt can make a real gap. Outstanding then leaves out its
      // "= Ledger balance" line.
      await this.alert(now, 'os_ledger_gap', { firm_id: firmId });
      log.warn(
        { job: 'account_sync', firm_id: firmId, outcome: 'os_ledger_gap' },
        'outstanding does not tie to the ledger',
      );
    }
    await this.afterPublish(firmId);
    return 'ok';
  }

  /**
   * Ruling 95: true (and the as-of moved to `now`) when the stored fingerprint equals
   * `fingerprint`, the last full refresh was on IST `today` and the firm has published data.
   * One transaction under the firm lock; false changes nothing.
   */
  private async markUnchanged(
    firmId: string,
    fingerprint: string,
    now: Date,
    today: string,
  ): Promise<boolean> {
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(firmLockSql, [firmId]);
      const state = (
        await c.query<{ fingerprint: string; full_at: Date }>(
          `SELECT s.fingerprint, s.full_at
             FROM core.account_sync_state s
             JOIN dealer.account a ON a.firm_id = s.firm_id
             JOIN core.firm f ON f.id = s.firm_id
            WHERE s.firm_id = $1 AND f.active AND f.group_key <> ALL($2::text[])`,
          [firmId, INTERNAL_GROUPS],
        )
      ).rows[0];
      if (
        state === undefined ||
        state.fingerprint !== fingerprint ||
        istToday(state.full_at) !== today
      ) {
        await c.query('ROLLBACK');
        return false;
      }
      await c.query('UPDATE dealer.account SET synced_at = $2 WHERE firm_id = $1', [firmId, now]);
      await c.query('UPDATE dealer.credit_snapshot SET synced_at = $2 WHERE firm_id = $1', [
        firmId,
        now,
      ]);
      await c.query('UPDATE core.account_sync_state SET probed_at = $2 WHERE firm_id = $1', [
        firmId,
        now,
      ]);
      await c.query('COMMIT');
      return true;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  /**
   * PDFs, then delivery states, after the firm's data is in (also for an unchanged firm: they
   * have their own sources). A failure here never fails the firm's sync.
   */
  private async afterPublish(firmId: string): Promise<void> {
    const { pdfSource, deliverySource, pool, log } = this.deps;
    const reason = (err: unknown) => (err instanceof Error ? err.constructor.name : 'unknown');
    if (pdfSource !== undefined)
      try {
        await publishFirmPdfs({ pool, source: pdfSource, log, now: this.now }, firmId);
      } catch (err) {
        log.warn(
          { job: 'pdf_publish', firm_id: firmId, reason: reason(err) },
          'pdf publish failed for a firm',
        );
      }
    if (deliverySource !== undefined)
      try {
        await syncFirmDeliveries({ pool, source: deliverySource, log, now: this.now }, firmId);
      } catch (err) {
        log.warn(
          {
            job: 'delivery_sync',
            firm_id: firmId,
            reason:
              err instanceof Error && 'reason' in err && typeof err.reason === 'string'
                ? err.reason
                : reason(err),
          },
          'delivery sync failed for a firm, stored states kept',
        );
      }
  }

  private async refuse(firmId: string, reason: string, now: Date): Promise<'refused'> {
    await this.alert(now, 'sync_refused', { firm_id: firmId, reason });
    this.deps.log.warn(
      { job: 'account_sync', firm_id: firmId, outcome: 'refused', reason },
      'account sync refused a firm',
    );
    return 'refused';
  }

  /** An alert (severity by code), skipped when the same code was raised for this firm recently. */
  private async alert(
    now: Date,
    code: AlertCode,
    detail: { firm_id: string } & Record<string, string>,
  ): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, $6, $2, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2 AND detail->>'firm_id' = $4
             AND at > $1::timestamptz - make_interval(hours => $5))`,
      [now, code, JSON.stringify(detail), detail.firm_id, ALERT_REPEAT_HOURS, SEVERITY[code]],
    );
  }

  /**
   * Safety net (Rulings 97, 182): an inactive firm that still holds a row in ANY purged table
   * (a served price or a team card can be there with no account row), or an internal firm that
   * still has an account row, is purged, one transaction per firm, audited as
   * `firm.data_purged`. A failure is logged and retried next run; it never stops the sync.
   */
  private async purgeRetired(): Promise<void> {
    const { pool, log } = this.deps;
    const { rows } = await pool.query<{ id: string }>(
      `SELECT f.id FROM core.firm f
        WHERE (NOT f.active AND (${PURGE_ORDER.map(holds).join(' OR ')}))
           OR (f.group_key = ANY($1::text[]) AND ${holds('dealer.account')})
        ORDER BY f.card_code`,
      [INTERNAL_GROUPS],
    );
    for (const { id } of rows) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(firmLockSql, [id]);
        // Re-checked under the lock: a firm reactivated meanwhile keeps its data.
        const still = await c.query(
          `SELECT 1 FROM core.firm WHERE id = $1 AND (NOT active OR group_key = ANY($2::text[]))`,
          [id, INTERNAL_GROUPS],
        );
        if (still.rowCount === 1) {
          const purged = await purgeFirmData(c, id);
          await c.query('INSERT INTO audit.event (at, action, detail) VALUES ($1, $2, $3)', [
            this.now(),
            'firm.data_purged',
            { firmId: id },
          ]);
          log.info({ job: 'account_sync', firm_id: id, purged }, 'retired firm data purged');
        }
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        log.warn(
          {
            job: 'account_sync',
            firm_id: id,
            reason: err instanceof Error ? err.constructor.name : 'unknown',
          },
          'retired firm purge failed, retried next run',
        );
      } finally {
        c.release();
      }
    }
  }

  /**
   * One transaction: account, ledger, open items, documents and the credit snapshot. False
   * (nothing written) when the firm was deactivated or made internal meanwhile.
   */
  private async publish(
    firmId: string,
    ds: FirmDataset,
    now: Date,
    today: string,
    /** The probe's fingerprint (incremental mode), stored with the data. */
    fingerprint?: string,
  ): Promise<boolean> {
    const buckets = bucketOpenItems(ds.openItems, today);
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      // Two runs for one firm (a slow run overlapping the next tick) never interleave, and a
      // purge (firm:deactivate) never interleaves with a publish.
      await c.query(firmLockSql, [firmId]);
      const live = await c.query(
        `SELECT 1 FROM core.firm WHERE id = $1 AND active AND group_key <> ALL($2::text[])`,
        [firmId, INTERNAL_GROUPS],
      );
      if (live.rowCount !== 1) {
        await c.query('ROLLBACK');
        return false;
      }

      const a = ds.account;
      await c.query(
        `INSERT INTO dealer.account
           (firm_id, card_code, card_name, gstin, window_start, opening, sap_balance, synced_at,
            ledger_today, os_ties)
         SELECT $1, f.card_code, $2, $3, $4, $5, $6, $7, $8, $9 FROM core.firm f WHERE f.id = $1
         ON CONFLICT (firm_id) DO UPDATE SET
           card_code = EXCLUDED.card_code, card_name = EXCLUDED.card_name, gstin = EXCLUDED.gstin,
           window_start = EXCLUDED.window_start, opening = EXCLUDED.opening,
           sap_balance = EXCLUDED.sap_balance, synced_at = EXCLUDED.synced_at,
           ledger_today = EXCLUDED.ledger_today, os_ties = EXCLUDED.os_ties`,
        [
          firmId,
          a.cardName,
          a.gstin,
          a.windowStart,
          a.opening,
          a.sapBalance,
          now,
          a.ledgerToday,
          ds.osCheck.ok,
        ],
      );

      const L = ds.lines;
      await c.query('DELETE FROM dealer.ledger_line WHERE firm_id = $1', [firmId]);
      await c.query(
        `INSERT INTO dealer.ledger_line
           (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
         SELECT $1, * FROM unnest($2::int[], $3::date[], $4::text[], $5::text[], $6::text[],
                                  $7::numeric[], $8::numeric[], $9::numeric[], $10::boolean[])`,
        [
          firmId,
          L.map((l) => l.seq),
          L.map((l) => l.postedOn),
          L.map((l) => l.code),
          L.map((l) => l.number),
          L.map((l) => l.narration),
          L.map((l) => l.debit),
          L.map((l) => l.credit),
          L.map((l) => l.balance),
          L.map((l) => l.cancelled),
        ],
      );

      const O = ds.openItems;
      await c.query('DELETE FROM dealer.open_item WHERE firm_id = $1', [firmId]);
      await c.query(
        `INSERT INTO dealer.open_item
           (firm_id, seq, kind, code, number, posted_on, due_on, amount, open,
            cheque_number, cheque_bank, cheque_date)
         SELECT $1, * FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::date[],
                                  $7::date[], $8::numeric[], $9::numeric[], $10::text[],
                                  $11::text[], $12::date[])`,
        [
          firmId,
          O.map((o) => o.seq),
          O.map((o) => o.kind),
          O.map((o) => o.code),
          O.map((o) => o.number),
          O.map((o) => o.postedOn),
          O.map((o) => o.dueOn),
          O.map((o) => o.amount),
          O.map((o) => o.open),
          O.map((o) => o.chequeNumber),
          O.map((o) => o.chequeBank),
          O.map((o) => o.chequeDate),
        ],
      );

      // Upsert keeps each document's UUID (and its PDF) across runs.
      const D = ds.documents;
      await c.query(
        `INSERT INTO dealer.document
           (firm_id, sap_type, doc_entry, code, number, doc_date, due_on, total, cancelled,
            lr_number, lr_date, transporter, own_vehicle, vehicle_number, eway_bill_number,
            eway_bill_date, taxable, discount, other_charges, cgst, sgst, igst, round_off,
            ship_to_name)
         SELECT $1, * FROM unnest($2::smallint[], $3::int[], $4::text[], $5::text[], $6::date[],
                                  $7::date[], $8::numeric[], $9::boolean[], $10::text[], $11::date[],
                                  $12::text[], $13::boolean[], $14::text[], $15::text[], $16::date[],
                                  $17::numeric[], $18::numeric[], $19::numeric[], $20::numeric[],
                                  $21::numeric[], $22::numeric[], $23::numeric[], $24::text[])
         ON CONFLICT (firm_id, sap_type, doc_entry) DO UPDATE SET
           code = EXCLUDED.code, number = EXCLUDED.number, doc_date = EXCLUDED.doc_date,
           due_on = EXCLUDED.due_on, total = EXCLUDED.total, cancelled = EXCLUDED.cancelled,
           lr_number = EXCLUDED.lr_number, lr_date = EXCLUDED.lr_date,
           transporter = EXCLUDED.transporter, own_vehicle = EXCLUDED.own_vehicle,
           vehicle_number = EXCLUDED.vehicle_number, eway_bill_number = EXCLUDED.eway_bill_number,
           eway_bill_date = EXCLUDED.eway_bill_date, taxable = EXCLUDED.taxable,
           discount = EXCLUDED.discount, other_charges = EXCLUDED.other_charges,
           cgst = EXCLUDED.cgst, sgst = EXCLUDED.sgst, igst = EXCLUDED.igst,
           round_off = EXCLUDED.round_off, ship_to_name = EXCLUDED.ship_to_name`,
        [
          firmId,
          D.map((d) => d.sapType),
          D.map((d) => d.docEntry),
          D.map((d) => d.code),
          D.map((d) => d.number),
          D.map((d) => d.docDate),
          D.map((d) => d.dueOn),
          D.map((d) => d.total),
          D.map((d) => d.cancelled),
          D.map((d) => d.lrNumber),
          D.map((d) => d.lrDate),
          D.map((d) => d.transporter),
          D.map((d) => d.ownVehicle),
          D.map((d) => d.vehicleNumber),
          D.map((d) => d.ewayBillNumber),
          D.map((d) => d.ewayBillDate),
          ...(
            ['taxable', 'discount', 'otherCharges', 'cgst', 'sgst', 'igst', 'roundOff'] as const
          ).map((k) => D.map((d) => d.totals?.[k] ?? null)),
          D.map((d) => d.shipToName),
        ],
      );
      await c.query(
        `DELETE FROM dealer.document
          WHERE firm_id = $1
            AND (sap_type, doc_entry) NOT IN (SELECT * FROM unnest($2::smallint[], $3::int[]))`,
        [firmId, D.map((d) => d.sapType), D.map((d) => d.docEntry)],
      );

      // Ruling 346: the documents' product lines, replaced with the rest of the firm's data.
      const DL = ds.documentLines;
      await c.query('DELETE FROM dealer.document_line WHERE firm_id = $1', [firmId]);
      await c.query(
        `INSERT INTO dealer.document_line
           (document_id, firm_id, line_no, item_code, item_name, units, rate, discount_pct,
            taxable, gst_pct, gst_amount, line_total)
         SELECT d.id, $1, t.line_no, t.item_code, t.item_name, t.units, t.rate, t.discount_pct,
                t.taxable, t.gst_pct, t.gst_amount, t.line_total
           FROM unnest($2::smallint[], $3::int[], $4::int[], $5::text[], $6::text[], $7::numeric[],
                       $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[], $12::numeric[],
                       $13::numeric[])
                AS t (sap_type, doc_entry, line_no, item_code, item_name, units, rate,
                      discount_pct, taxable, gst_pct, gst_amount, line_total)
           JOIN dealer.document d
             ON d.firm_id = $1 AND d.sap_type = t.sap_type AND d.doc_entry = t.doc_entry`,
        [
          firmId,
          DL.map((l) => l.sapType),
          DL.map((l) => l.docEntry),
          DL.map((l) => l.lineNo),
          DL.map((l) => l.itemCode),
          DL.map((l) => l.itemName),
          DL.map((l) => l.quantity),
          DL.map((l) => l.rate),
          DL.map((l) => l.discountPct),
          DL.map((l) => l.taxable),
          DL.map((l) => l.gstPct),
          DL.map((l) => l.gstAmount),
          DL.map((l) => l.lineTotal),
        ],
      );

      // Bought before (decision 109): the firm's invoiced item codes, replaced with the rest.
      const I = ds.boughtItems;
      await c.query('DELETE FROM dealer.bought_item WHERE firm_id = $1', [firmId]);
      await c.query(
        `INSERT INTO dealer.bought_item (firm_id, item_code, last_on)
         SELECT $1, * FROM unnest($2::text[], $3::date[])`,
        [firmId, I.map((i) => i.itemCode), I.map((i) => i.lastOn)],
      );

      // Ship-to addresses (plan 13, Ruling 247): kept by SAP name, so an address keeps its id
      // (a cart's review names it) while SAP keeps it; a name SAP dropped is deleted.
      const S = ds.shipTo;
      await c.query(
        `DELETE FROM dealer.ship_to WHERE firm_id = $1 AND NOT (sap_address = ANY($2::text[]))`,
        [firmId, S.map((a) => a.sapAddress)],
      );
      for (const a of S)
        await c.query(
          `INSERT INTO dealer.ship_to (firm_id, sap_address, lines, is_default)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (firm_id, sap_address) DO UPDATE SET lines = EXCLUDED.lines,
             is_default = EXCLUDED.is_default`,
          [firmId, a.sapAddress, a.lines, a.isDefault],
        );

      // The snapshot (and the probe state) last.
      await c.query(
        `INSERT INTO dealer.credit_snapshot (firm_id, outstanding, overdue, synced_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (firm_id) DO UPDATE SET outstanding = EXCLUDED.outstanding,
           overdue = EXCLUDED.overdue, synced_at = EXCLUDED.synced_at`,
        [firmId, buckets.total, buckets.overdue, now],
      );
      if (fingerprint !== undefined)
        await c.query(
          `INSERT INTO core.account_sync_state (firm_id, fingerprint, probed_at, full_at)
           VALUES ($1, $2, $3, $3)
           ON CONFLICT (firm_id) DO UPDATE SET fingerprint = EXCLUDED.fingerprint,
             probed_at = EXCLUDED.probed_at, full_at = EXCLUDED.full_at`,
          [firmId, fingerprint, now],
        );
      await c.query('COMMIT');
      return true;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}
