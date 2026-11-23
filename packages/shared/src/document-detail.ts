import { z } from 'zod';
import { DocumentRow, Money, isoDate, type OpenItem } from './account.js';
import { withAsOf } from './asof.js';
import { carriedBy, dispatchDetails, type InvoiceDelivery } from './dispatch.js';
import { formatDmy, formatInr, fromPaise, toPaise } from './money.js';
import { LINE_MAX_UNITS } from './orders.js';
import { statusBadge, type Badge } from './view.js';

/**
 * A document's detail (Ruling 346, owner 23-11-2026): the product lines and the totals of an
 * invoice, a credit note or a goods return, as SAP holds them, Amazon order-detail style. Never a
 * serial number, a warehouse, stock, a cost or margin, or a remark. The line's count is `units`
 * (what was billed), never a stock figure: the contracts carry no quantity key (decision 104).
 */
export const DocumentLine = z.object({
  name: z.string().min(1).max(200),
  itemCode: z.string().nullable(),
  /** The catalogue's model, when the item is in the current catalogue. */
  model: z.string().nullable(),
  /** The catalogue product to link to, when the item is in it and the role may see the shop. */
  productId: z.uuid().nullable(),
  /** Units billed, e.g. "2" or "0.5". */
  units: z.string().regex(/^-?\d+(\.\d{1,3})?$/),
  /** Rate per unit before discount, excluding GST. */
  rate: Money,
  /** Line discount in percent, e.g. "5" or "12.5"; "0" when none. */
  discountPct: z.string().regex(/^-?\d+(\.\d{1,2})?$/),
  taxable: Money,
  gstPct: z.string().regex(/^-?\d+(\.\d{1,2})?$/),
  gstAmount: Money,
  lineTotal: Money,
  /**
   * Ruling 351: the catalogue photo of the line's product (its first), when the item is in the
   * catalogue and the role may see it; null otherwise (a neutral placeholder is shown). Optional
   * so an answer from an API built before 351 still parses.
   */
  photoId: z.uuid().nullable().optional(),
});
export type DocumentLine = z.infer<typeof DocumentLine>;

export const DocumentTotals = z.object({
  taxable: Money,
  discount: Money,
  otherCharges: Money,
  cgst: Money,
  sgst: Money,
  igst: Money,
  roundOff: Money,
  total: Money,
});
export type DocumentTotals = z.infer<typeof DocumentTotals>;

/**
 * Ruling 351: where the goods went. `document`: the ship-to address the document names in SAP
 * (ShipToCode), read from the firm's synced ship-to addresses; `default`: the firm's default
 * ship-to address, when the document names none we hold. Address lines only (no phone, GSTIN or
 * contact person), as on the order screens (Ruling 341).
 */
export const DocumentShipTo = z.object({
  lines: z.array(z.string().min(1).max(120)).min(1).max(7),
  source: z.enum(['document', 'default']),
});
export type DocumentShipTo = z.infer<typeof DocumentShipTo>;

/**
 * Ruling 412 (owner 23-11-2026: "in goods return it is pickup address"): the title of the address
 * box. A goods return is collected from the dealer; a credit note is not delivered; an invoice is
 * "Delivered to" its own ship-to, else the dealer's delivery address (Ruling 351).
 */
export function shipToTitle(
  code: 'IN' | 'CN' | 'GR',
  source: DocumentShipTo['source'],
): 'Pickup address' | 'Your address' | 'Delivered to' | 'Your delivery address' {
  if (code === 'GR') return 'Pickup address';
  if (code === 'CN') return 'Your address';
  return source === 'document' ? 'Delivered to' : 'Your delivery address';
}

/**
 * Ruling 351: a document linked to this one in the synced data: for an invoice, the credit notes
 * and goods returns made against it; for a CN or GR, the invoices it was made against (SAP's
 * RIN1 base, as the ledger line says "Against IN …"). Only documents in the portal are listed.
 */
export const RelatedDocument = z.object({
  id: z.uuid(),
  code: z.enum(['IN', 'CN', 'GR']),
  number: z.string(),
  date: isoDate,
  total: Money,
  cancelled: z.boolean(),
});
export type RelatedDocument = z.infer<typeof RelatedDocument>;

export const DocumentDetail = z.object({
  document: DocumentRow,
  lines: z.array(DocumentLine),
  /** Null when the sync has not brought this document's totals yet. */
  totals: DocumentTotals.nullable(),
  /** Ruling 351; optional so an answer from an API built before 351 still parses. */
  shipTo: DocumentShipTo.nullable().optional(),
  /** Ruling 351; optional so an answer from an API built before 351 still parses. */
  related: z.array(RelatedDocument).max(20).optional(),
});
export type DocumentDetail = z.infer<typeof DocumentDetail>;
export const DocumentDetailResponse = withAsOf(DocumentDetail);
export type DocumentDetailResponse = z.infer<typeof DocumentDetailResponse>;

