/**
 * Pure builder: one partner card's SAP rows (ACCOUNT_QUERIES output) -> the dataset the sync
 * writes into dealer.account / ledger_line / open_item / document.
 *
 * Port of Sales Connect's `ledger.build_ledger` and `weekly_os.summarise`, with Ruling 76:
 * narration comes only from structured fields (codes, numbers, ODSC bank codes, dates); no SAP
 * memo, comment, remark, contra name or Ref2 ever reaches the dataset. Money is integer paise
 * (bigint), rounded half away from zero as SQL Server's NUMERIC(15,2) does, and leaves as
 * 2-decimal strings. No ids are generated here (open_item ids are the writer's job).
 */
import {
  bucketOpenItems,
  EWAY_BILL_NUMBER,
  formatDmy,
  fromPaise,
  LR_NUMBER,
  ledgerBalanceOf,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  SHIP_TO_MAX_LINES,
  TRANSPORTER_NAME,
  VEHICLE_NUMBER,
} from '@mygronext/shared';
import type { DocType } from '@mygronext/shared';
import type { SapAccountRows, SapLineRow, SapOpenItemRow } from './queries.js';

export interface AccountRow {
  cardName: string;
  gstin: string | null;
  windowStart: string;
  opening: string;
  sapBalance: string;
  /** Opening + every line dated up to IST today (Ruling 99): excludes post-dated lines. */
  ledgerToday: string;
}

export interface LineRow {
  seq: number;
  postedOn: string;
  code: DocType | null;
  number: string;
  narration: string;
  debit: string;
  credit: string;
  balance: string;
  cancelled: boolean;
}

export interface OpenRow {
  seq: number;
  kind: 'document' | 'cheque';
  code: DocType | null;
  number: string;
  postedOn: string;
  dueOn: string | null;
  amount: string;
  open: string;
  chequeNumber: string | null;
  chequeBank: string | null;
  chequeDate: string | null;
}

export interface DocRow {
  sapType: 13 | 14;
  docEntry: number;
  code: 'IN' | 'CN' | 'GR';
  number: string;
  docDate: string;
  dueOn: string | null;
  total: string;
  cancelled: boolean;
  /** Invoices only (Ruling 93): an allow-listed LR number, else null. */
  lrNumber: string | null;
  /** Invoices only: the LR date, dropped when it is before the invoice date. */
  lrDate: string | null;
  /** Ruling 345, invoices only: a registered transporter's name (a VT card), else null. */
  transporter: string | null;
  /** U_Trnsport = SELF: GroNext's own vehicle took the goods. */
  ownVehicle: boolean;
  vehicleNumber: string | null;
  ewayBillNumber: string | null;
  /** The e-way bill date, dropped when it is before the invoice date. */
  ewayBillDate: string | null;
  /** Ruling 346: SAP's totals; null when the source holds none (a fixture written before 346). */
  totals: DocTotals | null;
  /** Ruling 351: the CRD1 ship-to address name the document names (1-50 characters), else null. */
  shipToName: string | null;
}

/** A document's totals (Ruling 346), 2-decimal strings. */
export interface DocTotals {
  /** Σ of the lines' taxable values. */
  taxable: string;
  /** The header discount (DiscSum). */
  discount: string;
  /** Freight and other charges on the document (TotalExpns). */
  otherCharges: string;
  cgst: string;
  sgst: string;
  igst: string;
  /** SAP's RoundDif plus any paise its per-line tax rounding leaves: the rows add up to DocTotal. */
  roundOff: string;
}

/** One product line of a document (Ruling 346). */
export interface DocLineRow {
  sapType: 13 | 14;
  docEntry: number;
  lineNo: number;
  itemCode: string | null;
  itemName: string;
  /** Up to 3 decimals, e.g. "2.000". */
  quantity: string;
  rate: string;
  discountPct: string;
  taxable: string;
  gstPct: string;
  gstAmount: string;
  lineTotal: string;
}

