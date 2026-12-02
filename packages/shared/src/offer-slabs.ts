import { rupees, validText } from './catalogue-view.js';
import { formatDmy } from './money.js';
import type { Offer, OfferBenefit } from './offers.js';
import { SHARE_ORIGIN } from './product-share.js';

/**
 * Review P1 point 42: a brand offer's bill slabs as tables. A brand sends one line per bank group,
 * product set and bill slab ("₹4,000 cashback on Bank cashback / On bills of ₹89,999 or more",
 * 24 times); here the lines that differ only by their slab and product set become one table per
 * bank group: a row per bill slab, a column per product set, the cell the cashback. Display
 * only: every figure is the line's own; nothing is added up, and never a price after cashback.
 */
export interface SlabTable {
  /** The bank group's own words (the line's card label), or "Cashback" without one. */
  title: string;
  /** "Banks: …" when the lines name them. */
  banks: string | null;
  /** "Up to ₹…" when the lines carry a cap. */
  cap: string | null;
  /** "Till 30-11-2026" when the lines carry their own end date. */
  till: string | null;
  /** One column per product set ("HP Laptop", "12 products"); one column when all agree. */
  columns: string[];
  /** Bill slabs, smallest first: "₹89,999 or more" and one cell per column ("—" for none). */
  rows: { bill: string; cells: string[] }[];
}

/** What is left as plain cards, and the tables. */
export interface OfferGives {
  tables: SlabTable[];
  /** The other lines, in their order, as before. */
  lines: OfferBenefit[];
}

const positive = (m: string | null): boolean => m !== null && Number(m) > 0;

/** A line that only says "₹X cashback on bills of ₹Y or more" (for a bank group and product set). */
function slabOf(l: OfferBenefit): { cash: string; bill: string } | null {
  if (!positive(l.minBill)) return null;
  if (positive(l.upiCashback) || (l.cardCashbackPct ?? 0) > 0) return null;
  if (l.emiType !== null || l.benefitText) return null;
  const card = positive(l.cardCashback);
  const slab = positive(l.slabCashback);
  if (!card && !slab) return null;
  // brands often send the same figure as both the card and the slab cashback: one figure
  if (card && slab && Number(l.cardCashback) !== Number(l.slabCashback)) return null;
  return { cash: (card ? l.cardCashback : l.slabCashback)!, bill: l.minBill! };
}

/** "HP Laptop", "3 products", "Every product": the product set a line applies to. */
function setLabel(l: OfferBenefit, brand: string): string {
  return l.appliesTo.kind === 'group'
    ? `${brand} ${l.appliesTo.group.name}`
    : l.appliesTo.kind === 'items'
      ? `${l.appliesTo.count} ${l.appliesTo.count === 1 ? 'product' : 'products'}`
      : `Every ${brand} product`;
}

/**
 * The offer's lines as slab tables (a bank group with two lines or more) and the rest as before.
 * A bank group is the lines' card label, banks and cap together.
 */
export function offerGives(o: Pick<Offer, 'lines' | 'brand'>): OfferGives {
  const groups = new Map<string, { lines: OfferBenefit[]; at: number }>();
  o.lines.forEach((l, at) => {
    if (!slabOf(l)) return;
    const key = JSON.stringify([
      l.cardLabel ?? '',
      l.banks ?? '',
      l.maxAmount ?? '',
      l.validTo ?? '',
    ]);
    const g = groups.get(key) ?? { lines: [], at };
    g.lines.push(l);
    groups.set(key, g);
  });
  const tabled = new Set<OfferBenefit>();
  const tables: SlabTable[] = [];
  for (const g of [...groups.values()].sort((a, b) => a.at - b.at)) {
    if (g.lines.length < 2) continue;
    const first = g.lines[0]!;
    const sets = [...new Set(g.lines.map((l) => setLabel(l, o.brand.name)))];
    const bills = [...new Set(g.lines.map((l) => Number(slabOf(l)!.bill)))].sort((a, b) => a - b);
    const cell = (bill: number, set: string): string[] =>
      g.lines
        .filter((l) => Number(slabOf(l)!.bill) === bill && setLabel(l, o.brand.name) === set)
        .map((l) => `${rupees(slabOf(l)!.cash)} cashback`);
    // two lines for the same slab and product set: not a table, the lines stay as they are
    if (bills.some((b) => sets.some((s) => cell(b, s).length > 1))) continue;
    const billText = (b: number) =>
      slabOf(g.lines.find((l) => Number(slabOf(l)!.bill) === b)!)!.bill;
    let rows = bills.map((b) => ({
      bill: `${rupees(billText(b))} or more`,
      cells: sets.map((s) => cell(b, s)[0] ?? '—'),
    }));
    let columns = sets;
    // every product set gives the same at every slab: one column
    if (sets.length > 1 && rows.every((r) => r.cells.every((c) => c === r.cells[0]))) {
      rows = rows.map((r) => ({ bill: r.bill, cells: [r.cells[0]!] }));
      columns = [sets.join(', ')];
    }
    for (const l of g.lines) tabled.add(l);
    tables.push({
      title: first.cardLabel ?? 'Cashback',
      banks: first.banks ? `Banks: ${first.banks}` : null,
      cap: positive(first.maxAmount) ? `Up to ${rupees(first.maxAmount!)}` : null,
      till: first.validTo ? `Till ${formatDmy(first.validTo)}` : null,
      columns,
      rows,
    });
  }
  return { tables, lines: o.lines.filter((l) => !tabled.has(l)) };
}

/** An offer's link: the web app's own offer route (a dealer signs in and lands on it). */
export const offerShareUrl = (id: string): string => `${SHARE_ORIGIN}/#offer/${id}`;

/**
 * Review P1 point 42: what Share sends for a customer offer: the brand and title, the headline,
 * the dates and the link. The offer's own words only: never a price, a price after cashback or
 * stock.
 */
export function offerShare(
  o: Pick<Offer, 'id' | 'title' | 'headline' | 'brand' | 'validFrom' | 'validTo'>,
): { title: string; text: string; url: string } {
  const title = `${o.brand.name}: ${o.title.trim()}`;
  const text = [title, o.headline.trim(), validText(o.validFrom, o.validTo), offerShareUrl(o.id)]
    .filter((l) => l !== '')
    .join('\n');
  return { title, text, url: offerShareUrl(o.id) };
}