/** "2.000" -> "2", "0.500" -> "0.5", "12.50" -> "12.5". */
export function trimDecimal(v: string): string {
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v;
}

/** Charges under ₹1 are SAP's rounding expense: shown inside the round-off, not on a line. */
const SMALL_CHARGE = 100n;

/**
 * The totals block, in order, label and ₹ text: Taxable value, Discount (if any), Other charges
 * (₹1 or more), CGST and SGST or IGST (whichever apply), Round-off (if any), and the total.
 */
export function totalsRows(t: DocumentTotals): { label: string; value: string; strong?: true }[] {
  const out: { label: string; value: string; strong?: true }[] = [];
  const p = (m: string) => toPaise(m);
  const rupees = (paise: bigint) => `${paise < 0n ? '− ' : ''}${formatInr(fromPaise(paise))}`;
  out.push({ label: 'Taxable value', value: rupees(p(t.taxable)) });
  if (p(t.discount) !== 0n) out.push({ label: 'Discount', value: rupees(-p(t.discount)) });
  const other = p(t.otherCharges);
  const shownOther = other >= SMALL_CHARGE || other <= -SMALL_CHARGE;
  if (shownOther) out.push({ label: 'Other charges', value: rupees(other) });
  if (p(t.cgst) !== 0n) out.push({ label: 'CGST', value: rupees(p(t.cgst)) });
  if (p(t.sgst) !== 0n) out.push({ label: 'SGST', value: rupees(p(t.sgst)) });
  if (p(t.igst) !== 0n) out.push({ label: 'IGST', value: rupees(p(t.igst)) });
  const round = p(t.roundOff) + (shownOther ? 0n : other);
  if (round !== 0n) out.push({ label: 'Round-off', value: rupees(round) });
  out.push({ label: 'Total', value: rupees(p(t.total)), strong: true });
  return out;
}

/** "2 × ₹4,000.00 · 5% off" under a line's name; GST line as "GST 18% ₹1,440.00". */
export function lineFacts(l: DocumentLine): { price: string; gst: string } {
  const disc = trimDecimal(l.discountPct);
  return {
    price: `${trimDecimal(l.units)} × ${formatInr(l.rate)}${disc !== '0' ? ` · ${disc}% off` : ''}`,
    gst: `Taxable ${formatInr(l.taxable)} · GST ${trimDecimal(l.gstPct)}% ${formatInr(l.gstAmount)}`,
  };
}

// ---------------------------------------------------------------- Ruling 351: the rich detail

/** The four stages of an invoice, in order (Ruling 351 amends 92 for this bar only). */
export const DELIVERY_STAGES = ['Invoiced', 'Dispatched', 'Out for delivery', 'Delivered'] as const;

export interface DeliveryStage {
  label: (typeof DELIVERY_STAGES)[number];
  /** True when the invoice has got this far. */
  reached: boolean;
  /** dd-mm-yyyy of a reached stage when Xcelerate or SAP holds one; never a date ahead. */
  on: string | null;
}

export interface DeliveryProgress {
  /** "Delivered 05-11-2026", "Out for delivery", "Dispatched 21-11-2026", "Invoiced 20-11-2026". */
  headline: string;
  tone: 'done' | 'moving' | 'waiting';
  /** All four stages; the ones not reached carry no date (no expected day, Ruling 92). */
  stages: DeliveryStage[];
  /** The index of the last stage reached (0-3). */
  at: number;
}

const STATE_AT: Readonly<Record<InvoiceDelivery['state'], number>> = {
  invoiced: 0,
  dispatched: 1,
  out_for_delivery: 2,
  delivered: 3,
};

/**
 * The status headline and the horizontal bar of an invoice (Ruling 351): only past facts carry a
 * date; a stage not yet reached is named in grey without a date, never "expected" or "arriving".
 */
export function deliveryProgress(invoiceDate: string, d: InvoiceDelivery): DeliveryProgress {
  const at = STATE_AT[d.state];
  const dates: (string | null)[] = [
    invoiceDate,
    d.dispatchedOn,
    d.state === 'out_for_delivery' ? d.outForDeliveryOn : null,
    d.state === 'delivered' ? d.deliveredOn : null,
  ];
  const stages = DELIVERY_STAGES.map((label, i) => {
    const day = i <= at ? dates[i] : null;
    return { label, reached: i <= at, on: day ? formatDmy(day) : null };
  });
  const now = stages[at];
  const headline =
    d.state === 'out_for_delivery' || now?.on == null
      ? (now?.label ?? 'Invoiced')
      : `${now.label} ${now.on}`;
  return {
    headline,
    tone: at === 3 ? 'done' : at === 0 ? 'waiting' : 'moving',
    stages,
    at,
  };
}