/**
 * Ruling 345: the dispatch details of an invoice header, each kept only when it is a checked
 * reference. The transporter is the VT card's name (never U_DeliveryMode, which is typed text
 * that holds people's names); runs of spaces are folded.
 */
export function dispatchOf(
  d: SapAccountRows['documents'][number],
): Pick<
  DocRow,
  'transporter' | 'ownVehicle' | 'vehicleNumber' | 'ewayBillNumber' | 'ewayBillDate'
> {
  if (d.ObjType !== 13)
    return {
      transporter: null,
      ownVehicle: false,
      vehicleNumber: null,
      ewayBillNumber: null,
      ewayBillDate: null,
    };
  const code = text(d.Trnsport).toUpperCase();
  const name = text(d.TrnsportName).replace(/\s+/g, ' ');
  const vehicle = text(d.Vehicle).toUpperCase().replace(/[\s-]/g, '');
  const ewb = text(d.EWayBillNo).replace(/\s/g, '');
  const ewbDate = d.EWayBillDate ?? null;
  return {
    transporter: code.startsWith('VT') && TRANSPORTER_NAME.test(name) ? name : null,
    ownVehicle: code === 'SELF',
    vehicleNumber: VEHICLE_NUMBER.test(vehicle) ? vehicle : null,
    ewayBillNumber: EWAY_BILL_NUMBER.test(ewb) ? ewb : null,
    ewayBillDate: ewbDate !== null && ewbDate >= d.DocDate ? ewbDate : null,
  };
}

/** An item the firm was invoiced for (Bought before, decision 109). */
export interface BoughtRow {
  itemCode: string;
  lastOn: string;
}

/** A SAP ship-to address (plan 13, Ruling 247). */
export interface ShipToRow {
  sapAddress: string;
  lines: string[];
  isDefault: boolean;
}

export interface FirmDataset {
  account: AccountRow;
  lines: LineRow[];
  openItems: OpenRow[];
  documents: DocRow[];
  /** Ruling 346: the documents' product lines (only lines of a kept document). */
  documentLines: DocLineRow[];
  /** Distinct item codes from live invoices in the window, newest purchase first. */
  boughtItems: BoughtRow[];
  /** SAP ship-to addresses (CRD1 'S'), by name; at most one default. */
  shipTo: ShipToRow[];
  /** opening + Σ(debit − credit) of every line must equal SAP's all-time balance. */
  check: { ok: boolean; expected: string; got: string };
  /**
   * Ruling 99: open items less cheques in hand against the ledger up to today. Informational:
   * a gap (a post-dated receipt can make a real one) never blocks publishing.
   */
  osCheck: { ok: boolean; outstandingLessCheques: string; ledgerToday: string };
}

/** The card must never be synced: missing, not a customer, or an internal group (109/110). */
export class RefusedFirm extends Error {
  constructor(readonly reason: 'missing' | 'not_customer' | 'internal_group' | 'card_mismatch') {
    super(`firm refused: ${reason}`);
    this.name = 'RefusedFirm';
  }
}

const INTERNAL_GROUPS = new Set([109, 110]);
const SAP_DECIMAL = /^(-)?(\d*)(?:\.(\d*))?$/;
const DIGITS = /^\d+$/;
const TRANSFER_REF = /^[A-Za-z0-9]{6,22}$/;
/**
 * The GSTIN shape (state, PAN, entity, 'Z', check). Staff type values like NA, URP or '-' for
 * unregistered customers; only a GSTIN-shaped value counts, anything else is stored as null so
 * the PDF in-file check can never match on junk (security review I1, Ruling 75).
 */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The GSTIN, trimmed and upper-cased, or null when the value is not GSTIN-shaped. */
export function gstinOrNull(v: string | null | undefined): string | null {
  const g = (v ?? '').trim().toUpperCase();
  return GSTIN.test(g) ? g : null;
}
const SEP = ' · ';

