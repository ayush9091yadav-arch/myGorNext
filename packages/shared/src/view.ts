/**
 * Display helpers shared by the web and the app (design 22-11-2026, decision 90): ageing, the
 * "due soon" list, short amounts, month groups and the financial-year tallies. All money is
 * integer paise (bigint), never floats. Nothing here adds data the API did not send.
 */
import type { DocumentStatus, OpenItem } from './account.js';
import { formatInr, fromPaise, toPaise } from './money.js';

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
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

function dayNumber(d: string): number {
  const m = ISO.exec(d);
  if (!m) throw new TypeError(`invalid ISO date: ${d}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
}

/** Whole days from `a` to `b` (b − a). */
export const daysBetween = (a: string, b: string): number => dayNumber(b) - dayNumber(a);

/** "2026-11-03" -> "2026-11". */
export const monthKey = (iso: string): string => iso.slice(0, 7);
/** "2026-11-03" (or "2026-11") -> "November 2026". */
export const monthLabel = (iso: string): string =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${iso.slice(0, 4)}`;
/** "2026-11-03" -> "03-11" (a short date inside a card). */
export const shortDm = (iso: string): string => `${iso.slice(8, 10)}-${iso.slice(5, 7)}`;
/** First day of the month of an ISO date. */
export const monthStart = (iso: string): string => `${iso.slice(0, 7)}-01`;

/** Sum of 2-decimal money strings, as a 2-decimal string. */
export function sumMoney(values: readonly string[]): string {
  return fromPaise(values.reduce((a, v) => a + toPaise(v), 0n));
}

const LAKH = 100_000_00n; // paise in one lakh
const CRORE = 100n * LAKH;

/** "1.234" style with `dp` decimals from paise ÷ unit, rounded half up. */
function scaled(p: bigint, unit: bigint, dp: number): string {
  const f = 10n ** BigInt(dp);
  const r = (p * f * 2n + unit) / (unit * 2n);
  const whole = r / f;
  const frac = (r % f).toString().padStart(dp, '0');
  return dp === 0 ? whole.toString() : `${whole.toString()}.${frac}`;
}

/**
 * A short amount for small cards and bars: "₹8.05 L" from a lakh, "₹1.20 crore" from a crore
 * (spelt out, so it is never read as "Cr" for credit), the full figure below a lakh without
 * paise ("₹45,000"). The sign is dropped; callers say Dr/Cr in words when it matters.
 */
export function shortInr(m: string): string {
  const p0 = toPaise(m);
  const p = p0 < 0n ? -p0 : p0;
  if (p >= CRORE) return `₹${scaled(p, CRORE, 2)} crore`;
  if (p >= LAKH) return `₹${scaled(p, LAKH, 2)} L`;
  return formatInr(fromPaise(((p + 50n) / 100n) * 100n)).replace(/\.00$/, '');
}

/** The ageing buckets of the open invoices (positive open amounts only). */
export interface Ageing {
  notDue: string;
  d1to30: string;
  d31to60: string;
  d61to90: string;
  d90plus: string;
  /** Sum of the five buckets. */
  total: string;
}

export const AGEING_KEYS = ['notDue', 'd1to30', 'd31to60', 'd61to90', 'd90plus'] as const;
export type AgeingKey = (typeof AGEING_KEYS)[number];
export const AGEING_LABEL: Readonly<Record<AgeingKey, string>> = {
  notDue: 'Not due',
  d1to30: '1–30 days',
  d31to60: '31–60 days',
  d61to90: '61–90 days',
  d90plus: 'Over 90 days',
};

/**
 * Ageing of what is owed: each open document with a positive balance, by days past its due
 * date (due today counts in 1–30, as Outstanding counts it overdue). A row without a due date
 * (the rolled-up opening line, before DATA_START) is over 90 days. Credits and cheques are left
 * out: they are shown on their own.
 */
export function ageingOf(items: readonly OpenItem[], today: string): Ageing {
  const b = { notDue: 0n, d1to30: 0n, d31to60: 0n, d61to90: 0n, d90plus: 0n };
  for (const i of items) {
    if (i.kind !== 'document') continue;
    const open = toPaise(i.open);
    if (open <= 0n) continue;
    if (i.dueOn === null) {
      b.d90plus += open;
      continue;
    }
    const late = daysBetween(i.dueOn, today);
    if (late < 0) b.notDue += open;
    else if (late <= 30) b.d1to30 += open;
    else if (late <= 60) b.d31to60 += open;
    else if (late <= 90) b.d61to90 += open;
    else b.d90plus += open;
  }
  const total = b.notDue + b.d1to30 + b.d31to60 + b.d61to90 + b.d90plus;
  return {
    notDue: fromPaise(b.notDue),
    d1to30: fromPaise(b.d1to30),
    d31to60: fromPaise(b.d31to60),
    d61to90: fromPaise(b.d61to90),
    d90plus: fromPaise(b.d90plus),
    total: fromPaise(total),
  };
}

/** Sum of the credits waiting to be adjusted: the negative open documents (a receipt or CN not
 * yet set against a bill). Cheques in hand are not credits (their balance is positive). */
export function creditsOf(items: readonly OpenItem[]): string {
  return fromPaise(
    items.reduce((a, i) => {
      const p = toPaise(i.open);
      return p < 0n ? a + p : a;
    }, 0n),
  );
}

/** Open documents still owed (positive balance), oldest due date first (no due date first). */
export function owedItems(items: readonly OpenItem[]): OpenItem[] {
  return items
    .filter((i) => i.kind === 'document' && toPaise(i.open) > 0n)
    .sort((a, b) => {
      if (a.dueOn === b.dueOn) return a.postedOn < b.postedOn ? -1 : 1;
      if (a.dueOn === null) return -1;
      if (b.dueOn === null) return 1;
      return a.dueOn < b.dueOn ? -1 : 1;
    });
}

/** Where an open document sits, by the Outstanding rule (Ruling 77). */
export type OpenGroup = 'overdue' | 'week' | 'later' | 'credit' | 'cheque';

export function openGroupOf(i: OpenItem, today: string): OpenGroup {
  if (i.kind === 'cheque') return 'cheque';
  if (toPaise(i.open) < 0n) return 'credit';
  const left = i.dueOn === null ? 0 : daysBetween(today, i.dueOn);
  if (left <= 0) return 'overdue';
  if (left < 8) return 'week';
  return 'later';
}

/**
 * Review P0 point 51: one rule for every Outstanding figure. Each group is summed from its own
 * open items (gross: a credit is never hidden inside Overdue), and the credits waiting to be
 * adjusted are their own line, so the parts always add up to the total the API sends (the
 * SAP/Sales Connect figure, which nets the credits):
 * overdue + week + later + credits + cheques = total. The computation from the source data is
 * unchanged (bucketOpenItems); this only splits the same open items.
 */
export interface OpenSplit {
  overdue: string;
  week: string;
  later: string;
  /** Zero or negative: the credits to adjust. */
  credits: string;
  cheques: string;
  total: string;
}

export function openSplit(items: readonly OpenItem[], today: string): OpenSplit {
  const sum: Record<OpenGroup, bigint> = {
    overdue: 0n,
    week: 0n,
    later: 0n,
    credit: 0n,
    cheque: 0n,
  };
  for (const i of items) sum[openGroupOf(i, today)] += toPaise(i.open);
  const total = sum.overdue + sum.week + sum.later + sum.credit + sum.cheque;
  return {
    overdue: fromPaise(sum.overdue),
    week: fromPaise(sum.week),
    later: fromPaise(sum.later),
    credits: fromPaise(sum.credit),
    cheques: fromPaise(sum.cheque),
    total: fromPaise(total),
  };
}

/** The documents due within 7 days (not yet overdue), soonest first. */
export function dueThisWeek(items: readonly OpenItem[], today: string): OpenItem[] {
  return owedItems(items).filter((i) => openGroupOf(i, today) === 'week');
}

/** The badge a document or open item carries. */
export type BadgeTone = 'overdue' | 'soon' | 'paid' | 'part' | 'credit' | 'neutral';
export interface Badge {
  tone: BadgeTone;
  text: string;
}

/** "Overdue 12 d" / "Due today" / "Due in 3 d" / "Due 02-12" for an owed open item. */
export function dueBadge(dueOn: string | null, today: string): Badge {
  if (dueOn === null) return { tone: 'overdue', text: 'Overdue' };
  const left = daysBetween(today, dueOn);
  if (left < 0) return { tone: 'overdue', text: `Overdue ${-left} d` };
  if (left === 0) return { tone: 'overdue', text: 'Due today' };
  if (left < 8) return { tone: 'soon', text: `Due in ${left} d` };
  return { tone: 'neutral', text: `Due ${shortDm(dueOn)}` };
}

/** The badge for a document row's server status (decision 90). */
export function statusBadge(status: DocumentStatus, dueOn: string | null, today: string): Badge {
  switch (status) {
    case 'paid':
      return { tone: 'paid', text: 'Paid' };
    case 'part_paid':
      return { tone: 'part', text: 'Part paid' };
    case 'credit':
      return { tone: 'credit', text: 'Credit' };
    case 'cancelled':
      return { tone: 'neutral', text: 'Cancelled' };
    case 'overdue':
      return dueBadge(dueOn, today).tone === 'overdue'
        ? dueBadge(dueOn, today)
        : { tone: 'overdue', text: 'Overdue' };
    case 'due':
      return dueBadge(dueOn, today);
  }
}

/** Lines grouped by month, in the order given, with each month's debit and credit totals. */
export interface MonthGroup<T> {
  key: string;
  label: string;
  rows: T[];
}

export function groupByMonth<T>(rows: readonly T[], dateOf: (r: T) => string): MonthGroup<T>[] {
  const out: MonthGroup<T>[] = [];
  for (const r of rows) {
    const key = monthKey(dateOf(r));
    const last = out.at(-1);
    if (last && last.key === key) last.rows.push(r);
    else out.push({ key, label: monthLabel(key), rows: [r] });
  }
  return out;
}
