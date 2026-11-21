/**
 * What the account screens show, worked out without React so it can be tested in node: which
 * tabs a role has, the ledger's rows in order, the document chips, the Outstanding number cards and the Home account card. The screens
 * only lay these out. Same rules as the web (decision 90).
 */
import {
  can,
  daysBetween,
  dayBefore,
  financialYearStart,
  formatDmy,
  formatDrCr,
  groupByMonth,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  openGroupOf,
  owedItems,
  receiptsOf,
  shortDm,
  shortInr,
  sumMoney,
  toPaise,
  type DocumentStatusFilter,
  type DocumentsSummary,
  type LedgerLine,
  type LedgerStatement,
  type OpenGroup,
  type OpenItem,
  type Outstanding,
  type Role,
} from '@mygronext/shared';

export type Tab = 'home' | 'shop' | 'outstanding' | 'ledger' | 'documents' | 'account';

export const TAB_LABEL: Readonly<Record<Tab, string>> = {
  home: 'Home',
  shop: 'Shop',
  outstanding: 'Outstanding',
  ledger: 'Ledger',
  documents: 'Documents',
  account: 'Account',
};

/**
 * The bottom tabs for a role (Ruling 130): Home · Shop · Outstanding · Ledger · Documents ·
 * Account. Shop with catalogue.view, the ledger only with ledger.view.
 */
export function tabsFor(role: Role): Tab[] {
  return (['home', 'shop', 'outstanding', 'ledger', 'documents', 'account'] as const).filter(
    (x) =>
      (x !== 'ledger' || can(role, 'ledger.view')) && (x !== 'shop' || can(role, 'catalogue.view')),
  );
}

export interface Range {
  from: string;
  to: string;
}

/** This financial year, up to yesterday (the ledger) or today (documents). */
export function thisFinancialYear(today: string, until: 'today' | 'yesterday'): Range {
  const to = until === 'yesterday' ? dayBefore(today) : today;
  return { from: financialYearStart(to), to };
}

/** The ledger's period chips: this FY, this month, last month (all end yesterday at the latest). */
export function ledgerPeriods(today: string): { label: string; range: Range }[] {
  const y = dayBefore(today);
  const monthFrom = `${y.slice(0, 7)}-01`;
  const lastEnd = dayBefore(monthFrom);
  return [
    { label: 'This financial year', range: thisFinancialYear(today, 'yesterday') },
    { label: 'This month', range: { from: monthFrom, to: y } },
    { label: 'Last month', range: { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd } },
  ];
}

/** How many ledger lines a phone shows before "Load more" (Ruling R16). */
export const PHONE_LINES = 25;

export type LedgerRow =
  | { kind: 'opening'; date: string; balance: string }
  | { kind: 'more'; hidden: number }
  | { kind: 'month'; label: string; n: number; debit: string; credit: string }
  | { kind: 'line'; line: LedgerLine }
  | { kind: 'total'; debit: string; credit: string }
  | { kind: 'closing'; date: string; balance: string };

/**
 * Ruling R16: Opening balance first, then the lines (the latest `limit` with "Load more (N
 * earlier)" above them), each month headed with its count and totals, then Total and Closing.
 */
export function ledgerRows(s: LedgerStatement, limit: number | null): LedgerRow[] {
  const hidden = limit === null ? 0 : Math.max(0, s.lines.length - limit);
  const shown = s.lines.slice(hidden);
  const rows: LedgerRow[] = [{ kind: 'opening', date: s.from, balance: s.opening }];
  if (hidden > 0) rows.push({ kind: 'more', hidden });
  for (const g of groupByMonth(shown, (l) => l.date)) {
    const all = s.lines.filter((l) => l.date.slice(0, 7) === g.key);
    rows.push({
      kind: 'month',
      label: g.label,
      n: all.length,
      debit: sumMoney(all.map((l) => l.debit)),
      credit: sumMoney(all.map((l) => l.credit)),
    });
    for (const line of g.rows) rows.push({ kind: 'line', line });
  }
  rows.push({ kind: 'total', debit: s.debit, credit: s.credit });
  rows.push({ kind: 'closing', date: s.to, balance: s.closing });
  return rows;
}

export const DOC_TYPES: readonly { value: 'IN' | 'CN' | 'GR' | null; label: string }[] = [
  { value: null, label: 'All' },
  { value: 'IN', label: 'IN' },
  { value: 'CN', label: 'CN' },
  { value: 'GR', label: 'GR' },
];

export const STATUS_CHIPS: readonly { value: DocumentStatusFilter | null; label: string }[] = [
  { value: null, label: 'Any status' },
  { value: 'paid', label: 'Paid' },
  { value: 'part_paid', label: 'Part paid' },
  { value: 'due', label: 'Due' },
  { value: 'overdue', label: 'Overdue' },
];

/** Status applies to invoices; credit notes and returns are credits, so their chips go. */
export const statusChipsShown = (type: 'IN' | 'CN' | 'GR' | null): boolean =>
  type === null || type === 'IN';

/** Each type chip's count from the period summary (null until it loads). */
export function typeCount(
  sum: DocumentsSummary | undefined,
  type: 'IN' | 'CN' | 'GR' | null,
): number | null {
  if (!sum) return null;
  return type === null
    ? sum.byType.IN.count + sum.byType.CN.count + sum.byType.GR.count
    : sum.byType[type].count;
}

export function statusCount(
  sum: DocumentsSummary | undefined,
  st: DocumentStatusFilter | null,
): number | null {
  return sum && st !== null ? sum.byStatus[st] : null;
}