/** SAP decimal string ('1234.505000', '-10.00', '0') -> paise, rounded half away from zero. */
export function sapPaise(value: string): bigint {
  const m = typeof value === 'string' ? SAP_DECIMAL.exec(value.trim()) : null;
  const whole = m?.[2] ?? '';
  const frac = m?.[3] ?? '';
  if (!m || (whole === '' && frac === '')) throw new TypeError('invalid SAP money value');
  const digits = (frac + '000').slice(0, 3);
  let p = BigInt(whole || '0') * 100n + BigInt(digits.slice(0, 2));
  const rest = frac.slice(2);
  if (rest !== '' && rest[0]! >= '5') p += 1n;
  return m[1] && p !== 0n ? -p : p;
}

const money = (v: string | null | undefined): bigint => (v == null ? 0n : sapPaise(v));
const text = (v: string | null | undefined): string => (v ?? '').trim();

function one<T>(rows: T[], name: string): T {
  const [row] = rows;
  if (rows.length !== 1 || row === undefined) throw new Error(`expected one ${name} row`);
  return row;
}

const LINE_CODES: Readonly<Record<number, DocType>> = {
  13: 'IN',
  14: 'CN',
  24: 'RCT',
  30: 'JE',
  46: 'PS',
  203: 'DT',
};
const LINE_WORDS: Readonly<Record<number, string>> = {
  13: 'Sales invoice',
  14: 'Credit note',
  24: 'Receipt',
  30: 'Journal entry',
  46: 'Outgoing payment',
  203: 'Down payment',
};
const OPEN_CODES: Readonly<Record<string, DocType>> = {
  'A/R INVOICE': 'IN',
  'A/R CREDIT MEMO': 'CN',
  'INCOMING PAYMENT': 'RCT',
  'JOURNAL ENTRY': 'JE',
  'OUTGOING PAYMENT': 'PS',
  'A/R DOWN PAYMENT': 'DT',
};

/** A cheque number is shown only when it is digits (CheckNum may arrive as a number). */
function chequeDigits(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return DIGITS.test(s) ? s : null;
}

function checkParty(
  rows: SapAccountRows,
  cardCode: string,
): { cardName: string; gstin: string | null } {
  const [party] = rows.party;
  if (rows.party.length !== 1 || party === undefined) throw new RefusedFirm('missing');
  if (party.CardCode !== cardCode) throw new RefusedFirm('card_mismatch');
  if (party.CardType !== 'C') throw new RefusedFirm('not_customer');
  if (INTERNAL_GROUPS.has(Number(party.GroupCode))) throw new RefusedFirm('internal_group');
  return { cardName: text(party.CardName), gstin: gstinOrNull(party.GSTRegnNo) };
}

