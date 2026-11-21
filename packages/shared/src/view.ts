/**
 * Display helpers shared by the web and the app (design 22-11-2026, decision 90): ageing, the
 * "due soon" list, short amounts, month groups and the financial-year tallies. All money is
 * integer paise (bigint), never floats. Nothing here adds data the API did not send.
 */
import type { DocumentStatus, LedgerLine, OpenItem } from './account.js';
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

/** Sum of the credits waiting to be adjusted: negative open documents and cheques in hand. */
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

/** Ledger tallies for a period (cancelled lines left out): what the partner bought and paid. */
export interface LedgerTally {
  /** Invoices (IN) debited. */
  purchases: string;
  /** Credit notes and goods returns (CN + GR) credited. */
  credits: string;
  /** Receipts (RCT) credited. */
  payments: string;
}

export function ledgerTally(lines: readonly LedgerLine[]): LedgerTally {
  let purchases = 0n;
  let credits = 0n;
  let payments = 0n;
  for (const l of lines) {
    if (l.cancelled) continue;
    if (l.code === 'IN') purchases += toPaise(l.debit) - toPaise(l.credit);
    else if (l.code === 'CN' || l.code === 'GR') credits += toPaise(l.credit) - toPaise(l.debit);
    else if (l.code === 'RCT') payments += toPaise(l.credit) - toPaise(l.debit);
  }
  return {
    purchases: fromPaise(purchases),
    credits: fromPaise(credits),
    payments: fromPaise(payments),
  };
}

/** The latest receipts (RCT credits, not cancelled), newest first. */
export function receiptsOf(lines: readonly LedgerLine[], n: number): LedgerLine[] {
  return lines
    .filter((l) => l.code === 'RCT' && !l.cancelled && toPaise(l.credit) > 0n)
    .slice(-n)
    .reverse();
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

/** Counts of ledger lines per document type in a period (cancelled lines left out). */
export function ledgerCounts(lines: readonly LedgerLine[]): Record<'RCT' | 'JE', number> {
  const c = { RCT: 0, JE: 0 };
  for (const l of lines) {
    if (l.cancelled) continue;
    if (l.code === 'RCT') c.RCT += 1;
    else if (l.code === 'JE') c.JE += 1;
  }
  return c;
}