/** The list path for a filter; the API reads type, from, to and status. */
export function documentsPath(
  type: 'IN' | 'CN' | 'GR' | null,
  range: Range,
  status: DocumentStatusFilter | null,
  cursor?: string,
): string {
  const p = new URLSearchParams();
  if (type) p.set('type', type);
  p.set('from', range.from);
  p.set('to', range.to);
  if (status && statusChipsShown(type)) p.set('status', status);
  if (cursor) p.set('cursor', cursor);
  return `/documents?${p.toString()}`;
}

export const GROUPS: readonly { key: OpenGroup; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'week', label: 'Due in 7 days' },
  { key: 'later', label: 'Due later' },
  { key: 'credit', label: 'Credits to adjust' },
  { key: 'cheque', label: 'Cheques in hand' },
];

/** Open items grouped overdue first; empty groups left out. */
export function openGroups(items: readonly OpenItem[], today: string) {
  return GROUPS.map((g) => ({
    ...g,
    rows: items
      .filter((i) => openGroupOf(i, today) === g.key)
      .sort((a, b) => {
        const ka = g.key === 'cheque' || g.key === 'credit' ? a.postedOn : (a.dueOn ?? '');
        const kb = g.key === 'cheque' || g.key === 'credit' ? b.postedOn : (b.dueOn ?? '');
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      }),
  })).filter((g) => g.rows.length > 0);
}

export interface GlanceCard {
  title: string;
  /** A money string shown short, or a plain count. */
  value: { money: string } | { count: number } | null;
  note: string;
  bad?: boolean;
  to: Tab;
}

/**
 * The money band's number cards on Outstanding (moved from Home, Ruling 127): Overdue, Due in 7
 * days, Last payment (ledger roles), Cheques in hand.
 */
export function glanceCards(
  o: Outstanding,
  lines: readonly LedgerLine[] | undefined,
  mayLedger: boolean,
  today: string,
): GlanceCard[] {
  const owed = owedItems(o.items);
  const overdue = owed.filter((i) => openGroupOf(i, today) === 'overdue');
  const oldest = overdue.reduce(
    (m, i) => Math.max(m, i.dueOn ? daysBetween(i.dueOn, today) : 0),
    0,
  );
  const week = owed.filter((i) => openGroupOf(i, today) === 'week');
  const cheques = o.items.filter((i) => i.kind === 'cheque');
  const last = lines ? receiptsOf(lines, 1)[0] : undefined;
  const cards: GlanceCard[] = [
    {
      title: 'Overdue',
      value: { money: o.overdue },
      bad: toPaise(o.overdue) > 0n,
      note:
        overdue.length === 0
          ? 'nothing overdue'
          : oldest > 90
            ? 'oldest over 90 days'
            : `oldest ${oldest} ${oldest === 1 ? 'day' : 'days'}`,
      to: 'outstanding',
    },
    {
      title: 'Due in 7 days',
      value: { money: o.dueIn7 },
      note:
        week.length > 0 && week[0]?.dueOn
          ? `${week.length} ${week.length === 1 ? 'bill' : 'bills'}, next ${shortDm(week[0].dueOn)}`
          : 'nothing this week',
      to: 'outstanding',
    },
  ];
  if (mayLedger)
    cards.push({
      title: 'Last payment',
      value: last ? { money: last.credit } : null,
      note: last ? `RCT ${shortDm(last.date)}` : lines ? 'none this year' : 'loading',
      to: 'ledger',
    });
  cards.push({
    title: 'Cheques in hand',
    value: { count: cheques.length },
    note: cheques.length > 0 ? shortInr(sumMoney(cheques.map((c) => c.open))) : 'none waiting',
    to: 'outstanding',
  });
  return cards;
}

export interface AccountLine {
  label: string;
  money: string;
  bad?: boolean;
}

/**
 * Home's compact "Your account" card (Ruling 127): the total outstanding (Dr/Cr), and the overdue
 * amount, in red, only when there is any. No ageing, no number cards.
 */
export function accountLines(sum: { outstanding: string; overdue: string }): AccountLine[] {
  const lines: AccountLine[] = [{ label: 'Total outstanding', money: sum.outstanding }];
  if (toPaise(sum.overdue) > 0n) lines.push({ label: 'Overdue', money: sum.overdue, bad: true });
  return lines;
}

/** Ruling 98: the one line each that rolls up what is older than DATA_START. */
export const isRolled = (i: OpenItem): boolean =>
  i.number === OPENING_OPEN_LABEL || i.number === OPENING_CHEQUES_LABEL;

/** An open item's name: "Cheque 004512", or the rolled lines' own label as it is. */
export const openItemLabel = (i: OpenItem): string =>
  i.kind === 'cheque' && !isRolled(i) ? `Cheque ${i.cheque?.number ?? i.number}` : i.number;

/** The date under an open item: the rolled opening line has no due date and reads "Overdue". */
export const openItemWhen = (i: OpenItem): string =>
  i.number === OPENING_OPEN_LABEL
    ? 'Overdue'
    : i.kind === 'cheque' && i.cheque?.date
      ? formatDmy(i.cheque.date)
      : formatDmy(i.postedOn);

/** Ruling 99: the R15 line, only when Outstanding less cheques equals the real ledger figure. */
export const ledgerTieLine = (o: Outstanding, amount: (v: string) => string): string | null =>
  o.tiesToLedger
    ? `Less cheques in hand, already credited in ledger: ${amount(o.chequesInHand)} = Ledger balance ${formatDrCr(o.ledgerBalance)}`
    : null;
