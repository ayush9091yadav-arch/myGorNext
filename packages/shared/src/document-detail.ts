import { z } from 'zod';
import { DocumentRow, Money } from './account.js';
import { withAsOf } from './asof.js';
import { formatInr, fromPaise, toPaise } from './money.js';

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

export const DocumentDetail = z.object({
  document: DocumentRow,
  lines: z.array(DocumentLine),
  /** Null when the sync has not brought this document's totals yet. */
  totals: DocumentTotals.nullable(),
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