function buildLines(rows: SapAccountRows, opening: bigint): { lines: LineRow[]; closing: bigint } {
  const banks = new Set(rows.banks.map((b) => text(b.BankCode)));
  const returns = new Set(rows.returns.map((r) => r.TransId));
  const jeNumber = new Map(rows.jeNumbers.map((r) => [r.TransId, r.Number]));
  const receipts = new Map(rows.receipts.map((r) => [r.DocEntry, r]));

  const bases = new Map<number, Set<number>>();
  for (const b of rows.bases) {
    const set = bases.get(b.DocEntry) ?? new Set<number>();
    set.add(b.DocNum);
    bases.set(b.DocEntry, set);
  }

  // (TransType, DocEntry | TransId) -> the number it cancels / is cancelled by.
  const key = (t: number, id: number): string => `${t}:${id}`;
  const cancelOf = new Map<string, number>();
  const cancelledBy = new Map<string, number>();
  for (const r of rows.cancelOf) cancelOf.set(key(r.ObjType, r.DocEntry), r.DocNum);
  for (const r of rows.cancelledBy) cancelledBy.set(key(r.ObjType, r.DocEntry), r.DocNum);
  // jeReversals may name non-JE transactions; they only ever key JE (30) lines.
  for (const r of rows.jeReversals) {
    cancelOf.set(key(30, r.TransId), r.OrigNumber);
    const by = jeNumber.get(r.TransId);
    if (by !== undefined) cancelledBy.set(key(30, r.StornoToTr), by);
  }

  const receiptParts = (entry: number, lineDate: string): string[] => {
    const receipt = receipts.get(entry);
    if (!receipt) return [];
    const parts: string[] = [];
    for (const c of rows.cheques) {
      if (c.DocNum !== entry) continue;
      const digits = chequeDigits(c.CheckNum);
      parts.push(digits ? `Cheque ${digits}` : 'Cheque');
      const bank = text(c.BankCode);
      if (bank && banks.has(bank)) parts.push(bank);
      if (c.DueDate && c.DueDate !== lineDate) parts.push(formatDmy(c.DueDate));
    }
    if (money(receipt.TrsfrSum) !== 0n) {
      parts.push('Bank transfer');
      const ref = text(receipt.TrsfrRef);
      if (TRANSFER_REF.test(ref)) parts.push(ref);
    }
    if (money(receipt.CashSum) !== 0n) parts.push('Cash');
    return parts;
  };

  const lines: LineRow[] = [];
  let balance = opening;
  rows.lines.forEach((row: SapLineRow, i) => {
    const debit = money(row.Debit);
    const credit = money(row.Credit);
    balance += debit - credit;
    const t = row.TransType;
    const isReturn = t === 14 && returns.has(row.TransId);
    const code: DocType | null = isReturn ? 'GR' : (LINE_CODES[t] ?? null);
    const entry = t === 30 ? row.TransId : (row.CreatedBy ?? row.TransId);
    const k = key(t, entry);
    const baseRef = text(row.BaseRef);
    const number = t === 30 ? String(jeNumber.get(row.TransId) ?? baseRef) : baseRef;

    let narration = isReturn ? 'Goods return' : (LINE_WORDS[t] ?? 'Adjustment');
    if (t === 14) {
      const invoices = [...(bases.get(entry) ?? [])].sort((a, b) => a - b);
      if (invoices.length > 0) narration += `${SEP}Against IN ${invoices.join(', ')}`;
    }
    const receiptReversal = t === 24 && row.StornoToTr !== null;
    if (t === 24 && !receiptReversal)
      narration = [narration, ...receiptParts(entry, row.RefDate)].join(SEP);

    let cancelled = false;
    const of = cancelOf.get(k);
    const by = cancelledBy.get(k);
    if (of !== undefined) {
      narration = `${t === 30 ? 'Reversal' : 'Cancellation'} of ${code ?? ''} ${of}`;
      cancelled = true;
    } else if (receiptReversal) {
      narration = `Cancellation of RCT ${baseRef}`;
      cancelled = true;
    } else if (by !== undefined) {
      narration += `${SEP}${t === 30 ? 'Reversed' : 'Cancelled'} by ${code ?? ''} ${by}`;
      cancelled = true;
    } else if (t === 24 && receipts.get(entry)?.Canceled === 'Y') {
      narration += `${SEP}Cancelled`;
      cancelled = true;
    }

    lines.push({
      seq: i + 1,
      postedOn: row.RefDate,
      code,
      number,
      narration,
      debit: fromPaise(debit),
      credit: fromPaise(credit),
      balance: fromPaise(balance),
      cancelled,
    });
  });
  return { lines, closing: balance };
}

