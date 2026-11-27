import type { DocumentRow } from './account.js';
import type { CategoryCode } from './catalogue.js';
import { DOCUMENT_TITLES, deliveryProgress, totalsRows, type DocumentTotals } from './document-detail.js';
import { carriedBy, type InvoiceDelivery } from './dispatch.js';
import { formatDmy } from './money.js';
import type { TeamCard } from './team.js';
import type { Badge } from './view.js';

/**
 * Owner 27-11-2026 ("this ??? look at amazon"): a document's detail laid out as Amazon's Order
 * Details. The words of that layout live here so the web page and the app say the same thing:
 * the title, the line under it, the shipment heading with its one-line note, the payment status
 * as small text, the summary's last row and the desks that match the items. Only past facts, as
 * Rulings 92 and 345 hold: no expected day, no promise.
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-11-06" -> "6 November", Amazon's shipment heading ("Delivered 6 November"). */
export function dayMonthLong(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''}`.trim();
}

/** "Invoice details", "Credit note details", "Goods return details". */
export const documentHeading = (code: DocumentRow['code']): string =>
  `${DOCUMENT_TITLES[code]} details`;

/** The line under the title: ["Invoice dated 21-11-2026", "Invoice no. 105529"]. */
export function documentMeta(doc: Pick<DocumentRow, 'code' | 'number' | 'date'>): string[] {
  const t = DOCUMENT_TITLES[doc.code];
  return [`${t} dated ${formatDmy(doc.date)}`, `${t} no. ${doc.number}`];
}

export interface ShipmentHead {
  /** "Delivered 21 November", "Out for delivery", "Dispatched 20 November", "Invoiced 19 November". */
  title: string;
  /** One line under it: who carried it and the LR, or what happens next in plain words. */
  note: string;
  tone: 'done' | 'moving' | 'waiting';
}

/**
 * The heading of the items box on an invoice (Amazon's "Delivered 16 November"), and its one
 * line. The four-stage bar opens from "Track delivery"; this heading is the stage reached.
 */
export function shipmentHead(invoiceDate: string, d: InvoiceDelivery): ShipmentHead {
  const p = deliveryProgress(invoiceDate, d);
  const day: Record<InvoiceDelivery['state'], string | null> = {
    invoiced: invoiceDate,
    dispatched: d.dispatchedOn,
    out_for_delivery: null,
    delivered: d.deliveredOn,
  };
  const label = p.stages[p.at]?.label ?? 'Invoiced';
  const on = day[d.state];
  const title = on ? `${label} ${dayMonthLong(on)}` : label;
  const by = carriedBy(d);
  const lr = d.lrNumber ? `LR ${d.lrNumber}` : null;
  const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');
  let note: string;
  switch (d.state) {
    case 'delivered':
      note = by ? join(`Handed over by ${by}`, lr) : join('Marked delivered by GroNext', lr);
      break;
    case 'out_for_delivery':
      note = join(by ? `On its way to you with ${by}` : 'On its way to you', lr);
      break;
    case 'dispatched':
      note = join(by ? `Sent with ${by}` : 'Sent from GroNext', lr);
      break;
    default:
      note = 'Not dispatched yet. Dispatch details show here once the goods leave.';
  }
  return { title, note, tone: p.tone };
}

/**
 * The payment status as one line of small text (no chip): "Overdue by 6 days", "Due in 3 days",
 * "Due today", "Paid", "Part paid", "Open credit". The tone colours it (red when overdue).
 */
export function paymentStatus(badge: Badge): Badge {
  const m = /^Overdue (\d+) d(?:ays?)?$/.exec(badge.text);
  if (m) {
    const n = Number(m[1]);
    return { tone: 'overdue', text: `Overdue by ${n} ${n === 1 ? 'day' : 'days'}` };
  }
  const due = /^Due in (\d+) d$/.exec(badge.text);
  if (due) {
    const n = Number(due[1]);
    return { tone: badge.tone, text: `Due in ${n} ${n === 1 ? 'day' : 'days'}` };
  }
  return badge;
}

/** The summary box's rows: the totals as SAP holds them, the last one named "Grand total". */
export function summaryRows(t: DocumentTotals): { label: string; value: string; strong?: true }[] {
  return totalsRows(t).map((r) => (r.label === 'Total' ? { ...r, label: 'Grand total' } : r));
}

/**
 * The GroNext desks to call about this document: the cards whose category matches an item's
 * (IT desk for a laptop; CE & SDA desk for a TV; both when the invoice has both). Every card when
 * no item's category is known (items not in the catalogue, or a role that does not see it).
 */
export function helpCards(
  cards: readonly TeamCard[],
  categories: readonly (CategoryCode | null | undefined)[],
): TeamCard[] {
  const known = new Set(categories.filter((c): c is CategoryCode => !!c && c !== 'OTHER'));
  if (known.size === 0) return [...cards];
  const hit = cards.filter((c) => c.categories.some((k) => known.has(k)));
  return hit.length > 0 ? hit : [...cards];
}
