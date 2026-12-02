import { dayBefore, financialYearStart, formatDmy, istToday, windowStart } from './money.js';

/**
 * Statement periods shared by the web's DateRange and the app's period sheet (Ruling 212):
 * the sync window bounds, the default period, the presets and the words for a period that
 * cannot be applied. Moved from apps/web/src/account/DateRange.tsx unchanged.
 */

export interface Range {
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** Last day of a month (m is 1-12). */
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const parts = (d: string) => d.split('-').map(Number) as [number, number, number];
/** A date held inside [lo, hi]. */
export const clampDate = (d: string, lo: string, hi: string): string =>
  d < lo ? lo : d > hi ? hi : d;

/**
 * How far a period may run: up to today (documents), or up to yesterday (owner decision
 * 21-11-2026, made for the ledger; the ledger itself went with Ruling 399).
 */
export type Until = 'today' | 'yesterday';

const lastDay_ = (now: Date, until: Until) =>
  until === 'yesterday' ? dayBefore(istToday(now)) : istToday(now);

/** The sync window: from windowStart (never before DATA_START) to today or yesterday (India time). */
export function rangeBounds(
  now: Date = new Date(),
  until: Until = 'today',
): { min: string; max: string } {
  return { min: windowStart(), max: lastDay_(now, until) };
}

/** Default period: this financial year so far. */
export function thisFinancialYear(now: Date = new Date(), until: Until = 'today'): Range {
  const to = lastDay_(now, until);
  const from = financialYearStart(to);
  return { from: from < windowStart() ? windowStart() : from, to };
}

export function periodPresets(today: string): { label: string; range: Range }[] {
  const [y, m] = parts(today);
  const fy = financialYearStart(today);
  const [fyY] = parts(fy);
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  const qm = m - ((m - 1) % 3); // calendar quarters line up with the financial year's
  return [
    { label: 'This month', range: { from: iso(y, m, 1), to: today } },
    { label: 'Last month', range: { from: iso(py, pm, 1), to: iso(py, pm, lastDay(py, pm)) } },
    { label: 'This quarter', range: { from: iso(y, qm, 1), to: today } },
    { label: 'This financial year', range: { from: fy, to: today } },
    { label: 'Last financial year', range: { from: iso(fyY - 1, 4, 1), to: iso(fyY, 3, 31) } },
  ];
}

/** Why a typed period cannot be applied, or '' when it can (an empty field is checked on Apply). */
export function rangeProblem(
  from: string,
  to: string,
  min: string,
  max: string,
  until: Until = 'today',
): string {
  if ((from && from < min) || (to && to < min)) return `Statement starts ${formatDmy(min)}.`;
  if ((from && from > max) || (to && to > max))
    return `Choose a date up to ${until}, ${formatDmy(max)}.`;
  if (from && to && from > to) return 'Choose a start date on or before the end date.';
  return '';
}

export const rangeLabel = (r: Range) => `${formatDmy(r.from)} – ${formatDmy(r.to)}`;
