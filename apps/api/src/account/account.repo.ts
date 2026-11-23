import {
  type AccountSummary,
  bucketOpenItems,
  DATA_START,
  fromPaise,
  ledgerLastDay,
  toPaise,
  type DocumentRow,
  type DocumentStatusFilter,
  type DocumentsSummary,
  istToday,
  type DeliveryRow,
  type DocumentDetail,
  type DocumentShipTo,
  type RelatedDocument,
  specValue,
  trimDecimal,
  type InvoiceDelivery,
  type LedgerQuery,
  type LedgerStatement,
  ledgerBalanceOf,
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

/** At most this many invoices on the Deliveries page (GET /v1/deliveries). */
export const DELIVERIES_LIMIT = 200;

/** Documents page size (GET /v1/documents). */
export const DOCUMENTS_PAGE = 50;

/** A validated documents filter; `after` is the decoded keyset cursor. */
export interface DocumentsFilter {
  type?: 'IN' | 'CN' | 'GR' | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  status?: DocumentStatusFilter | undefined;
  after?: { d: string; n: string; id: string } | undefined;
}

/**
 * Each document of the session firm with its settlement status (decision 90), as SQL: $1 the
 * firm, $2 IST today. An invoice is matched to its open item by number (an IN only matches an
 * IN); with none open it is paid. Overdue follows the Outstanding rule (due on or before today,
 * or no due date). Only the status leaves the query, never the open amount (Ruling 80).
 */
const DOCS_WITH_STATUS = `
  WITH o AS (
    SELECT number, sum(open) AS open, min(due_on) AS due_on
      FROM dealer.open_item
     WHERE firm_id = $1 AND kind = 'document' AND code = 'IN'
     GROUP BY number)
  SELECT d.id, d.firm_id, d.code, d.number, d.doc_date, d.due_on, d.total, d.cancelled,
         d.lr_number, d.lr_date, d.transporter, d.own_vehicle, d.vehicle_number,
         d.eway_bill_number, d.eway_bill_date,
         CASE WHEN d.cancelled THEN 'cancelled'
              WHEN d.code <> 'IN' THEN 'credit'
              WHEN o.open IS NULL OR o.open <= 0 THEN 'paid'
              WHEN coalesce(o.due_on, d.due_on) IS NULL
                OR coalesce(o.due_on, d.due_on) <= $2::date THEN 'overdue'
              WHEN o.open < d.total THEN 'part_paid'
              ELSE 'due' END AS status
    FROM dealer.document d
    LEFT JOIN o ON d.code = 'IN' AND o.number = d.number
   WHERE d.firm_id = $1`;

/** The ledger PDF letterhead fields, from the RLS-protected account row. */
export interface LedgerHeader {
  firmName: string;
  cardCode: string;
  gstin: string | null;
}

const iso = (sql: string, as: string) => `to_char(${sql}, 'YYYY-MM-DD') AS ${as}`;

/**
 * The dispatch columns of `d` (dealer.document) and `s` (dealer.delivery_state), past facts only:
 * a date after `$today` (the given placeholder) is left out, and so is a state dated after it.
 */
const dispatchCols = (today: string) => `d.lr_number,
       ${iso(`CASE WHEN d.lr_date <= ${today}::date THEN d.lr_date END`, 'lr_date')},
       d.transporter, d.own_vehicle, d.vehicle_number, d.eway_bill_number,
       ${iso(`CASE WHEN d.eway_bill_date <= ${today}::date THEN d.eway_bill_date END`, 'eway_bill_date')},
       CASE WHEN s.state_on IS NULL OR s.state_on <= ${today}::date THEN s.state END AS dstate,
       ${iso(`CASE WHEN s.state_on <= ${today}::date THEN s.state_on END`, 'state_on')}`;

interface DispatchCols {
  lr_number: string | null;
  lr_date: string | null;
  transporter: string | null;
  own_vehicle: boolean;
  vehicle_number: string | null;
  eway_bill_number: string | null;
  eway_bill_date: string | null;
  dstate: 'out_for_delivery' | 'delivered' | null;
  state_on: string | null;
}

/**
 * An invoice's delivery (Rulings 93, 94, 345): delivered (with its date) > out for delivery >
 * dispatched (an LR, a vehicle or an e-way bill on the invoice) > invoiced.
 */
export function deliveryOf(d: DispatchCols): InvoiceDelivery {
  const delivered = d.dstate === 'delivered' && d.state_on !== null;
  const dispatched =
    d.lr_number !== null ||
    d.lr_date !== null ||
    d.vehicle_number !== null ||
    d.eway_bill_number !== null ||
    d.transporter !== null;
  return {
    state: delivered
      ? 'delivered'
      : d.dstate === 'out_for_delivery'
        ? 'out_for_delivery'
        : dispatched
          ? 'dispatched'
          : 'invoiced',
    dispatchedOn: d.lr_date ?? d.eway_bill_date,
    outForDeliveryOn: d.dstate === 'out_for_delivery' ? d.state_on : null,
    deliveredOn: delivered ? d.state_on : null,
    lrNumber: d.lr_number,
    lrDate: d.lr_date,
    transporter: d.transporter,
    ownVehicle: d.own_vehicle,
    vehicleNumber: d.vehicle_number,
    ewayBillNumber: d.eway_bill_number,
    ewayBillDate: d.eway_bill_date,
  };
}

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
    // Name and code from the RLS-protected account row: portal_api has no access to core.firm.
    const f = await tx.query<{ card_name: string; card_code: string }>(
      `SELECT card_name, card_code FROM dealer.account WHERE firm_id = $1`,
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
      firm: { name: firm.card_name, cardCode: firm.card_code },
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
    // Ruling 99: the ledger up to IST today (opening + every line dated up to today) and the
    // sync's own tie. The R15 line is shown only when both agree with Outstanding less cheques.
    const l = await tx.query<{ ledger: string; os_ties: boolean | null }>(
      `SELECT round(a.opening + coalesce(sum(l.debit - l.credit), 0), 2)::text AS ledger,
              a.os_ties
         FROM dealer.account a
         LEFT JOIN dealer.ledger_line l ON l.firm_id = a.firm_id AND l.posted_on <= $2::date
        WHERE a.firm_id = $1
        GROUP BY a.firm_id, a.opening, a.os_ties`,
      [firmId, today],
    );
    const ledger = l.rows[0];
    if (ledger === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    return {
      ...b,
      ledgerBalance: ledger.ledger,
      tiesToLedger: ledger.os_ties === true && ledger.ledger === ledgerBalanceOf(b),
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
   * Deliveries (Rulings 92-93): the firm's live invoices dated `from`..`to` (validated), newest
   * first, at most DELIVERIES_LIMIT. Past facts only: a stored state dated after `today`, or an
   * LR date after it, is left out. State as `deliveryOf` (Ruling 345: an LR, a vehicle or an
   * e-way bill makes it dispatched). SAP keys are never selected.
   */
  async deliveries(
    tx: DealerTx,
    firmId: string,
    range: { from: string; to: string },
    today: string,
  ): Promise<DeliveryRow[]> {
    const r = await tx.query<DispatchCols & { id: string; number: string; date: string }>(
      `SELECT d.id, d.number, ${iso('d.doc_date', '"date"')}, ${dispatchCols('$4')}
         FROM dealer.document d
         LEFT JOIN dealer.delivery_state s ON s.document_id = d.id AND s.firm_id = d.firm_id
        WHERE d.firm_id = $1 AND d.code = 'IN' AND NOT d.cancelled
          AND d.doc_date BETWEEN $2::date AND $3::date
        ORDER BY d.doc_date DESC, d.number DESC, d.id
        LIMIT ${DELIVERIES_LIMIT}`,
      [firmId, range.from, range.to, today],
    );
    return r.rows.map((d) => {
      const x = deliveryOf(d);
      return {
        id: d.id,
        number: d.number,
        date: d.date,
        state: x.state,
        lrNumber: x.lrNumber,
        lrDate: x.lrDate,
        deliveredOn: x.deliveredOn,
      };
    });
  }

  /**
   * The ledger statement for an already validated range (from <= to): clamped to the sync
   * window and IST yesterday (owner decision 21-11-2026: ledger till yesterday only); opening = account.opening + Σ(debit − credit) before `from`.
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
    const last = ledgerLastDay(today);
    const clamp = (d: string) => (d < windowStart ? windowStart : d > last ? last : d);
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

  /**
   * One page of invoices / credit notes, newest first (doc_date DESC, number DESC, id DESC;
   * numbers in byte order, COLLATE "C", so the cursor compares exactly as the sort),
   * keyset-paged; never a document dated before DATA_START. `q` is a number prefix (case-insensitive). doc_entry / sap_type are never
   * selected. One row more than the page tells whether a next page exists.
   */
  async documents(
    tx: DealerTx,
    firmId: string,
    f: DocumentsFilter,
    today: string,
    withDelivery = false,
    onlyId: string | null = null,
  ): Promise<{ items: DocumentRow[]; last: { d: string; n: string; id: string } | null }> {
    const r = await tx.query<
      DispatchCols & {
        id: string;
        code: DocumentRow['code'];
        number: string;
        date: string;
        due_on: string | null;
        total: string;
        cancelled: boolean;
        pdf: boolean;
        status: DocumentRow['status'];
      }
    >(
      `WITH d AS (${DOCS_WITH_STATUS})
       SELECT d.id, d.code, d.number, ${iso('d.doc_date', '"date"')}, ${iso('d.due_on', 'due_on')},
              d.total::text AS total, d.cancelled, d.status,
              EXISTS (SELECT 1 FROM dealer.document_pdf p
                       WHERE p.document_id = d.id AND p.firm_id = d.firm_id) AS pdf,
              ${dispatchCols('$2')}
         FROM d
         LEFT JOIN dealer.delivery_state s ON s.document_id = d.id AND s.firm_id = d.firm_id
        WHERE d.doc_date >= $11::date
          AND ($3::text IS NULL OR d.code = $3)
          AND ($4::date IS NULL OR d.doc_date >= $4::date)
          AND ($5::date IS NULL OR d.doc_date <= $5::date)
          AND ($6::text IS NULL OR starts_with(upper(d.number), upper($6)))
          AND ($12::text IS NULL OR d.status = $12)
          AND ($13::uuid IS NULL OR d.id = $13::uuid)
          AND ($7::date IS NULL OR (d.doc_date, d.number COLLATE "C", d.id)
                                     < ($7::date, $8::text COLLATE "C", $9::uuid))
        ORDER BY d.doc_date DESC, d.number COLLATE "C" DESC, d.id DESC
        LIMIT $10`,
      [
        firmId,
        today,
        f.type ?? null,
        f.from ?? null,
        f.to ?? null,
        f.q ?? null,
        f.after?.d ?? null,
        f.after?.n ?? null,
        f.after?.id ?? null,
        DOCUMENTS_PAGE + 1,
        DATA_START,
        f.status ?? null,
        onlyId,
      ],
    );
    const rows = r.rows.slice(0, DOCUMENTS_PAGE);
    const tail = rows.at(-1);
    return {
      items: rows.map((d) => ({
        id: d.id,
        code: d.code,
        number: d.number,
        date: d.date,
        dueOn: d.due_on,
        total: d.total,
        cancelled: d.cancelled,
        pdf: d.pdf,
        status: d.status,
        // Ruling 345: only while deliveries are on, and only on a live invoice.
        ...(withDelivery && {
          delivery: d.code === 'IN' && !d.cancelled ? deliveryOf(d) : null,
        }),
      })),
      last:
        r.rows.length > DOCUMENTS_PAGE && tail !== undefined
          ? { d: tail.date, n: tail.number, id: tail.id }
          : null,
    };
  }

  /**
   * One document with its product lines and totals (Ruling 346), or null when the session firm
   * has no such document (another firm's id answers exactly like a missing one: RLS + firm id).
   * A line links to its catalogue product only when `mayShop`.
   */
  async documentDetail(
    tx: DealerTx,
    firmId: string,
    id: string,
    today: string,
    withDelivery: boolean,
    mayShop: boolean,
  ): Promise<DocumentDetail | null> {
    const doc = (await this.documents(tx, firmId, {}, today, withDelivery, id)).items[0];
    if (doc === undefined) return null;
    const lines = await tx.query<{
      name: string;
      item_code: string | null;
      model: string | null;
      product_id: string | null;
      units: string;
      rate: string;
      discount_pct: string;
      taxable: string;
      gst_pct: string;
      gst_amount: string;
      line_total: string;
      photo_id: string | null;
    }>(
      `SELECT l.item_name AS name, l.item_code, i.model, i.id AS product_id,
              (SELECT p.id FROM catalogue.photo p WHERE p.item_id = i.id
                ORDER BY p.ord LIMIT 1) AS photo_id,
              l.units::text AS units, l.rate::text AS rate, l.discount_pct::text AS discount_pct,
              l.taxable::text AS taxable, l.gst_pct::text AS gst_pct,
              l.gst_amount::text AS gst_amount, l.line_total::text AS line_total
         FROM dealer.document_line l
         LEFT JOIN catalogue.item i ON i.code = l.item_code
        WHERE l.document_id = $1 AND l.firm_id = $2
        ORDER BY l.line_no`,
      [id, firmId],
    );
    const t = (
      await tx.query<{
        taxable: string | null;
        discount: string | null;
        other_charges: string | null;
        cgst: string | null;
        sgst: string | null;
        igst: string | null;
        round_off: string | null;
      }>(
        `SELECT taxable::text, discount::text, other_charges::text, cgst::text, sgst::text,
                igst::text, round_off::text
           FROM dealer.document WHERE id = $1 AND firm_id = $2`,
        [id, firmId],
      )
    ).rows[0];
    const totals =
      t?.taxable == null
        ? null
        : {
            taxable: t.taxable,
            discount: t.discount ?? '0.00',
            otherCharges: t.other_charges ?? '0.00',
            cgst: t.cgst ?? '0.00',
            sgst: t.sgst ?? '0.00',
            igst: t.igst ?? '0.00',
            roundOff: t.round_off ?? '0.00',
            total: doc.total,
          };
    return {
      document: doc,
      lines: lines.rows.map((l) => ({
        name: l.name,
        itemCode: l.item_code,
        model: specValue(l.model),
        productId: mayShop ? l.product_id : null,
        units: trimDecimal(l.units),
        rate: l.rate,
        discountPct: trimDecimal(l.discount_pct),
        taxable: l.taxable,
        gstPct: trimDecimal(l.gst_pct),
        gstAmount: l.gst_amount,
        lineTotal: l.line_total,
        photoId: mayShop ? l.photo_id : null,
      })),
      totals,
      shipTo: await this.documentShipTo(tx, firmId, id),
      related: await this.relatedDocuments(tx, firmId, doc),
    };
  }

  /**
   * Ruling 351: the ship-to address the document names in SAP (its ShipToCode, matched to the
   * firm's synced CRD1 ship-to addresses), else the firm's default ship-to address; null when
   * the firm has none. Address lines only.
   */
  private async documentShipTo(
    tx: DealerTx,
    firmId: string,
    id: string,
  ): Promise<DocumentShipTo | null> {
    const r = await tx.query<{ lines: string[]; named: boolean }>(
      `SELECT s.lines, s.sap_address = d.ship_to_name AS named
         FROM dealer.document d
         JOIN dealer.ship_to s ON s.firm_id = d.firm_id
        WHERE d.id = $1 AND d.firm_id = $2
          AND (s.sap_address = d.ship_to_name OR s.is_default)
          AND cardinality(s.lines) > 0
        ORDER BY (s.sap_address = d.ship_to_name) IS TRUE DESC
        LIMIT 1`,
      [id, firmId],
    );
    const row = r.rows[0];
    if (row === undefined) return null;
    return { lines: row.lines, source: row.named ? 'document' : 'default' };
  }

  /**
   * Ruling 351: documents linked to this one through SAP's credit-note base (the ledger line of a
   * CN or GR reads "Against IN <n>[, <n>]", built by the sync from RIN1.BaseEntry): an invoice
   * lists its CNs and GRs, a CN or GR its invoices. Only documents in the portal (from
   * DATA_START), oldest first, at most 20.
   */
  private async relatedDocuments(
    tx: DealerTx,
    firmId: string,
    doc: DocumentRow,
  ): Promise<RelatedDocument[]> {
    const against = `string_to_array(substring(l.narration from 'Against IN ([0-9A-Za-z/_-]+(?:, [0-9A-Za-z/_-]+)*)'), ', ')`;
    const r = await tx.query<{
      id: string;
      code: DocumentRow['code'];
      number: string;
      date: string;
      total: string;
      cancelled: boolean;
    }>(
      doc.code === 'IN'
        ? `SELECT DISTINCT d.id, d.code, d.number, ${iso('d.doc_date', '"date"')},
                  d.total::text AS total, d.cancelled, d.doc_date
             FROM dealer.ledger_line l
             JOIN dealer.document d ON d.firm_id = l.firm_id AND d.code = l.code
                                   AND d.number = l.number
            WHERE l.firm_id = $1 AND l.code IN ('CN', 'GR') AND $2 = ANY(${against})
              AND d.doc_date >= $3::date
            ORDER BY d.doc_date, d.number LIMIT 20`
        : `SELECT DISTINCT d.id, d.code, d.number, ${iso('d.doc_date', '"date"')},
                  d.total::text AS total, d.cancelled, d.doc_date
             FROM dealer.ledger_line l
             JOIN dealer.document d ON d.firm_id = l.firm_id AND d.code = 'IN'
                                   AND d.number = ANY(${against})
            WHERE l.firm_id = $1 AND l.code = $4 AND l.number = $2
              AND d.doc_date >= $3::date
            ORDER BY d.doc_date, d.number LIMIT 20`,
      doc.code === 'IN'
        ? [firmId, doc.number, DATA_START]
        : [firmId, doc.number, DATA_START, doc.code],
    );
    return r.rows.map((d) => ({
      id: d.id,
      code: d.code,
      number: d.number,
      date: d.date,
      total: d.total,
      cancelled: d.cancelled,
    }));
  }

  /**
   * Counts and GST-inclusive totals per type, and counts per status, for one period (dates
   * already validated, from <= to; never before DATA_START). Cancelled documents are counted
   * under `cancelled` only and left out of the type tallies.
   */
  async documentsSummary(
    tx: DealerTx,
    firmId: string,
    range: { from: string; to: string },
    today: string,
  ): Promise<DocumentsSummary> {
    const from = range.from < DATA_START ? DATA_START : range.from;
    const to = range.to < from ? from : range.to;
    const r = await tx.query<{ code: string; status: string; n: number; total: string }>(
      `WITH d AS (${DOCS_WITH_STATUS})
       SELECT d.code, d.status, count(*)::int AS n, round(sum(d.total), 2)::text AS total
         FROM d
        WHERE d.doc_date BETWEEN $3::date AND $4::date
        GROUP BY d.code, d.status`,
      [firmId, today, from, to],
    );
    const byType = {
      IN: { count: 0, total: 0n },
      CN: { count: 0, total: 0n },
      GR: { count: 0, total: 0n },
    };
    const byStatus = { paid: 0, part_paid: 0, due: 0, overdue: 0, credit: 0, cancelled: 0 };
    for (const row of r.rows) {
      if (row.status in byStatus) byStatus[row.status as keyof typeof byStatus] += row.n;
      if (row.status === 'cancelled') continue;
      const t = byType[row.code as keyof typeof byType];
      if (t === undefined) continue;
      t.count += row.n;
      t.total += toPaise(row.total);
    }
    const tally = (t: { count: number; total: bigint }) => ({
      count: t.count,
      total: fromPaise(t.total),
    });
    return {
      from,
      to,
      byType: { IN: tally(byType.IN), CN: tally(byType.CN), GR: tally(byType.GR) },
      byStatus,
    };
  }

  /** The document's code and number when it is the session firm's AND has a PDF, else null. */
  async documentWithPdf(
    tx: DealerTx,
    firmId: string,
    id: string,
  ): Promise<{ code: string; number: string } | null> {
    const r = await tx.query<{ code: string; number: string }>(
      `SELECT d.code, d.number
         FROM dealer.document d
         JOIN dealer.document_pdf p ON p.document_id = d.id AND p.firm_id = d.firm_id
        WHERE d.id = $1 AND d.firm_id = $2 AND d.doc_date >= $3::date`,
      [id, firmId, DATA_START],
    );
    return r.rows[0] ?? null;
  }

  /** The stored PDF bytes of the session firm's document (after documentWithPdf). */
  async documentPdfBytes(tx: DealerTx, firmId: string, id: string): Promise<Buffer | null> {
    const r = await tx.query<{ bytes: Buffer }>(
      `SELECT bytes FROM dealer.document_pdf WHERE document_id = $1 AND firm_id = $2`,
      [id, firmId],
    );
    return r.rows[0]?.bytes ?? null;
  }

  async ledgerHeader(tx: DealerTx, firmId: string): Promise<LedgerHeader> {
    const r = await tx.query<{ card_name: string; card_code: string; gstin: string | null }>(
      `SELECT card_name, card_code, gstin FROM dealer.account WHERE firm_id = $1`,
      [firmId],
    );
    const a = r.rows[0];
    if (a === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Account data not synced yet' });
    return { firmName: a.card_name, cardCode: a.card_code, gstin: a.gstin };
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