function buildOpenItems(rows: SapAccountRows, windowStart: string): OpenRow[] {
  const banks = new Set(rows.banks.map((b) => text(b.BankCode)));
  // Credit notes posted to a Sales Return account read as GR here too, as in the ledger and
  // the documents list (matched by number among the window's credit notes).
  const returns = new Set(rows.returns.map((r) => r.TransId));
  const returnNumbers = new Set(
    rows.documents
      .filter((d) => d.ObjType === 14 && d.TransId !== null && returns.has(d.TransId))
      .map((d) => String(d.DocNum)),
  );
  const documents: Omit<OpenRow, 'seq'>[] = [];
  const cheques = new Map<string, { first: SapOpenItemRow; open: bigint; posted: string | null }>();

  for (const r of rows.openItems) {
    if (r.Tab === 1) {
      const billTo = money(r.BillTo);
      if (!r.PostingDate) throw new Error('open item without a posting date');
      const code = OPEN_CODES[text(r.DocType)] ?? null;
      documents.push({
        kind: 'document',
        code: code === 'CN' && returnNumbers.has(text(r.BillNo)) ? 'GR' : code,
        number: text(r.BillNo),
        postedOn: r.PostingDate,
        dueOn: r.DueDate,
        // weekly_os: a credit note / payment shows its credit.
        amount: fromPaise(billTo !== 0n ? billTo : -money(r.Credit)),
        open: fromPaise(money(r.OS)),
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      });
    } else if (r.Tab === 2) {
      // weekly_os: one entry per cheque number; the cheques bucket sums every applied row.
      const id = String(r.CheckNum);
      const seen = cheques.get(id);
      if (seen) {
        seen.open += money(r.OS);
        if (r.PostingDate && (!seen.posted || r.PostingDate < seen.posted))
          seen.posted = r.PostingDate;
      } else {
        cheques.set(id, { first: r, open: money(r.OS), posted: r.PostingDate });
      }
    }
  }

  const allCheques: Omit<OpenRow, 'seq'>[] = [...cheques.values()].map(
    ({ first, open, posted }) => {
      const postedOn = posted ?? first.CheckDate;
      if (!postedOn) throw new Error('cheque in hand without a date');
      const digits = chequeDigits(first.CheckNum);
      const bank = text(first.BankCode);
      return {
        kind: 'cheque',
        code: null,
        number: digits ?? '',
        postedOn,
        dueOn: null,
        amount: fromPaise(money(first.CheckAmt)),
        open: fromPaise(open),
        chequeNumber: digits,
        chequeBank: bank && banks.has(bank) ? bank : null,
        chequeDate: first.CheckDate,
      };
    },
  );

  // Owner decision 20-11-2026: documents still open from before the window (DATA_START) are
  // not listed one by one; their open amounts are one line, dated the window start, with no
  // due date (so it buckets as overdue). The total is unchanged.
  // Ruling 98: a roll that sums to zero is not stored (it would read as a ₹0 line).
  const roll = (
    kind: OpenRow['kind'],
    number: string,
    older: Omit<OpenRow, 'seq'>[],
  ): Omit<OpenRow, 'seq'>[] => {
    const paise = older.reduce((a, d) => a + sapPaise(d.open), 0n);
    if (paise === 0n) return [];
    const sum = fromPaise(paise);
    return [
      {
        kind,
        code: null,
        number,
        postedOn: windowStart,
        dueOn: null,
        amount: sum,
        open: sum,
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      },
    ];
  };
  const listed = [
    ...roll(
      'document',
      OPENING_OPEN_LABEL,
      documents.filter((d) => d.postedOn < windowStart),
    ),
    ...documents.filter((d) => d.postedOn >= windowStart),
  ];
  // Ruling 98: cheques in hand from before the window are one line too, with no number, bank
  // or cheque date; the cheque total is unchanged.
  const chequeRows = [
    ...roll(
      'cheque',
      OPENING_CHEQUES_LABEL,
      allCheques.filter((c) => c.postedOn < windowStart),
    ),
    ...allCheques.filter((c) => c.postedOn >= windowStart),
  ];
  return [...listed, ...chequeRows].map((r, i) => ({ seq: i + 1, ...r }));
}

const ITEM_CODE = /^[A-Za-z0-9_./-]{1,50}$/;
const QTY = /^-?\d{1,11}(\.\d{1,3})?$/;
const PCT = /^-?\d{1,4}(\.\d{1,2})?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** "2.000000" -> "2.000"; anything not a plain decimal is refused. */
function qty(v: string): string {
  const t = v.trim();
  if (!QTY.test(t.replace(/(\.\d{3})\d*$/, '$1'))) throw new TypeError('invalid quantity');
  const [w, f = ''] = t.split('.');
  return `${w}.${(f + '000').slice(0, 3)}`;
}

