import {
  type AccountSummary,
  bucketOpenItems,
  istToday,
  type LedgerQuery,
  type LedgerStatement,
  type OpenItem,
  type Outstanding,
} from '@mygronext/shared';
import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';

/** Account data older than this is never shown (503 data_stale). */
export const STALE_AFTER_MS = 24 * 3_600_000;

/** What every account read gets: the as-of time and IST "today" of this request. */
export interface AccountRead {
  asOf: Date;
  today: string;
}

/*
 * Every query filters on the session firm AND runs under RLS (DealerDb.run). Dates leave
 * Postgres as 'YYYY-MM-DD' text (to_char) and money as 2-decimal text: sums and balances are
 * computed in SQL numeric, never in JS floats. SAP keys (doc_entry, TransId) are never selected.
 */

interface OpenItemRow {
  id: string;
  kind: 'document' | 'cheque';
  code: OpenItem['code'];
  number: string;
  posted_on: string;
  due_on: string | null;
  overdue_days: number | null;
  amount: string;
  open: string;
  cheque_number: string | null;
  cheque_bank: string | null;
  cheque_date: string | null;
}

interface LedgerTotalsRow {
  window_start: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
}

const iso = (sql: string, as: string) => `to_char(${sql}, 'YYYY-MM-DD') AS ${as}`;

@Injectable()
export class AccountRepo {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Runs `fn` in ONE snapshot transaction (REPEATABLE READ READ ONLY) for the session firm,
   * after the freshness check: every query of the request sees the same sync run.
   */
  read<T>(s: SessionData, fn: (tx: DealerTx, r: AccountRead) => Promise<T>): Promise<T> {
    return this.db.run(
      s,
      async (tx) => {
        const { asOf } = await this.freshness(tx);
        return fn(tx, { asOf, today: istToday(new Date(this.clock.now())) });
      },
      { snapshot: true },
    );
  }

  /** 404 not_synced without an account row; 503 data_stale when older than 24 hours. */
  async freshness(tx: DealerTx): Promise<{ asOf: Date }> {
    const r = await tx.query<{ synced_at: Date }>(
      `SELECT synced_at FROM dealer.account
        WHERE firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid`,
    );
    const row = r.rows[0];
    if (row === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    if (this.clock.now() - row.synced_at.getTime() > STALE_AFTER_MS)
      throw new ServiceUnavailableException({
        code: 'data_stale',
        message: 'Account data is more than 24 hours old',
        details: { asOf: row.synced_at.toISOString() },
      });
    return { asOf: row.synced_at };
  }

  async summary(tx: DealerTx, firmId: string, today: string): Promise<AccountSummary> {
    const f = await tx.query<{ card_name: string; firm_name: string; card_code: string }>(
      `SELECT a.card_name, f.name AS firm_name, f.card_code
         FROM dealer.account a JOIN core.firm f ON f.id = a.firm_id
        WHERE a.firm_id = $1`,
      [firmId],
    );
    const firm = f.rows[0];
    if (firm === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    const b = bucketOpenItems(await this.bucketRows(tx, firmId), today);
    return {
      outstanding: b.total,
      overdue: b.overdue,
      dueIn7: b.dueIn7,
      firm: { name: firm.card_name.trim() || firm.firm_name, cardCode: firm.card_code },
    };
  }

  async outstanding(tx: DealerTx, firmId: string, today: string): Promise<Outstanding> {
    const r = await tx.query<OpenItemRow>(
      `SELECT id, kind, code, number, ${iso('posted_on', 'posted_on')}, ${iso('due_on', 'due_on')},
              CASE WHEN kind = 'document' AND due_on <= $2::date THEN $2::date - due_on END
                AS overdue_days,
              amount::text AS amount, open::text AS open,
              cheque_number, cheque_bank, ${iso('cheque_date', 'cheque_date')}
         FROM dealer.open_item
        WHERE firm_id = $1
        ORDER BY posted_on, seq`,
      [firmId, today],
    );
    const b = bucketOpenItems(
      r.rows.map((o) => ({ kind: o.kind, open: o.open, dueOn: o.due_on })),
      today,
    );
    return {
      ...b,
      items: r.rows.map((o) => ({
        id: o.id,
        kind: o.kind,
        code: o.code,
        number: o.number,
        postedOn: o.posted_on,
        dueOn: o.due_on,
        overdueDays: o.overdue_days,
        amount: o.amount,
        open: o.open,
        cheque:
          o.kind === 'cheque'
            ? { number: o.cheque_number ?? o.number, bank: o.cheque_bank, date: o.cheque_date }
            : null,
      })),
    };
  }

  /**
   * The ledger statement for an already validated range (from <= to): clamped to the sync
   * window and IST today; opening = account.opening + Σ(debit − credit) before `from`.
   * Shared with the ledger PDF.
   */
  async buildLedger(
    tx: DealerTx,
    firmId: string,
    range: LedgerQuery,
    today: string,
  ): Promise<LedgerStatement> {
    const w = await tx.query<{ window_start: string }>(
      `SELECT ${iso('window_start', 'window_start')} FROM dealer.account WHERE firm_id = $1`,
      [firmId],
    );
    const windowStart = w.rows[0]?.window_start;
    if (windowStart === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    // ISO dates compare correctly as strings. Clamping both ends keeps from <= to.
    const clamp = (d: string) => (d < windowStart ? windowStart : d > today ? today : d);
    const from = clamp(range.from);
    const to = clamp(range.to);

    const t = await tx.query<LedgerTotalsRow>(
      `WITH a AS (SELECT opening, window_start FROM dealer.account WHERE firm_id = $1),
            p AS (SELECT coalesce(sum(debit - credit), 0) AS d FROM dealer.ledger_line
                   WHERE firm_id = $1 AND posted_on < $2::date),
            r AS (SELECT coalesce(sum(debit), 0) AS dr, coalesce(sum(credit), 0) AS cr
                    FROM dealer.ledger_line
                   WHERE firm_id = $1 AND posted_on BETWEEN $2::date AND $3::date)
       SELECT ${iso('a.window_start', 'window_start')},
              round(a.opening + p.d, 2)::text AS opening,
              round(r.dr, 2)::text AS debit,
              round(r.cr, 2)::text AS credit,
              round(a.opening + p.d + r.dr - r.cr, 2)::text AS closing
         FROM a, p, r`,
      [firmId, from, to],
    );
    const totals = t.rows[0];
    if (totals === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    const lines = await tx.query<LedgerStatement['lines'][number]>(
      `SELECT ${iso('posted_on', '"date"')}, code, number, narration,
              debit::text AS debit, credit::text AS credit,
              round($4::numeric + sum(debit - credit) OVER (ORDER BY seq), 2)::text AS balance,
              cancelled
         FROM dealer.ledger_line
        WHERE firm_id = $1 AND posted_on BETWEEN $2::date AND $3::date
        ORDER BY seq`,
      [firmId, from, to, totals.opening],
    );
    return {
      from,
      to,
      windowStart: totals.window_start,
      opening: totals.opening,
      debit: totals.debit,
      credit: totals.credit,
      closing: totals.closing,
      lines: lines.rows,
    };
  }

  private async bucketRows(tx: DealerTx, firmId: string) {
    const r = await tx.query<{ kind: 'document' | 'cheque'; open: string; due_on: string | null }>(
      `SELECT kind, open::text AS open, ${iso('due_on', 'due_on')}
         FROM dealer.open_item WHERE firm_id = $1`,
      [firmId],
    );
    return r.rows.map((o) => ({ kind: o.kind, open: o.open, dueOn: o.due_on }));
  }
}
