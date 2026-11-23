/**
 * What the account screens show, worked out without React so it can be tested in node: which
 * tabs a role has, the ledger's rows in order, the document chips, the Outstanding number cards and the Home account card. The screens
 * only lay these out. Same rules as the web (decision 90).
 */
import {
  can,
  clampDate,
  DOC_SEARCH_RE,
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
  periodPresets,
  rangeProblem,
  receiptsOf,
  shortDm,
  shortInr,
  sumMoney,
  toPaise,
  windowStart,
  type DocumentStatusFilter,
  type DocumentsSummary,
  type LedgerLine,
  type LedgerStatement,
  type OpenGroup,
  type OpenItem,
  type Outstanding,
  type Range,
  type Role,
  type Until,
} from '@mygronext/shared';

/**
 * The bottom tabs (Ruling 348, amends 130; the Amazon India pattern): Home · Shop · Cart · You.
 * The "account" tab is labelled You; Outstanding, Ledger, Documents and Your Orders are pages
 * pushed over it from the You page, not tabs.
 */
export type Tab = 'home' | 'shop' | 'cart' | 'account';

/** The account pages pushed over the You tab (each with a back arrow to You). */
export type YouPage = 'outstanding' | 'ledger' | 'documents';

/** Where a link may go: a tab, or an account page (which opens over the You tab). */
export type Dest = Tab | YouPage;

export const TAB_LABEL: Readonly<Record<Tab, string>> = {
  home: 'Home',
  shop: 'Shop',
  cart: 'Cart',
  account: 'You',
};

export const PAGE_LABEL: Readonly<Record<YouPage, string>> = {
  outstanding: 'Outstanding',
  ledger: 'Ledger',
  documents: 'Documents',
};

/** An account page, or null for a tab. */
export const youPageOf = (d: Dest): YouPage | null =>
  d === 'outstanding' || d === 'ledger' || d === 'documents' ? d : null;

/**
 * The bottom tabs for a role (Ruling 348): Home · Shop · Cart · You. Shop with catalogue.view
 * (as before); Cart only when `cart` (the ordering rule, mayOrder: ordering on and orders.place).
 */
export function tabsFor(role: Role, cart = false): Tab[] {
  return (['home', 'shop', 'cart', 'account'] as const).filter(
    (x) => (x !== 'shop' || can(role, 'catalogue.view')) && (x !== 'cart' || cart),
  );
}

/**
 * The account pages a role may open (Ruling 348): Outstanding and Documents for every role, the
 * ledger only with ledger.view (the rule of the old Ledger tab, Ruling 130).
 */
export function youPagesFor(role: Role): YouPage[] {
  return (['outstanding', 'ledger', 'documents'] as const).filter(
    (x) => x !== 'ledger' || can(role, 'ledger.view'),
  );
}

/** The You page's 2x2 buttons (Ruling 348), in order; a hidden one closes the grid up. */
export type YouButton = 'orders' | YouPage;
export const YOU_BUTTON_LABEL: Readonly<Record<YouButton, string>> = {
  orders: 'Your Orders',
  outstanding: 'Outstanding',
  ledger: 'Ledger',
  documents: 'Documents',
};
export function youButtons(role: Role, orders: boolean): YouButton[] {
  return [...(orders ? (['orders'] as const) : []), ...youPagesFor(role)];
}

/**
 * The ledger row a tap may open (Ruling 349): an invoice, credit note or goods return, for a
 * role that may read a document's detail (documents.pdf). Every other row stays plain.
 */
export const ledgerRowOpens = (line: LedgerLine, mayDetail: boolean): boolean =>
  mayDetail && (line.code === 'IN' || line.code === 'CN' || line.code === 'GR');

/**
 * The documents search that finds a ledger row's document: its type and its number (the list's
 * number search, Ruling 213); null when the number cannot be searched.
 */
export function ledgerDocPath(line: LedgerLine): string | null {
  if (line.code !== 'IN' && line.code !== 'CN' && line.code !== 'GR') return null;
  if (!DOC_SEARCH_RE.test(line.number)) return null;
  const p = new URLSearchParams({ type: line.code, q: line.number });
  return `/documents?${p.toString()}`;
}

/** The one document of the search that is the ledger row's own (same type, same number). */
export function pickLedgerDoc<T extends { code: string; number: string }>(
  items: readonly T[],
  line: LedgerLine,
): T | null {
  const hits = items.filter((x) => x.code === line.code && x.number === line.number);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** What a ledger row says when its document is not in the portal. */
export const LEDGER_DOC_MISSING = 'Details not available for this document';

export type { Range, Until } from '@mygronext/shared';

/**
 * How far a period may run on the phone (Ruling 212): from the sync window start (never before
 * DATA_START) to today (documents) or yesterday (the ledger).
 */
export function periodBounds(today: string, until: Until): { min: string; max: string } {
  return { min: windowStart(), max: until === 'yesterday' ? dayBefore(today) : today };
}

/** This financial year, up to yesterday (the ledger) or today (documents), from the window start. */
export function thisFinancialYear(today: string, until: Until): Range {
  const { min, max } = periodBounds(today, until);
  const from = financialYearStart(max);
  return { from: from < min ? min : from, to: max };
}

/**
 * The period sheet's presets (Ruling 212, as the web's DateRange): This month, Last month, This
 * quarter, This financial year, Last financial year, each held inside the window; a preset wholly
 * before the window start is not offered.
 */
export function periodChoices(today: string, until: Until): { label: string; range: Range }[] {
  const { min, max } = periodBounds(today, until);
  return periodPresets(max)
    .filter((p) => p.range.to >= min)
    .map((p) => ({
      label: p.label,
      range: { from: clampDate(p.range.from, min, max), to: clampDate(p.range.to, min, max) },
    }));
}

/**
 * What a typed date field holds, as the phone's number pad types it: digits only, with the
 * dashes put in (dd-mm-yyyy), at most 8 digits.
 */
export function maskDmy(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter((x) => x !== '').join('-');
}

/** A typed dd-mm-yyyy as yyyy-mm-dd; null while incomplete or not a real day. */
export function parseDmy(text: string): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const iso = `${yyyy}-${mm}-${dd}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * Why the typed period cannot be applied ('' when it can): the web's words (rangeProblem) for a
 * day outside the window or a start after the end, said at once; a field typed in full but not
 * a real day, said at once; an empty or unfinished field only on Apply.
 */
export function typedPeriodProblem(
  from: string,
  to: string,
  today: string,
  until: Until,
  applying: boolean,
): string {
  const { min, max } = periodBounds(today, until);
  const f = parseDmy(from);
  const t_ = parseDmy(to);
  if ((from.length === 10 && !f) || (to.length === 10 && !t_)) return 'Enter dates as dd-mm-yyyy.';
  const p = rangeProblem(f ?? '', t_ ?? '', min, max, until);
  if (p) return p;
  if (applying && (!f || !t_)) return 'Enter both dates.';
  return '';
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

/** A search term the Documents search sends (Ruling 213): empty, or letters, digits, / and -. */
export const docTermOk = (term: string): boolean => term === '' || DOC_SEARCH_RE.test(term);

/** The list path for a filter; the API reads type, from, to, q and status. */
export function documentsPath(
  type: 'IN' | 'CN' | 'GR' | null,
  range: Range,
  status: DocumentStatusFilter | null,
  cursor?: string,
  q = '',
): string {
  const p = new URLSearchParams();
  if (type) p.set('type', type);
  p.set('from', range.from);
  p.set('to', range.to);
  if (q) p.set('q', q);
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
  to: Dest;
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
