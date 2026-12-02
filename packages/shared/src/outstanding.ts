/**
 * Outstanding buckets, ported once from Sales Connect's weekly O/S mail (`weekly_os.summarise`)
 * and shared by the sync worker (credit snapshot) and the API (Outstanding page).
 *
 * Document rows: daysLeft = dueOn - today (a missing due date counts as 0);
 *   daysLeft <= 0 or open < 0 -> overdue; daysLeft < 8 -> due in 7 days; else later.
 * Cheque rows (cheques in hand) -> their own bucket.
 * Then a negative overdue moves into the 7-day bucket, and a negative 7-day bucket into later.
 * total = every bucket (the mail's "ledger"). Money is integer paise, never floats.
 */
import { DATA_START, fromPaise, toPaise } from './money.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-04-01" -> "1-Apr-2026". */
const shortDate = (iso: string): string =>
  `${Number(iso.slice(8, 10))}-${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''}-${iso.slice(0, 4)}`;

/**
 * The one open-item line that carries every document still open from before DATA_START
 * (owner decision 20-11-2026); bucketed as overdue (no due date), dated DATA_START.
 */
export const OPENING_OPEN_LABEL = `Opening balance (before ${shortDate(DATA_START)})`;

/**
 * Ruling 98: every cheque in hand dated before DATA_START, rolled into one line with no number
 * or bank; the cheque total is unchanged.
 */
export const OPENING_CHEQUES_LABEL = `Cheques in hand (before ${shortDate(DATA_START)})`;

export interface BucketItem {
  kind: 'document' | 'cheque';
  /** 2-decimal money string. */
  open: string;
  /** ISO date 'YYYY-MM-DD', or null. */
  dueOn: string | null;
}

export interface OutstandingBuckets {
  overdue: string;
  dueIn7: string;
  dueLater: string;
  chequesInHand: string;
  total: string;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function dayNumber(d: string): number {
  const m = ISO.exec(d);
  if (!m) throw new TypeError(`invalid ISO date: ${d}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
}

export function bucketOpenItems(items: readonly BucketItem[], today: string): OutstandingBuckets {
  const now = dayNumber(today);
  let overdue = 0n;
  let dueIn7 = 0n;
  let dueLater = 0n;
  let cheques = 0n;
  for (const item of items) {
    const open = toPaise(item.open);
    if (item.kind === 'cheque') {
      cheques += open;
      continue;
    }
    const daysLeft = item.dueOn === null ? 0 : dayNumber(item.dueOn) - now;
    if (daysLeft <= 0 || open < 0n) overdue += open;
    else if (daysLeft < 8) dueIn7 += open;
    else dueLater += open;
  }
  if (overdue < 0n) {
    dueIn7 += overdue;
    overdue = 0n;
  }
  if (dueIn7 < 0n) {
    dueLater += dueIn7;
    dueIn7 = 0n;
  }
  return {
    overdue: fromPaise(overdue),
    dueIn7: fromPaise(dueIn7),
    dueLater: fromPaise(dueLater),
    chequesInHand: fromPaise(cheques),
    total: fromPaise(overdue + dueIn7 + dueLater + cheques),
  };
}

/**
 * Ruling R16 (F1): the outstanding total includes cheques in hand, which the ledger has already
 * credited. Total − cheques in hand is the ledger balance as on today.
 */
export function ledgerBalanceOf(b: Pick<OutstandingBuckets, 'total' | 'chequesInHand'>): string {
  return fromPaise(toPaise(b.total) - toPaise(b.chequesInHand));
}
