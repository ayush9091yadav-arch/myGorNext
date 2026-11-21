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
 * Logs and alerts carry the firm id only: never a partner name, card code or amount (the
 * mismatch alert's expected/got figures are the one exception, for the back office).
 */
import { bucketOpenItems, istToday, windowStart } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { buildFirmDataset, type FirmDataset, RefusedFirm } from './build.js';
import { publishFirmPdfs } from './pdf-publish.js';
import type { PdfSource } from './pdf-source.js';
import type { AccountSource } from './sap-source.js';

export type { AccountSource } from './sap-source.js';

/** Internal SAP groups, never partner-facing (as provisioning). */
const INTERNAL_GROUPS = ['109', '110'];
/** The same alert for the same firm is raised at most once in this window. */
const ALERT_REPEAT_HOURS = 24;

export type FirmOutcome = 'ok' | 'mismatch' | 'refused';

export interface AccountSyncDeps {
  pool: pg.Pool;
  source: AccountSource;
  log: Logger;
  now?: () => Date;
  /** Invoice/credit note PDFs (Inkwell). Unset: PDFs are not published. */
  pdfSource?: PdfSource;
}

export class AccountSync {
  private readonly now: () => Date;

  constructor(private readonly deps: AccountSyncDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Every active, non-internal firm in card-code order; one firm's failure never stops the rest. */
  async runAll(): Promise<{ ok: string[]; failed: string[] }> {
    const { rows } = await this.deps.pool.query<{ id: string }>(
      `SELECT id FROM core.firm WHERE active AND group_key <> ALL($1::text[]) ORDER BY card_code`,
      [INTERNAL_GROUPS],
    );
    const ok: string[] = [];
    const failed: string[] = [];
    for (const { id } of rows) {
      try {
        if ((await this.runFirm(id)) === 'ok') ok.push(id);
        else failed.push(id);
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
      { job: 'account_sync', ok: ok.length, failed: failed.length },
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

    const rows = await this.deps.source.rows(firm.card_code, start, today);
    let ds: FirmDataset;
    try {
      ds = buildFirmDataset(rows, { cardCode: firm.card_code, windowStart: start });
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

    await this.publish(firmId, ds, now, today);
    log.info({ job: 'account_sync', firm_id: firmId, outcome: 'ok' }, 'account synced');
    await this.publishPdfs(firmId);
    return 'ok';
  }

  /** PDFs after the firm's data is in; a failure here never fails the firm's sync. */
  private async publishPdfs(firmId: string): Promise<void> {
    const { pdfSource, pool, log } = this.deps;
    if (pdfSource === undefined) return;
    try {
      await publishFirmPdfs({ pool, source: pdfSource, log, now: this.now }, firmId);
    } catch (err) {
      log.warn(
        {
          job: 'pdf_publish',
          firm_id: firmId,
          reason: err instanceof Error ? err.constructor.name : 'unknown',
        },
        'pdf publish failed for a firm',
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

  /** Severity-2 alert, skipped when the same code was raised for this firm recently. */
  private async alert(
    now: Date,
    code: 'sync_mismatch' | 'sync_refused' | 'sync_failed',
    detail: { firm_id: string } & Record<string, string>,
  ): Promise<void> {
    await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 2, $2, $3::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = $2 AND detail->>'firm_id' = $4
             AND at > $1::timestamptz - make_interval(hours => $5))`,
      [now, code, JSON.stringify(detail), detail.firm_id, ALERT_REPEAT_HOURS],
    );
  }

  /**
   * One transaction: account, ledger, open items, documents, bought items and the credit
   * snapshot.
   */
  private async publish(firmId: string, ds: FirmDataset, now: Date, today: string): Promise<void> {
    const buckets = bucketOpenItems(ds.openItems, today);
    const c = await this.deps.pool.connect();
    try {
      await c.query('BEGIN');
      // Two runs for one firm (a slow run overlapping the next tick) never interleave.
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('account_sync:' || $1))`, [firmId]);

      const a = ds.account;
      await c.query(
        `INSERT INTO dealer.account
           (firm_id, card_code, card_name, gstin, window_start, opening, sap_balance, synced_at)
         SELECT $1, f.card_code, $2, $3, $4, $5, $6, $7 FROM core.firm f WHERE f.id = $1
         ON CONFLICT (firm_id) DO UPDATE SET
           card_code = EXCLUDED.card_code, card_name = EXCLUDED.card_name, gstin = EXCLUDED.gstin,
           window_start = EXCLUDED.window_start, opening = EXCLUDED.opening,
           sap_balance = EXCLUDED.sap_balance, synced_at = EXCLUDED.synced_at`,
        [firmId, a.cardName, a.gstin, a.windowStart, a.opening, a.sapBalance, now],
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
           (firm_id, sap_type, doc_entry, code, number, doc_date, due_on, total, cancelled)
         SELECT $1, * FROM unnest($2::smallint[], $3::int[], $4::text[], $5::text[], $6::date[],
                                  $7::date[], $8::numeric[], $9::boolean[])
         ON CONFLICT (firm_id, sap_type, doc_entry) DO UPDATE SET
           code = EXCLUDED.code, number = EXCLUDED.number, doc_date = EXCLUDED.doc_date,
           due_on = EXCLUDED.due_on, total = EXCLUDED.total, cancelled = EXCLUDED.cancelled`,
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
        ],
      );
      await c.query(
        `DELETE FROM dealer.document
          WHERE firm_id = $1
            AND (sap_type, doc_entry) NOT IN (SELECT * FROM unnest($2::smallint[], $3::int[]))`,
        [firmId, D.map((d) => d.sapType), D.map((d) => d.docEntry)],
      );

      // Bought before (decision 109): the firm's invoiced item codes, replaced with the rest.
      const I = ds.boughtItems;
      await c.query('DELETE FROM dealer.bought_item WHERE firm_id = $1', [firmId]);
      await c.query(
        `INSERT INTO dealer.bought_item (firm_id, item_code, last_on)
         SELECT $1, * FROM unnest($2::text[], $3::date[])`,
        [firmId, I.map((i) => i.itemCode), I.map((i) => i.lastOn)],
      );

      // Last write of the transaction.
      await c.query(
        `INSERT INTO dealer.credit_snapshot (firm_id, outstanding, overdue, synced_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (firm_id) DO UPDATE SET outstanding = EXCLUDED.outstanding,
           overdue = EXCLUDED.overdue, synced_at = EXCLUDED.synced_at`,
        [firmId, buckets.total, buckets.overdue, now],
      );
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}
