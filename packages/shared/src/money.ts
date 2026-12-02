const MONEY_RE = /^-?\d+\.\d{2}$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Money arrives as a 2-decimal string; arithmetic is integer paise (bigint), never floats. */
export function toPaise(m: string): bigint {
  if (typeof m !== 'string' || !MONEY_RE.test(m)) {
    throw new TypeError(`invalid money string: ${String(m)}`);
  }
  const neg = m.startsWith('-');
  const [whole = '0', frac = '00'] = (neg ? m.slice(1) : m).split('.');
  const p = BigInt(whole) * 100n + BigInt(frac);
  return neg ? -p : p;
}

export function fromPaise(p: bigint): string {
  const neg = p < 0n;
  const a = neg ? -p : p;
  const frac = (a % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${(a / 100n).toString()}.${frac}`;
}

function indianGroup(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${digits.slice(-3)}`;
}

function absInr(p: bigint): string {
  const a = p < 0n ? -p : p;
  const frac = (a % 100n).toString().padStart(2, '0');
  return `₹${indianGroup((a / 100n).toString())}.${frac}`;
}

/*
 * THE MONEY FORMAT RULE (review P1 point 53; one rule app-wide, web and phone). Formatting only:
 * no computed amount changes. Every figure is in rupees with Indian grouping ("₹24,45,242").
 *  - Exact (`formatInr`, two decimals, "₹24,33,242.00"): document amounts, the Outstanding
 *    total, bill rows and list headers, cart and review totals, the taxable value and GST split.
 *  - Price (`priceInr`, "₹54,990"; "₹54,237.29" when it has paise): a catalogue price. Prices are
 *    whole rupees in SAP, so ".00" is dropped, but real paise are never hidden.
 *  - Tile (`wholeInr`, "₹24,45,242"): a summary tile or card figure: full rupees, rounded half
 *    up to the rupee, no paise. The exact figure stays readable for screen readers.
 *  - Lakhs (`shortInr`, "₹8.11 L"): only the ageing bar's legend.
 */

/** "₹1,23,456.78": absolute value, Indian grouping, two decimals (the exact figure). */
export function formatInr(m: string): string {
  return absInr(toPaise(m));
}

/** "₹24,45,242": absolute value, full rupees rounded half up, no paise (a tile or card figure). */
export function wholeInr(m: string): string {
  const p0 = toPaise(m);
  const p = p0 < 0n ? -p0 : p0;
  return `₹${indianGroup(((p + 50n) / 100n).toString())}`;
}

/** "₹54,990" or "₹54,237.29": a catalogue price; ".00" is dropped, real paise kept. */
export function priceInr(m: string): string {
  return formatInr(m).replace(/\.00$/, '');
}

/** Debit balance "… Dr", credit balance "… Cr", zero without a suffix. */
export function formatDrCr(m: string): string {
  const p = toPaise(m);
  if (p === 0n) return '₹0.00';
  return `${absInr(p)} ${p > 0n ? 'Dr' : 'Cr'}`;
}

function parseIso(d: string): [number, number, number] {
  const x = ISO_RE.exec(d);
  if (!x) throw new TypeError(`invalid ISO date: ${d}`);
  return [Number(x[1]), Number(x[2]), Number(x[3])];
}

/** "2026-10-03" -> "03-10-2026". */
export function formatDmy(isoDate: string): string {
  const [y, m, d] = parseIso(isoDate);
  return `${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}-${y}`;
}

/** Today's ISO date in Asia/Kolkata (UTC+5:30, no DST). */
export function istToday(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The day before an ISO date ("2026-11-21" -> "2026-11-20"). */
export function dayBefore(isoDate: string): string {
  const [y, m, d] = parseIso(isoDate);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** 1 April of the financial year containing the date. */
export function financialYearStart(isoDate: string): string {
  const [y, m] = parseIso(isoDate);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/**
 * Owner decision 20-11-2026: nothing a partner sees is dated before this day (FY 2026-27
 * start). The ONE copy of the date: sync window, API range checks and the web picker use it.
 * Older SAP history reaches partners only as one rolled-up outstanding line. Undo: change this constant and resync.
 */
export const DATA_START = '2026-04-01';

/**
 * Sync window start: fixed at DATA_START (owner decision 20-11-2026; replaces Ruling 78's
 * rolling "previous FY" window, so the rolled opening label always matches).
 */
export function windowStart(): string {
  return DATA_START;
}

/**
 * Review P1 point 39: a GST-inclusive figure split into its taxable value and GST at `pct` per
 * cent. The taxable value is rounded half up to the paisa and the GST is what is left, so the two
 * always add up to the figure exactly (no amount is changed, only shown in two parts).
 */
export function gstSplit(inclGst: string, pct: number): { taxable: string; gst: string } {
  const incl = toPaise(inclGst);
  const hundredths = BigInt(Math.round(pct * 100));
  const den = 10_000n + hundredths;
  const num = (incl < 0n ? -incl : incl) * 10_000n;
  const taxAbs = (num * 2n + den) / (den * 2n);
  const taxable = incl < 0n ? -taxAbs : taxAbs;
  return { taxable: fromPaise(taxable), gst: fromPaise(incl - taxable) };
}

/** "18", "12.5": a GST rate as it is written on a bill. */
export const gstPctText = (pct: number): string =>
  String(Math.round(pct * 100) / 100).replace(/\.0+$/, '');

/** "₹54,237.29 + 18% GST": the line under a product's price (point 39). */
export function gstLine(inclGst: string, pct: number): string {
  return `${formatInr(gstSplit(inclGst, pct).taxable)} + ${gstPctText(pct)}% GST`;
}

/**
 * The cart's or the review's total split (point 39): the taxable values of the lines' totals
 * added up, and GST as the rest of the total. Null unless every priced line has a rate (then the
 * total stays one "incl. GST" figure). `pct` is the one rate when all lines share it.
 */
export function totalGstSplit(
  lines: readonly { lineTotalInclGst: string | null; gstPct: number | null | undefined }[],
  totalInclGst: string,
): { taxable: string; gst: string; pct: number | null } | null {
  const priced = lines.filter((l) => l.lineTotalInclGst !== null);
  if (priced.length === 0) return null;
  let taxable = 0n;
  const rates = new Set<number>();
  for (const l of priced) {
    if (l.gstPct === null || l.gstPct === undefined || !(l.gstPct > 0)) return null;
    rates.add(l.gstPct);
    taxable += toPaise(gstSplit(l.lineTotalInclGst as string, l.gstPct).taxable);
  }
  const total = toPaise(totalInclGst);
  return {
    taxable: fromPaise(taxable),
    gst: fromPaise(total - taxable),
    pct: rates.size === 1 ? [...rates][0]! : null,
  };
}