/** A percentage as a 2-decimal string. */
function pct(v: string): string {
  const p = fromPaise(sapPaise(v));
  if (!PCT.test(p)) throw new TypeError('invalid percentage');
  return p;
}

/**
 * Ruling 537: a line's discount as shown to the store, 0 to 100 only. A real discount never falls
 * outside that range; a value that does is SAP arithmetic on a meaningless list price (see the
 * service lines below), so it reads 0.00 and one odd line never stops the store's whole account.
 * A value that is not a number at all is still refused.
 */
function discountPct(v: string): string {
  const paise = sapPaise(v);
  if (paise < 0n || paise > 10_000n) return '0.00';
  return pct(v);
}

/** Ruling 346: the lines of the kept documents, the item master's name tidied. */
function buildDocumentLines(rows: SapAccountRows, docs: DocRow[]): DocLineRow[] {
  const kept = new Set(docs.map((d) => `${d.sapType}:${d.docEntry}`));
  const out: DocLineRow[] = [];
  for (const l of rows.documentLines) {
    if (l.ObjType !== 13 && l.ObjType !== 14) continue;
    if (!kept.has(`${l.ObjType}:${l.DocEntry}`)) continue;
    const code = text(l.ItemCode);
    const name = text(l.ItemName).replace(CONTROL, ' ').replace(/\s+/g, ' ').slice(0, 200).trim();
    const taxable = money(l.Taxable);
    const gst = money(l.GstAmount);
    const quantity = qty(l.Quantity);
    // Ruling 537: a service line (service-type bill, e.g. a brand payout claim) has no item and
    // no quantity; SAP leaves a stale list price on it and derives a "discount" from that. It is
    // one service at its billed (taxable) amount, with no discount.
    const service = code === '' && quantity === '0.000';
    out.push({
      sapType: l.ObjType,
      docEntry: l.DocEntry,
      lineNo: l.LineNum,
      itemCode: ITEM_CODE.test(code) ? code : null,
      itemName: name || (ITEM_CODE.test(code) ? code : service ? 'Service' : 'Item'),
      quantity: service ? '1.000' : quantity,
      rate: fromPaise(service ? taxable : money(l.Rate)),
      discountPct: service ? '0.00' : discountPct(l.DiscPct),
      taxable: fromPaise(taxable),
      gstPct: pct(l.GstPct),
      gstAmount: fromPaise(gst),
      lineTotal: fromPaise(taxable + gst),
    });
  }
  return out;
}

/** Ruling 346: each document's totals from its header, its lines and its tax rows. */
function totalsOf(
  d: SapAccountRows['documents'][number],
  rows: SapAccountRows,
  taxable: Map<string, bigint>,
): DocTotals | null {
  if (d.DiscSum === undefined || d.DiscSum === null) return null;
  const tax = { cgst: 0n, sgst: 0n, igst: 0n };
  for (const t of rows.documentTaxes) {
    if (t.ObjType !== d.ObjType || t.DocEntry !== d.DocEntry) continue;
    if (t.StaType === -100) tax.cgst += money(t.TaxSum);
    else if (t.StaType === -110) tax.sgst += money(t.TaxSum);
    else if (t.StaType === -120) tax.igst += money(t.TaxSum);
  }
  const base = taxable.get(`${d.ObjType}:${d.DocEntry}`) ?? 0n;
  const discount = money(d.DiscSum);
  const charges = money(d.TotalExpns);
  // SAP rounds the CGST / SGST rows of each line apart, so their sum can be a paisa off the
  // header's tax and the summary would not add up to the document total. The round-off is what
  // makes the rows add up to SAP's DocTotal exactly (RoundDif plus those paise; within ₹1 on
  // every demo document, 23-11-2026).
  const roundOff = money(d.DocTotal) - (base - discount + charges + tax.cgst + tax.sgst + tax.igst);
  return {
    taxable: fromPaise(base),
    discount: fromPaise(discount),
    otherCharges: fromPaise(charges),
    cgst: fromPaise(tax.cgst),
    sgst: fromPaise(tax.sgst),
    igst: fromPaise(tax.igst),
    roundOff: fromPaise(roundOff),
  };
}