/**
 * The dispatch facts beside the bar (Ruling 351): every fact SAP and Xcelerate hold (as
 * `dispatchDetails`), less the delivered day, which the headline already says. Empty when there
 * is nothing more, so no near-empty card is drawn.
 */
export function dispatchFacts(d: InvoiceDelivery): { label: string; value: string }[] {
  return dispatchDetails(d).filter((f) => f.label !== 'Delivered on');
}

/** "LR 5911 · Mark Express Pvt Ltd" under the Dispatched stage, or null. */
export function dispatchNote(d: InvoiceDelivery): string | null {
  if (STATE_AT[d.state] < 1) return null;
  const note = [d.lrNumber ? `LR ${d.lrNumber}` : null, carriedBy(d)].filter(Boolean).join(' · ');
  return note || null;
}

export interface PaymentFacts {
  /** "Payment" for an invoice, "Credit" for a CN or GR. */
  title: string;
  rows: { label: string; value: string; strong?: true }[];
  /** The status chip: Paid, Part paid, Overdue 18 d, Due in 3 d, Adjusted, Open credit. */
  badge: Badge;
}

const rupees = (m: string) => formatInr(fromPaise(toPaise(m) < 0n ? -toPaise(m) : toPaise(m)));

/**
 * The Payment box (Ruling 351): the document's amount and due date, and from the Outstanding data
 * (the same open items the Outstanding page shows these roles) what is still due on an invoice or
 * still open on a credit note. `open` is the document's open item, or null when it has none (fully
 * paid or adjusted); `undefined` while Outstanding has not loaded (then nothing is claimed about
 * the open amount).
 */
export function paymentFacts(
  doc: Pick<DocumentRow, 'code' | 'total' | 'dueOn' | 'status' | 'cancelled'>,
  open: Pick<OpenItem, 'open' | 'overdueDays'> | null | undefined,
  today: string,
): PaymentFacts {
  const invoice = doc.code === 'IN';
  const rows: PaymentFacts['rows'] = [
    { label: invoice ? 'Invoice amount' : 'Credit amount', value: rupees(doc.total) },
  ];
  if (invoice && doc.dueOn) rows.push({ label: 'Due on', value: formatDmy(doc.dueOn) });
  let badge = statusBadge(doc.status, doc.dueOn, today);
  if (doc.cancelled) return { title: invoice ? 'Payment' : 'Credit', rows, badge };
  if (invoice) {
    if (open && toPaise(open.open) > 0n) {
      rows.push({ label: 'Still due', value: rupees(open.open), strong: true });
      if (open.overdueDays !== null && open.overdueDays > 0)
        badge = {
          tone: 'overdue',
          text: `Overdue ${open.overdueDays} ${open.overdueDays === 1 ? 'day' : 'days'}`,
        };
    } else if (open === null && doc.status === 'paid') {
      rows.push({ label: 'Still due', value: formatInr('0.00') });
    }
    return { title: 'Payment', rows, badge };
  }
  if (open && toPaise(open.open) !== 0n) {
    rows.push({ label: 'Open credit', value: rupees(open.open), strong: true });
    badge = { tone: 'credit', text: 'Open credit' };
  } else if (open === null) {
    badge = { tone: 'paid', text: 'Adjusted' };
  }
  return { title: 'Credit', rows, badge };
}

/** The open item of a document in the Outstanding data, by type and number; null when none. */
export function openItemOf<T extends Pick<OpenItem, 'kind' | 'code' | 'number'>>(
  items: readonly T[],
  doc: Pick<DocumentRow, 'code' | 'number'>,
): T | null {
  return (
    items.find((o) => o.kind === 'document' && o.code === doc.code && o.number === doc.number) ??
    null
  );
}

/**
 * "Buy it again" (Ruling 351): the units to put in the cart for one invoice line, the billed
 * count rounded to whole units and capped as the cart caps a line; null for a line that cannot be
 * bought again (not an invoice line, nothing billed).
 */
export function buyAgainUnits(units: string): number | null {
  const n = Number(units);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(LINE_MAX_UNITS, Math.max(1, Math.round(n)));
}

/** "Invoice 105295", "Credit note 9001", "Goods return 77". */
export const DOCUMENT_TITLES: Readonly<Record<DocumentRow['code'], string>> = {
  IN: 'Invoice',
  CN: 'Credit note',
  GR: 'Goods return',
};

/** The text Report a problem starts with for a document (Ruling 351). */
export function reportPrefill(doc: Pick<DocumentRow, 'code' | 'number' | 'date'>): string {
  return `${DOCUMENT_TITLES[doc.code]} ${doc.number} dated ${formatDmy(doc.date)}: `;
}