function buildDocuments(rows: SapAccountRows): DocRow[] {
  const returns = new Set(rows.returns.map((r) => r.TransId));
  const taxable = new Map<string, bigint>();
  for (const l of rows.documentLines) {
    const k = `${l.ObjType}:${l.DocEntry}`;
    taxable.set(k, (taxable.get(k) ?? 0n) + money(l.Taxable));
  }
  const out: DocRow[] = [];
  for (const d of rows.documents) {
    if (d.CANCELED === 'C') continue;
    if (d.ObjType !== 13 && d.ObjType !== 14) continue;
    const isInvoice = d.ObjType === 13;
    // Ruling 93: U_LrNo is typed text; only a plain reference is kept. Missing (fixtures
    // written before plan 4) is null.
    const lr = isInvoice ? text(d.LrNo) : '';
    const lrDate = isInvoice ? (d.LrDate ?? null) : null;
    out.push({
      sapType: d.ObjType,
      docEntry: d.DocEntry,
      code: isInvoice ? 'IN' : d.TransId !== null && returns.has(d.TransId) ? 'GR' : 'CN',
      number: String(d.DocNum),
      docDate: d.DocDate,
      dueOn: isInvoice ? d.DocDueDate : null,
      total: fromPaise(money(d.DocTotal)),
      cancelled: d.CANCELED === 'Y',
      lrNumber: LR_NUMBER.test(lr) ? lr : null,
      lrDate: lrDate !== null && lrDate >= d.DocDate ? lrDate : null,
      ...dispatchOf(d),
      totals: totalsOf(d, rows, taxable),
      shipToName: shipToNameOf(d.ShipToCode),
    });
  }
  return out;
}

/**
 * Ruling 351: a document's ShipToCode, trimmed; kept only when it can name a CRD1 address
 * (1-50 characters, as dealer.ship_to.sap_address), else null.
 */
export function shipToNameOf(v: string | null | undefined): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  return t.length >= 1 && t.length <= 50 ? t : null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** SAP's OITM.ItemCode is at most 50 characters; anything outside 1-64 is not a code. */
const MAX_ITEM_CODE = 64;
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One row per item code (latest date wins), newest first, then by code. */
function buildBoughtItems(rows: SapAccountRows, windowStart: string): BoughtRow[] {
  const last = new Map<string, string>();
  for (const r of rows.invoiceItems) {
    if (typeof r.LastOn !== 'string' || !ISO_DAY.test(r.LastOn))
      throw new Error('invoiceItems: unexpected LastOn');
    const code = typeof r.ItemCode === 'string' ? r.ItemCode.trim() : '';
    if (code === '' || code.length > MAX_ITEM_CODE || r.LastOn < windowStart) continue;
    const seen = last.get(code);
    if (seen === undefined || r.LastOn > seen) last.set(code, r.LastOn);
  }
  return [...last]
    .map(([itemCode, lastOn]) => ({ itemCode, lastOn }))
    .sort((a, b) => byText(b.lastOn, a.lastOn) || byText(a.itemCode, b.itemCode));
}

/** CRD1.Address is at most 50 characters in SAP; anything else is not a name an order can carry. */
const MAX_ADDRESS_NAME = 50;
const MAX_ADDRESS_LINE = 100;
const MAX_SHIP_TO = 50;
const clean = (v: unknown): string =>
  typeof v === 'string'
    ? [...v]
        .map((ch) => (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f ? ' ' : ch))
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

/**
 * SAP's state codes on GroNext's CRD1 rows (OCST, Country 'IN', read 23-11-2026), as a partner
 * reads them. A code not here is shown as SAP holds it.
 */
const STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DD: 'Daman and Diu',
  DL: 'Delhi',
  DN: 'Dadra and Nagar Haveli',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KL: 'Kerala',
  KT: 'Karnataka',
  LD: 'Lakshadweep',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OR: 'Odisha',
  PN: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TL: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
});

/**
 * One address part as a partner reads it (Ruling 341): cleaned, no space before a comma
 * ("No.75 , Fortune" -> "No.75, Fortune"), a space after a comma that runs into a letter
 * ("Circle,L.P.Savani" -> "Circle, L.P.Savani"), no leading or trailing commas.
 */
const addressPart = (v: unknown): string =>
  clean(v)
    .replace(/\s+,/gu, ',')
    .replace(/,(?=\p{L})/gu, ', ')
    .replace(/[\s,;]+$/u, '')
    .replace(/^[\s,;]+/u, '');

/**
 * Ship-to addresses (Rulings 247, 341): each SAP name once, its non-empty lines in the order
 * Address2, Address3, Street, Block, Building, "City – ZipCode", state name; a part equal to an
 * earlier one (ignoring case) is dropped. At most SHIP_TO_MAX_LINES lines of 100 characters. A
 * row whose name is empty or too long is left out (an order could not name it back to SAP).
 */
function buildShipTo(rows: SapAccountRows): ShipToRow[] {
  const out = new Map<string, ShipToRow>();
  for (const r of rows.shipTo) {
    const name = clean(r.Address);
    if (name === '' || name.length > MAX_ADDRESS_NAME || out.has(name)) continue;
    const cityPin = [addressPart(r.City), addressPart(r.ZipCode)].filter(Boolean).join(' – ');
    const state = addressPart(r.State);
    const parts = [
      addressPart(r.Address2),
      addressPart(r.Address3),
      addressPart(r.Street),
      addressPart(r.Block),
      addressPart(r.Building),
      cityPin,
      STATE_NAMES[state.toUpperCase()] ?? state,
    ];
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const p of parts) {
      const key = p.toLowerCase();
      if (p === '' || seen.has(key)) continue;
      seen.add(key);
      lines.push(p.slice(0, MAX_ADDRESS_LINE));
    }
    out.set(name, {
      sapAddress: name,
      lines: lines.slice(0, SHIP_TO_MAX_LINES),
      isDefault: r.IsDefault === 'Y',
    });
  }
  const list = [...out.values()].sort((a, b) => byText(a.sapAddress, b.sapAddress));
  // One default at most: the first marked one.
  let seen = false;
  for (const a of list) {
    if (a.isDefault && seen) a.isDefault = false;
    seen ||= a.isDefault;
  }
  return list.slice(0, MAX_SHIP_TO);
}

export function buildFirmDataset(
  rows: SapAccountRows,
  opts: { cardCode: string; windowStart: string; today: string },
): FirmDataset {
  const party = checkParty(rows, opts.cardCode);
  const opening = money(one(rows.opening, 'opening').bal);
  const sapBalance = money(one(rows.balance, 'balance').bal);
  const { lines, closing } = buildLines(rows, opening);
  const ledgerToday = fromPaise(
    lines
      .filter((l) => l.postedOn <= opts.today)
      .reduce((a, l) => a + sapPaise(l.debit) - sapPaise(l.credit), opening),
  );
  const openItems = buildOpenItems(rows, opts.windowStart);
  const outstandingLessCheques = ledgerBalanceOf(bucketOpenItems(openItems, opts.today));
  const documents = buildDocuments(rows);
  return {
    account: {
      cardName: party.cardName,
      gstin: party.gstin,
      windowStart: opts.windowStart,
      opening: fromPaise(opening),
      sapBalance: fromPaise(sapBalance),
      ledgerToday,
    },
    lines,
    openItems,
    documents,
    documentLines: buildDocumentLines(rows, documents),
    boughtItems: buildBoughtItems(rows, opts.windowStart),
    shipTo: buildShipTo(rows),
    check: { ok: closing === sapBalance, expected: fromPaise(sapBalance), got: fromPaise(closing) },
    osCheck: { ok: outstandingLessCheques === ledgerToday, outstandingLessCheques, ledgerToday },
  };
}
