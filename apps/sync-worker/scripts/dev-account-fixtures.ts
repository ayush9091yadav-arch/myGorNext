/**
 * Local development only: synthetic account data for the three dev partners (dev-firms.ts),
 * so every account page has something realistic to show. Nothing here is real data.
 *
 * Writes, under the output directory (default `.dev-data/` at the repo root, git-ignored):
 *   sap/<CardCode>.json   SapAccountRows, exactly what ACCOUNT_QUERIES would return from SAP
 *                         (read by FixtureAccountSource)
 *   pdf/manifest/<FY>/documents.csv + pdf/<key>
 *                         Inkwell's layout: a synthetic invoice / credit note PDF per document
 *                         that prints its number and the partner's GSTIN (read by FsPdfSource);
 *                         a few documents are left without one ("PDF not available yet")
 *
 * The story per partner: two financial years from the sync window start up to today; invoices
 * of ₹20k to ₹4 lakh (busier in the festive season), cheque and NEFT receipts, quarterly scheme
 * credit notes, price-drop credit notes, a few goods returns (GR), one invoice cancelled by its
 * cancellation document, journal entries, one disputed invoice, and 1-2 post-dated cheques in
 * hand. Every line is simulated with integer paise, so the ledger reconciles to the paisa and
 * the open items add up to the closing balance. Deterministic for a given `today`.
 *
 * Invoice lines carry item codes from the dev catalogue (Bought before, decision 109): the
 * codes in `<catalogue>/feed.json` when there is one (default `.dev-data/catalogue/`, written by
 * dev-catalogue-fixtures.ts), else the synthetic catalogue's fixed codes (CAT-0001..). Each
 * partner's products map to codes of the matching item groups where the catalogue has them.
 *
 * Plan 4 additions: most invoices carry an LR number and date (a few typed as free text, which
 * the builder drops); one partner holds a cheque received before DATA_START that is still not
 * deposited (the rolled "Cheques in hand" line); another has an open debit and credit journal
 * pair before DATA_START that cancel out (the opening roll sums to zero and is not shown).
 *
 *   node scripts/dev-account-fixtures.ts [--out <dir>] [--today YYYY-MM-DD] [--catalogue <dir>]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CatalogueFeed,
  DATA_START,
  type DeliveryFeedResponse,
  stockKeysIn,
} from '@mygronext/shared';
import PDFDocument from 'pdfkit';
import type {
  SapAccountRows,
  SapDocumentRow,
  SapLineRow,
  SapOpenItemRow,
} from '../src/account/queries.ts';
import { DEFAULT_CATALOGUE_OUT, devCatalogue } from './dev-catalogue-fixtures.ts';
import { DEV_FIRMS, type DevFirm } from './dev-firms.ts';

export const DEFAULT_OUT = resolve(fileURLToPath(new URL('../../../.dev-data', import.meta.url)));

// ---------------------------------------------------------------- dates (ISO strings, UTC days)

const DAY_MS = 86_400_000;
const dayNo = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const isoOf = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
const addDays = (iso: string, days: number): string => isoOf(dayNo(iso) + days);
const dmy = (iso: string): string => iso.split('-').reverse().join('-');

/** The previous financial year's 1 April (the sync window start). */
function windowStartOf(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return `${(m >= 4 ? y : y - 1) - 1}-04-01`;
}

function fyOf(iso: string): string {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  const s = m >= 4 ? y : y - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- money (integer paise)

/** SQL Server's print of a decimal: '-1234.500000' (places 6) or '-1234.50' (places 2). */
function dec(p: bigint, places: 2 | 6): string {
  const neg = p < 0n;
  const a = neg ? -p : p;
  const s = `${a / 100n}.${String(a % 100n).padStart(2, '0')}${places === 6 ? '0000' : ''}`;
  return neg ? `-${s}` : s;
}

/** Indian grouping for the PDFs: 123456789n -> '12,34,567.89'. */
function inr(p: bigint): string {
  const neg = p < 0n;
  const a = neg ? -p : p;
  const whole = String(a / 100n);
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${rest ? `${rest},` : ''}${last3}.${String(a % 100n).padStart(2, '0')}`;
}

/** 18% GST on a taxable value, rounded to the paisa. */
const gstOf = (taxable: bigint): bigint => (taxable * 18n + 50n) / 100n;
/** A dealer rate in paise from a GST-inclusive price in rupees (price / 1.18). */
const rateOf = (rupees: number): bigint => (BigInt(rupees) * 10_000n + 59n) / 118n;
const roundDown = (p: bigint, step: bigint): bigint => (p / step) * step;

// ---------------------------------------------------------------- deterministic randomness

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// ---------------------------------------------------------------- catalogues and profiles

interface Product {
  name: string;
  hsn: string;
  /** GST-inclusive dealer price, rupees. */
  price: number;
}

interface Profile {
  seed: number;
  /** Catalogue item groups this partner's products are drawn from (when the catalogue has them). */
  groups: string[];
  /** Numbering block, so the three partners never share a document number. */
  block: number;
  terms: number;
  gap: [number, number];
  festiveGap: [number, number];
  minTotal: number;
  maxTotal: number;
  banks: [string, string];
  catalogue: Product[];
  opening: number[];
  /** Two post-dated cheques in hand, or one. */
  pdcs: number;
  bounce: boolean;
  /** A cheque received before DATA_START still in hand (Ruling 98 rolled line). */
  oldChequeInHand?: boolean;
  /** An open +/- journal pair before DATA_START that sums to zero (Ruling 98). */
  zeroPairBeforeDataStart?: boolean;
}

const PROFILES: Readonly<Record<string, Profile>> = {
  'C-DEV-0001': {
    seed: 101,
    groups: ['LED-TV', 'SOUNDBAR'],
    block: 1,
    terms: 30,
    gap: [3, 6],
    festiveGap: [1, 3],
    minTotal: 25_000,
    maxTotal: 3_90_000,
    banks: ['HDFC', 'SBI'],
    catalogue: [
      { name: 'LED TV 32" HD Ready', hsn: '8528', price: 13_990 },
      { name: 'LED TV 43" Full HD Smart', hsn: '8528', price: 27_990 },
      { name: 'LED TV 55" 4K UHD Smart', hsn: '8528', price: 44_990 },
      { name: 'LED TV 65" 4K UHD Smart', hsn: '8528', price: 69_990 },
      { name: 'Soundbar 2.1 Channel 160W', hsn: '8518', price: 9_990 },
      { name: 'Home Theatre 5.1 Channel', hsn: '8518', price: 18_990 },
      { name: 'Bluetooth Party Speaker', hsn: '8518', price: 12_490 },
    ],
    opening: [1_42_380, 86_715],
    pdcs: 2,
    bounce: true,
  },
  'C-DEV-0002': {
    seed: 202,
    groups: ['FRIDGE', 'WASHER', 'MICROWAVE', 'AC', 'MIXER'],
    block: 2,
    terms: 45,
    gap: [4, 7],
    festiveGap: [2, 4],
    minTotal: 25_000,
    maxTotal: 3_50_000,
    banks: ['ICICI', 'BOB'],
    catalogue: [
      { name: 'Refrigerator 260L Frost Free', hsn: '8418', price: 28_990 },
      { name: 'Refrigerator 190L Direct Cool', hsn: '8418', price: 15_990 },
      { name: 'Washing Machine 7kg Front Load', hsn: '8450', price: 31_990 },
      { name: 'Washing Machine 8kg Top Load', hsn: '8450', price: 21_490 },
      { name: 'Microwave Oven 25L Convection', hsn: '8516', price: 11_990 },
      { name: 'Split AC 1.5 Ton 3 Star Inverter', hsn: '8415', price: 38_990 },
      { name: 'Air Cooler 70L Desert', hsn: '8479', price: 9_990 },
      { name: 'Water Purifier RO+UV', hsn: '8421', price: 14_990 },
    ],
    opening: [2_10_450],
    pdcs: 1,
    bounce: false,
    zeroPairBeforeDataStart: true,
  },
  'C-DEV-0003': {
    seed: 303,
    groups: ['LAPTOP', 'MONITOR', 'PRINTER', 'KEYBOARD-MOUSE', 'DESKTOP'],
    block: 3,
    terms: 21,
    gap: [4, 7],
    festiveGap: [2, 4],
    minTotal: 20_000,
    maxTotal: 2_60_000,
    banks: ['AXIS', 'KOTAK'],
    catalogue: [
      { name: 'Laptop 14" Core i5 16GB 512GB', hsn: '8471', price: 58_990 },
      { name: 'Laptop 15.6" Core i3 8GB 512GB', hsn: '8471', price: 38_990 },
      { name: 'Monitor 24" IPS Full HD', hsn: '8528', price: 9_990 },
      { name: 'Ink Tank Printer All-in-One', hsn: '8443', price: 13_490 },
      { name: 'Tablet 10.5" 128GB Wi-Fi', hsn: '8471', price: 21_990 },
      { name: 'Wireless Keyboard and Mouse Combo', hsn: '8471', price: 1_490 },
      { name: 'Smartwatch AMOLED', hsn: '8517', price: 4_990 },
    ],
    opening: [64_220, 38_905],
    pdcs: 1,
    bounce: false,
    oldChequeInHand: true,
  },
};

// ---------------------------------------------------------------- the simulation

interface ItemLine {
  name: string;
  /** The catalogue item code (invoice lines only). */
  code?: string;
  hsn: string;
  qty: number;
  rate: bigint;
}

/** Something that can be open in SAP: an invoice or a debit JE (debit), a credit (CN/GR/JE). */
interface Openable {
  kind: 'IN' | 'CN' | 'GR' | 'JE';
  number: string;
  date: string;
  due: string;
  total: bigint;
  /** Signed: + still to pay, − credit not yet used. */
  open: bigint;
  disputed: boolean;
}

interface DocRecord {
  objType: 13 | 14;
  code: 'IN' | 'CN' | 'GR';
  entry: number;
  num: number;
  date: string;
  due: string;
  transId: number;
  items: ItemLine[];
  taxable: bigint;
  total: bigint;
  /** 'N' live, 'Y' cancelled original, 'C' the cancellation. */
  canceled: 'N' | 'Y' | 'C';
  against: number[];
  reason: string;
}

export interface DevFirmData {
  firm: DevFirm;
  rows: SapAccountRows;
  documents: DocRecord[];
}

/** A catalogue item code and its item group. */
export interface CatalogueCode {
  code: string;
  group: string;
}

/** The synthetic dev catalogue's listed codes; they do not depend on the date. */
function syntheticCodes(): CatalogueCode[] {
  const { feed } = devCatalogue('2026-01-01');
  return listedCodes(feed);
}

function listedCodes(feed: CatalogueFeed): CatalogueCode[] {
  const brands = new Set(feed.brands.filter((b) => b.listed).map((b) => b.code));
  const groups = new Set(feed.groups.filter((g) => g.listed).map((g) => g.code));
  return feed.items
    .filter((i) => i.displayStatus === 'Enabled' && brands.has(i.brand) && groups.has(i.group))
    .map((i) => ({ code: i.code, group: i.group }));
}

/** The listed codes of `<dir>/feed.json`, or undefined when there is none. */
export function readCatalogueCodes(dir: string): CatalogueCode[] | undefined {
  const file = join(dir, 'feed.json');
  if (!existsSync(file)) return undefined;
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const feed = CatalogueFeed.safeParse(raw);
  if (stockKeysIn(raw).length > 0 || !feed.success)
    throw new Error(`${file} is not a valid catalogue feed`);
  return listedCodes(feed.data);
}

/** Product name -> item code: the partner's groups where the catalogue has them, spread out. */
function productCodes(p: Profile, catalogue: CatalogueCode[]): Map<string, string> {
  if (catalogue.length === 0) throw new Error('the catalogue has no listed items');
  const own = catalogue.filter((c) => p.groups.includes(c.group));
  const pool = own.length > 0 ? own : catalogue;
  const stride = Math.max(1, Math.floor(pool.length / p.catalogue.length));
  return new Map(
    p.catalogue.map((prod, i) => [prod.name, pool[(i * stride + p.block) % pool.length]!.code]),
  );
}

/** Firms outside the dev set that borrow a dev partner's story (the review demo firm). */
const PROFILE_OF: Readonly<Record<string, string>> = { 'C-REVIEW-0001': 'C-DEV-0001' };

function simulate(firm: DevFirm, today: string, catalogue: CatalogueCode[]): DevFirmData {
  const p = PROFILES[PROFILE_OF[firm.cardCode] ?? firm.cardCode];
  if (p === undefined) throw new Error('no profile for this dev firm');
  const codeOf = productCodes(p, catalogue);
  const rand = rng(p.seed);
  const between = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

  const start = windowStartOf(today);
  const startFy = Number(start.slice(0, 4));
  // Number series per FY: IN 25 1 0001.., CN 25 1 5001.., RCT 25 1 8001...
  const series = new Map<string, number>();
  const next = (kind: 'IN' | 'CN' | 'RCT', date: string): number => {
    const fy = Number(fyOf(date).slice(2, 4));
    const base = kind === 'IN' ? 1 : kind === 'CN' ? 5001 : 8001;
    const k = `${kind}:${fy}`;
    const n = (series.get(k) ?? base - 1) + 1;
    series.set(k, n);
    return fy * 100_000 + p.block * 10_000 + n;
  };
  let transId = 400_000 + p.block * 20_000;
  let docEntry = 10_000 + p.block * 2_000;
  let rctEntry = 30_000 + p.block * 2_000;

  const rows: SapAccountRows = {
    party: [
      {
        CardCode: firm.cardCode,
        CardName: firm.name,
        CardType: 'C',
        GroupCode: 100,
        GSTRegnNo: firm.gstin,
      },
    ],
    opening: [],
    balance: [],
    lines: [],
    returns: [],
    cancelOf: [],
    cancelledBy: [],
    jeReversals: [],
    jeNumbers: [],
    bases: [],
    receipts: [],
    cheques: [],
    banks: ['HDFC', 'ICICI', 'SBI', 'AXIS', 'KOTAK', 'BOB'].map((BankCode) => ({ BankCode })),
    openItems: [],
    documents: [],
    invoiceItems: [],
    shipTo: [],
    // Ruling 346: synthetic documents carry no product lines (the detail shows none).
    documentLines: [],
    documentTaxes: [],
  };
  const documents: DocRecord[] = [];
  const open: Openable[] = [];
  const tab2: SapOpenItemRow[] = [];

  const line = (
    date: string,
    type: number,
    ref: string,
    createdBy: number,
    amount: bigint,
    extra: Partial<SapLineRow> = {},
  ): number => {
    const id = ++transId;
    rows.lines.push({
      RefDate: date,
      TransId: id,
      Line_ID: 0,
      TransType: type,
      BaseRef: ref,
      CreatedBy: type === 30 ? id : createdBy,
      StornoToTr: null,
      Debit: dec(amount > 0n ? amount : 0n, 6),
      Credit: dec(amount < 0n ? -amount : 0n, 6),
      ...extra,
    });
    return id;
  };

  const addDoc = (
    d: Omit<DocRecord, 'transId'>,
    amount: bigint,
    extra: Partial<SapLineRow> = {},
  ): DocRecord => {
    const id = line(d.date, d.objType, String(d.num), d.entry, amount, extra);
    const rec = { ...d, transId: id };
    documents.push(rec);
    // Dispatch facts (OINV.U_LrNo / U_LRDate): most invoices are dispatched the day they are
    // billed; every 7th has no LR yet and every 23rd has staff text typed in the LR field.
    const lr =
      d.objType !== 13 || d.canceled === 'C' || d.num % 7 === 0
        ? null
        : d.num % 23 === 0
          ? 'call transporter'
          : `GJ${p.block}-${String(d.entry).padStart(6, '0')}`;
    rows.documents.push({
      ObjType: d.objType,
      DocEntry: d.entry,
      DocNum: d.num,
      DocDate: d.date,
      DocDueDate: d.due,
      DocTotal: dec(d.total, 6),
      CANCELED: d.canceled,
      TransId: id,
      LrNo: lr,
      LrDate: lr === null ? null : d.date,
    } satisfies SapDocumentRow);
    return rec;
  };

  // Opening: last year's invoices still unpaid on the window start (no lines in the window).
  let opening = 0n;
  p.opening.forEach((rupees, i) => {
    const total = BigInt(rupees) * 100n + BigInt(between(0, 99));
    opening += total;
    const date = addDays(start, -40 + i * 15);
    open.push({
      kind: 'IN',
      number: String(((startFy % 100) - 1) * 100_000 + p.block * 10_000 + 900 + i),
      date,
      due: addDays(date, p.terms),
      total,
      open: total,
      disputed: false,
    });
  });

  const invoiceItems = (): ItemLine[] => {
    const span = p.maxTotal - p.minTotal;
    const target = BigInt(Math.floor(p.minTotal + span * rand() ** 1.8)) * 100n;
    const count = between(1, 3);
    const deck = [...p.catalogue];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    const chosen = deck.slice(0, count);
    const items = chosen.map((c) => {
      const rate = rateOf(c.price);
      const share = (target * 100n) / 118n / BigInt(count);
      const qty = Number(share / rate) || 1;
      return { name: c.name, code: codeOf.get(c.name), hsn: c.hsn, qty: Math.min(qty, 40), rate };
    });
    // Keep the total inside the partner's range.
    const totalOf = (): bigint => {
      const t = items.reduce((s, i) => s + BigInt(i.qty) * i.rate, 0n);
      return t + gstOf(t);
    };
    const min = BigInt(p.minTotal) * 100n;
    const max = BigInt(p.maxTotal) * 100n;
    while (totalOf() < min) items[0]!.qty += 1;
    while (totalOf() > max && items.some((i) => i.qty > 1)) {
      const big = items.reduce((a, b) => (b.qty > a.qty ? b : a));
      big.qty -= 1;
    }
    return items;
  };

  const taxableOf = (items: ItemLine[]): bigint =>
    items.reduce((s, i) => s + BigInt(i.qty) * i.rate, 0n);

  const invoice = (date: string, disputed = false): DocRecord => {
    const items = invoiceItems();
    const taxable = taxableOf(items);
    const total = taxable + gstOf(taxable);
    const rec = addDoc(
      {
        objType: 13,
        code: 'IN',
        entry: ++docEntry,
        num: next('IN', date),
        date,
        due: addDays(date, p.terms),
        items,
        taxable,
        total,
        canceled: 'N',
        against: [],
        reason: '',
      },
      total,
    );
    open.push({
      kind: 'IN',
      number: String(rec.num),
      date,
      due: rec.due,
      total,
      open: total,
      disputed,
    });
    return rec;
  };

  const payables = (): Openable[] =>
    open
      .filter((o) => o.open > 0n && !o.disputed)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  /** Applies a credit to its own invoices first, then the oldest; the rest stays open. */
  const applyCredit = (credit: Openable, first: string[] = []): void => {
    const order = [
      ...payables().filter((o) => first.includes(o.number)),
      ...payables().filter((o) => !first.includes(o.number)),
    ];
    for (const o of order) {
      if (credit.open === 0n) break;
      const use = o.open < -credit.open ? o.open : -credit.open;
      o.open -= use;
      credit.open += use;
    }
  };

  const creditNote = (
    date: string,
    code: 'CN' | 'GR',
    items: ItemLine[],
    against: DocRecord[],
    reason: string,
  ): void => {
    const taxable = taxableOf(items);
    const total = taxable + gstOf(taxable);
    const num = next('CN', date);
    const rec = addDoc(
      {
        objType: 14,
        code,
        entry: ++docEntry,
        num,
        date,
        due: date,
        items,
        taxable,
        total,
        canceled: 'N',
        against: against.map((a) => a.num),
        reason,
      },
      -total,
    );
    if (code === 'GR') rows.returns.push({ TransId: rec.transId });
    for (const a of against) rows.bases.push({ DocEntry: rec.entry, DocNum: a.num });
    const credit: Openable = {
      kind: code,
      number: String(num),
      date,
      due: date,
      total,
      open: -total,
      disputed: false,
    };
    open.push(credit);
    applyCredit(
      credit,
      against.map((a) => String(a.num)),
    );
  };

  const journal = (date: string, amount: bigint): void => {
    const id = line(date, 30, '', 0, amount);
    const je = rows.lines.at(-1)!;
    je.BaseRef = String(id);
    rows.jeNumbers.push({ TransId: id, Number: id });
    const item: Openable = {
      kind: 'JE',
      number: String(id),
      date,
      due: date,
      total: amount,
      open: amount,
      disputed: false,
    };
    open.push(item);
    if (amount < 0n) applyCredit(item);
  };

  type Allocation = { item: Openable; amount: bigint };
  const receiptsMade: {
    entry: number;
    transId: number;
    num: number;
    date: string;
    amount: bigint;
    alloc: Allocation[];
  }[] = [];

  /** A receipt paying the oldest dues FIFO; returns the allocations. */
  const allocate = (amount: bigint, items: Openable[]): Allocation[] => {
    const alloc: Allocation[] = [];
    let left = amount;
    for (const o of items) {
      if (left === 0n) break;
      const use = o.open < left ? o.open : left;
      o.open -= use;
      left -= use;
      alloc.push({ item: o, amount: use });
    }
    if (left !== 0n) throw new Error('receipt larger than the dues it pays');
    return alloc;
  };

  const receipt = (
    date: string,
    amount: bigint,
    mode: 'cheque' | 'neft',
    items: Openable[],
    chequeDate: string = date,
  ): { entry: number; num: number; chequeNo: number; bank: string } => {
    const entry = ++rctEntry;
    const num = next('RCT', date);
    const id = line(date, 24, String(num), entry, -amount);
    const bank = pick(p.banks);
    const chequeNo = between(100_000, 999_999);
    rows.receipts.push({
      DocEntry: entry,
      DocNum: num,
      CashSum: dec(0n, 6),
      CheckSum: dec(mode === 'cheque' ? amount : 0n, 6),
      TrsfrSum: dec(mode === 'neft' ? amount : 0n, 6),
      TrsfrRef:
        mode === 'neft'
          ? `${bank}N${date.slice(2).replaceAll('-', '')}${between(10_000_000, 99_999_999)}`
          : null,
      Canceled: 'N',
    });
    if (mode === 'cheque')
      rows.cheques.push({ DocNum: entry, CheckNum: chequeNo, BankCode: bank, DueDate: chequeDate });
    receiptsMade.push({ entry, transId: id, num, date, amount, alloc: allocate(amount, items) });
    return { entry, num, chequeNo, bank };
  };

  // ------------------------------------------------------------ the days, oldest first
  const pdcFrom = addDays(today, -6);
  const pdcDays = Array.from({ length: p.pdcs }, (_, i) => addDays(today, -(2 + i * 3)));
  const festive = (d: string): boolean => d.slice(5, 7) === '09' || d.slice(5, 7) === '10';
  let nextInvoice = addDays(start, between(1, 3));
  let nextReceipt = addDays(start, between(6, 10));
  let nextPriceDrop = addDays(start, between(80, 120));
  let nextReturn = addDays(start, between(40, 70));
  const cancelDay = addDays(start, between(110, 150));
  const creditJeDay = addDays(start, between(200, 240));
  const disputeDay = addDays(today, -(p.terms + between(35, 50)));
  const bounceDay = addDays(start, between(420, 440));
  const lateJeDay = addDays(today, -between(8, 12));
  let disputedDone = false;
  let bounceDone = false;
  let cancelDone = false;
  const invoices: DocRecord[] = [];

  for (let n = dayNo(start); n <= dayNo(today); n++) {
    const d = isoOf(n);
    const mmdd = d.slice(5);

    if (d >= nextInvoice) {
      const dispute = !disputedDone && d >= disputeDay;
      invoices.push(invoice(d, dispute));
      if (dispute) disputedDone = true;
      const [lo, hi] = festive(d) ? p.festiveGap : p.gap;
      nextInvoice = addDays(d, between(lo, hi));
    }

    // One invoice raised in error and cancelled the same day by its cancellation document.
    if (!cancelDone && d >= cancelDay) {
      cancelDone = true;
      const items = invoiceItems();
      const taxable = taxableOf(items);
      const total = taxable + gstOf(taxable);
      const base = {
        objType: 13 as const,
        code: 'IN' as const,
        date: d,
        due: addDays(d, p.terms),
        items,
        taxable,
        total,
        against: [],
        reason: '',
      };
      const orig = addDoc({ ...base, entry: ++docEntry, num: next('IN', d), canceled: 'Y' }, total);
      const canc = addDoc(
        {
          ...base,
          entry: ++docEntry,
          num: next('IN', d),
          due: d,
          canceled: 'C',
          reason: `Cancellation of ${orig.num}`,
        },
        -total,
      );
      rows.cancelOf.push({ DocEntry: canc.entry, DocNum: orig.num, ObjType: 13 });
      rows.cancelledBy.push({ DocEntry: orig.entry, DocNum: canc.num, ObjType: 13 });
    }

    // Quarterly scheme credit note: 1.5% of the last quarter's purchases, against its 3 largest.
    if (mmdd === '01-12' || mmdd === '04-12' || mmdd === '07-12' || mmdd === '10-12') {
      const qEnd = addDays(d, -12);
      const qStart = addDays(qEnd, -91);
      const q = invoices.filter((i) => i.date > qStart && i.date <= qEnd);
      if (q.length > 0) {
        const taxable = (q.reduce((s, i) => s + i.taxable, 0n) * 15n + 500n) / 1000n;
        const top = [...q].sort((a, b) => (b.total > a.total ? 1 : -1)).slice(0, 3);
        const qm = Number(qEnd.slice(5, 7));
        const quarter = qm <= 3 ? 'Q4' : qm <= 6 ? 'Q1' : qm <= 9 ? 'Q2' : 'Q3';
        const fy = fyOf(qEnd);
        creditNote(
          d,
          'CN',
          [
            {
              name: `Quarterly scheme discount ${quarter} ${fy}`,
              hsn: '9997',
              qty: 1,
              rate: taxable,
            },
          ],
          top,
          `Scheme ${quarter} ${fy}`,
        );
      }
    }

    // Price-drop support on stock bought in the last 30 days.
    if (d >= nextPriceDrop) {
      const recent = invoices.filter((i) => i.date >= addDays(d, -30));
      const inv = recent.at(-1);
      if (inv) {
        const it = inv.items[0]!;
        const drop = roundDown((it.rate * 6n) / 100n, 100n);
        creditNote(
          d,
          'CN',
          [{ name: `Price drop support: ${it.name}`, hsn: it.hsn, qty: it.qty, rate: drop }],
          [inv],
          'Price drop',
        );
      }
      nextPriceDrop = addDays(d, between(110, 160));
    }

    // Goods return: one unit back from an invoice of the last three weeks.
    if (d >= nextReturn) {
      const inv = invoices.filter((i) => i.date >= addDays(d, -21) && i.date < d).at(0);
      if (inv) {
        const it = inv.items[inv.items.length - 1]!;
        creditNote(
          d,
          'GR',
          [{ name: it.name, hsn: it.hsn, qty: 1, rate: it.rate }],
          [inv],
          'Sales return',
        );
      }
      nextReturn = addDays(d, between(120, 170));
    }

    // Rate difference passed by journal (a credit), and freight recovered by journal (a debit).
    if (d === creditJeDay) journal(d, -BigInt(between(2_000, 6_000)) * 100n);
    if (d === lateJeDay) journal(d, BigInt(between(8, 20)) * 5_900n);

    // A cheque returned unpaid: the receipt is cancelled, its invoices open again, charges by JE.
    if (p.bounce && !bounceDone && d >= bounceDay) {
      const r = receiptsMade.find(
        (x) => x.date >= addDays(d, -7) && rows.cheques.some((c) => c.DocNum === x.entry),
      );
      if (r) {
        bounceDone = true;
        line(d, 24, String(r.num), r.entry, r.amount, { StornoToTr: r.transId });
        rows.receipts.find((x) => x.DocEntry === r.entry)!.Canceled = 'Y';
        for (const a of r.alloc) a.item.open += a.amount;
        r.alloc = [];
        journal(d, 59_000n);
      }
    }

    // Receipts every two weeks or so, for what has fallen due (not the disputed invoice).
    if (d >= nextReceipt && d < pdcFrom) {
      const credits = open.filter((o) => o.open < 0n);
      for (const c of credits) applyCredit(c);
      const due = payables().filter((o) => o.due <= addDays(d, 3));
      const sum = due.reduce((s, o) => s + o.open, 0n);
      if (sum >= 1_500_000n) {
        const mode = rand() < 0.55 ? 'neft' : 'cheque';
        const amount = mode === 'neft' ? sum : roundDown(sum, 100_000n);
        receipt(
          d,
          amount,
          mode,
          due,
          mode === 'cheque' && rand() < 0.4 ? addDays(d, -between(1, 3)) : d,
        );
        nextReceipt = addDays(d, between(12, 18));
      } else nextReceipt = addDays(d, 5);
    }

    // Post-dated cheques in hand: received in the last week, dated after today, against the
    // oldest invoice that falls due more than a week from now (dues in the next 7 days stay).
    const pdc = pdcDays.indexOf(d);
    if (pdc >= 0) {
      const take = payables()
        .filter((o) => o.kind === 'IN' && dayNo(o.due) - dayNo(today) >= 8)
        .slice(0, 1);
      const amount = take.reduce((s, o) => s + o.open, 0n);
      if (amount > 0n) {
        const chequeDate = addDays(today, 8 + pdc * 7);
        const r = receipt(d, amount, 'cheque', take, chequeDate);
        for (const o of take) {
          tab2.push({
            Tab: 2,
            DocType: 'A/R INVOICE',
            BillNo: o.number,
            PostingDate: o.date,
            DueDate: o.due,
            DaysLeft: dayNo(o.date) - dayNo(today),
            OverdueDays: dayNo(today) - dayNo(o.due),
            BillTo: dec(o.total, 2),
            Credit: dec(0n, 2),
            OS: dec(amount, 2),
            CheckNum: r.chequeNo,
            BankCode: r.bank,
            CheckDate: chequeDate,
            CheckAmt: dec(amount, 6),
          });
        }
      }
    }
  }

  // An open debit and credit journal pair before DATA_START that cancel out: the Outstanding
  // opening roll sums to zero and is not stored (Ruling 98a). Inserted in date order.
  if (p.zeroPairBeforeDataStart && start < DATA_START) {
    for (const [date, amount] of [
      [addDays(DATA_START, -12), 472_000n],
      [addDays(DATA_START, -5), -472_000n],
    ] as const) {
      const id = line(date, 30, '', 0, amount);
      const je = rows.lines.pop()!;
      je.BaseRef = String(id);
      const at = rows.lines.findIndex((l) => l.RefDate > date);
      rows.lines.splice(at === -1 ? rows.lines.length : at, 0, je);
      rows.jeNumbers.push({ TransId: id, Number: id });
      open.push({
        kind: 'JE',
        number: String(id),
        date,
        due: date,
        total: amount,
        open: amount,
        disputed: false,
      });
    }
  }

  // A cheque received before DATA_START and still not deposited: one rolled "Cheques in hand"
  // line (Ruling 98b). The receipt is already in the ledger, so the tie is unchanged.
  if (p.oldChequeInHand) {
    const r = receiptsMade.find(
      (x) =>
        x.date < DATA_START &&
        x.alloc.length > 0 &&
        rows.cheques.some((c) => c.DocNum === x.entry) &&
        rows.receipts.find((y) => y.DocEntry === x.entry)?.Canceled === 'N',
    );
    const cheque = r && rows.cheques.find((c) => c.DocNum === r.entry);
    if (r && cheque) {
      for (const a of r.alloc)
        tab2.push({
          Tab: 2,
          DocType: 'A/R INVOICE',
          BillNo: a.item.number,
          PostingDate: a.item.date,
          DueDate: a.item.due,
          DaysLeft: dayNo(a.item.date) - dayNo(today),
          OverdueDays: dayNo(today) - dayNo(a.item.due),
          BillTo: dec(a.item.total, 2),
          Credit: dec(0n, 2),
          OS: dec(a.amount, 2),
          CheckNum: cheque.CheckNum,
          BankCode: cheque.BankCode,
          CheckDate: cheque.DueDate,
          CheckAmt: dec(r.amount, 6),
        });
    }
  }

  // Credits not used yet stay open, as in SAP.
  const closing = opening + sumLines(rows.lines);
  rows.opening.push({ bal: dec(opening, 6) });
  rows.balance.push({ bal: dec(closing, 6) });

  const typeOf: Record<Openable['kind'], string> = {
    IN: 'A/R INVOICE',
    CN: 'A/R CREDIT MEMO',
    GR: 'A/R CREDIT MEMO',
    JE: 'JOURNAL ENTRY',
  };
  for (const o of [...open].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (o.open === 0n) continue;
    const days = dayNo(o.due) - dayNo(today);
    rows.openItems.push({
      Tab: 1,
      DocType: typeOf[o.kind],
      BillNo: o.number,
      PostingDate: o.date,
      DueDate: o.due,
      DaysLeft: days,
      OverdueDays: -days,
      BillTo: dec(o.total > 0n ? o.total : 0n, 2),
      Credit: dec(o.total < 0n ? -o.total : 0n, 2),
      OS: dec(o.open, 2),
      CheckNum: null,
      BankCode: null,
      CheckDate: null,
      CheckAmt: null,
    });
  }
  rows.openItems.push(...tab2);

  // invoiceItems: item codes of live invoices (CANCELED = 'N') with the last invoice date.
  const last = new Map<string, string>();
  for (const d of documents)
    if (d.objType === 13 && d.canceled === 'N')
      for (const it of d.items)
        if (it.code !== undefined && (last.get(it.code) ?? '') < d.date) last.set(it.code, d.date);
  rows.invoiceItems = [...last]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([ItemCode, LastOn]) => ({ ItemCode, LastOn }));
  // Plan 13 (Rulings 247, 341): two synthetic ship-to addresses, the shop SAP's default, named
  // and laid out as GroNext's SAP does (main lines in Address2/Address3).
  rows.shipTo = [
    {
      Address: 'Ship To',
      Address2: `Shop ${1 + (firm.cardCode.length % 9)}, Test Plaza,`,
      Address3: 'Opp. Test Garden,',
      Building: null,
      Street: `${10 + (firm.cardCode.length % 9)} Market Lane`,
      Block: 'Near Test Circle',
      City: 'Ahmedabad',
      ZipCode: '380009',
      State: 'GJ',
      IsDefault: 'Y',
    },
    {
      Address: 'Ship To-Godown,',
      Address2: 'Unit 4, Test Estate,',
      Address3: null,
      Building: '',
      Street: 'Ring Road',
      Block: null,
      City: 'Ahmedabad',
      ZipCode: '380001',
      State: 'GJ',
      IsDefault: 'N',
    },
  ];
  return { firm, rows, documents };
}

function sumLines(lines: SapLineRow[]): bigint {
  const paise = (s: string): bigint => {
    const [w, f = ''] = s.replace('-', '').split('.');
    const v = BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2));
    return s.startsWith('-') ? -v : v;
  };
  return lines.reduce((s, l) => s + paise(l.Debit) - paise(l.Credit), 0n);
}

/** The three dev partners' SAP rows and documents for `today` (pure; nothing is written). */
export function devAccountData(
  today: string,
  catalogue: CatalogueCode[] = syntheticCodes(),
  firms: readonly DevFirm[] = DEV_FIRMS,
): DevFirmData[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('today must be YYYY-MM-DD');
  return firms.map((f) => simulate(f, today, catalogue));
}

// ---------------------------------------------------------------- PDFs and the manifest

const SELLER = 'GroNext (sample document for local development, not a real invoice)';
const SELLER_GSTIN = '24AAAAA9999A1Z0';

async function documentPdf(firm: DevFirm, d: DocRecord): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${d.code} ${d.num}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((ok, fail) => {
    doc.on('end', () => ok());
    doc.on('error', fail);
  });

  const title =
    d.objType === 13
      ? 'TAX INVOICE'
      : d.code === 'GR'
        ? 'CREDIT NOTE (SALES RETURN)'
        : 'CREDIT NOTE';
  doc.font('Helvetica-Bold').fontSize(16).text(title, { align: 'center' });
  doc
    .moveDown(0.5)
    .font('Helvetica')
    .fontSize(9)
    .text(SELLER)
    .text(`GSTIN: ${SELLER_GSTIN}  State: Gujarat (24)`);
  doc.moveDown(0.8);
  const label = d.objType === 13 ? 'Invoice No.' : 'Credit Note No.';
  doc.font('Helvetica-Bold').fontSize(10).text(`${label} ${d.num}`);
  doc
    .font('Helvetica')
    .fontSize(9)
    .text(`Date: ${dmy(d.date)}`);
  if (d.objType === 13) doc.text(`Due date: ${dmy(d.due)}`);
  if (d.against.length > 0) doc.text(`Against invoice: ${d.against.join(', ')}`);
  if (d.reason) doc.text(`Reason: ${d.reason}`);
  if (d.objType === 13)
    doc.text(`IRN: ${createHash('sha256').update(`${firm.cardCode}:${d.num}`).digest('hex')}`);
  doc.moveDown(0.8);
  doc.font('Helvetica-Bold').text('Bill to');
  doc.font('Helvetica').text(firm.name).text(`GSTIN: ${firm.gstin}  State: Gujarat (24)`);
  doc.moveDown(1);

  const cols = [40, 70, 300, 350, 400, 480];
  const row = (cells: string[], bold = false): void => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    cells.forEach((c, i) =>
      doc.text(c, cols[i]!, y, {
        width: (cols[i + 1] ?? 555) - cols[i]! - 6,
        align: i >= 3 ? 'right' : 'left',
      }),
    );
    doc.moveDown(0.4);
  };
  row(['#', 'Description', 'HSN/SAC', 'Qty', 'Rate', 'Amount'], true);
  d.items.forEach((it, i) =>
    row([
      String(i + 1),
      it.name,
      it.hsn,
      String(it.qty),
      inr(it.rate),
      inr(BigInt(it.qty) * it.rate),
    ]),
  );
  doc.moveDown(0.6);
  const gst = d.total - d.taxable;
  const cgst = gst / 2n;
  for (const [k, v] of [
    ['Taxable value', d.taxable],
    ['CGST 9%', cgst],
    ['SGST 9%', gst - cgst],
    ['Total (Rs.)', d.total],
  ] as const)
    row(['', '', '', '', k, inr(v)], k.startsWith('Total'));
  doc
    .moveDown(2)
    .font('Helvetica')
    .fontSize(8)
    .text('Synthetic data: every name, number and amount on this page is made up.', 40);
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

const CSV_HEADER =
  'type,doc_entry,doc_num,doc_date,card_code,status,irn,no_irn_reason,s3_key,uploaded_at,sap_update';

/**
 * The SC-3 answer for one partner (docs/delivery-contract.md): every live invoice with an LR
 * date is pending on its LR day, out for delivery the next day and delivered two days after it
 * (only once that day has come). Invoices without an LR have no Delivery Order yet.
 */
export function devDeliveries(
  cardCode: string,
  rows: SapAccountRows,
  today: string,
): DeliveryFeedResponse {
  const deliveries: DeliveryFeedResponse['deliveries'] = [];
  for (const d of rows.documents) {
    if (d.ObjType !== 13 || d.CANCELED !== 'N' || d.LrDate == null) continue;
    const out = addDays(d.LrDate, 1);
    const done = addDays(d.LrDate, 2);
    if (done <= today)
      deliveries.push({ invoiceDocEntry: d.DocEntry, status: 'delivered', statusOn: done });
    else if (out <= today)
      deliveries.push({ invoiceDocEntry: d.DocEntry, status: 'out_for_delivery', statusOn: out });
    else deliveries.push({ invoiceDocEntry: d.DocEntry, status: 'pending', statusOn: null });
  }
  return { v: 1, cardCode, deliveries };
}

/** Writes `<out>/sap/*.json`, `<out>/pdf/**` and `<out>/deliveries/*.json` (all replaced). */
export async function writeDevAccountData(
  out: string,
  today: string,
  catalogue?: CatalogueCode[],
  firms?: readonly DevFirm[],
): Promise<void> {
  const data = devAccountData(today, catalogue, firms);
  const sapDir = join(out, 'sap');
  const pdfDir = join(out, 'pdf');
  const deliveryDir = join(out, 'deliveries');
  await rm(sapDir, { recursive: true, force: true });
  await rm(pdfDir, { recursive: true, force: true });
  await rm(deliveryDir, { recursive: true, force: true });
  await mkdir(sapDir, { recursive: true });
  await mkdir(deliveryDir, { recursive: true });

  const manifests = new Map<string, string[]>();
  for (const { firm, rows, documents } of data) {
    await writeFile(join(sapDir, `${firm.cardCode}.json`), `${JSON.stringify(rows, null, 1)}\n`);
    await writeFile(
      join(deliveryDir, `${firm.cardCode}.json`),
      `${JSON.stringify(devDeliveries(firm.cardCode, rows, today), null, 1)}\n`,
    );

    const live = documents.filter((d) => d.canceled !== 'C');
    const newest = [...live].filter((d) => d.objType === 13 && d.canceled === 'N').slice(-2);
    // One older document Inkwell never picked up, and one credit note still pending.
    const skipped = live.filter((d) => d.objType === 13 && d.canceled === 'N').at(-12);
    const pending = live.filter((d) => d.objType === 14).at(-1);
    for (const d of live) {
      const type = d.objType === 13 ? 'INV' : 'CN';
      const fy = fyOf(d.date);
      if (d === skipped) continue;
      let status = 'uploaded';
      if (d.canceled === 'Y') status = 'cancelled';
      else if (newest.includes(d)) status = 'waiting_irn';
      else if (d === pending) status = 'pending';
      let key = '';
      if (status === 'uploaded') {
        // Inkwell's keys (docs/pdf-store-contract.md), in the `<DocNum>-<DocEntry>` form it uses
        // when a number repeats, as the three dev firms' numbers can.
        key = `${type === 'INV' ? 'invoices' : 'credit-notes'}/${fy}/${d.num}-${d.entry}.pdf`;
        await mkdir(dirname(join(pdfDir, key)), { recursive: true });
        await writeFile(join(pdfDir, key), await documentPdf(firm, d));
      }
      // As Inkwell writes them: irn Y / N, uploaded_at 'yyyy-MM-dd HH:mm:ss' (IST).
      const irn = type === 'INV' && status !== 'waiting_irn' ? 'Y' : 'N';
      const uploadedAt = status === 'uploaded' ? `${addDays(d.date, 1)} 02:00:00` : '';
      const list = manifests.get(fy) ?? [];
      list.push(
        [type, d.entry, d.num, d.date, firm.cardCode, status, irn, '', key, uploadedAt, ''].join(
          ',',
        ),
      );
      manifests.set(fy, list);
    }
  }
  for (const [fy, lines] of manifests) {
    const dir = join(pdfDir, 'manifest', fy);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'documents.csv'), `${[CSV_HEADER, ...lines].join('\n')}\n`);
  }
}

// ---------------------------------------------------------------- CLI

function istToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      today: { type: 'string' },
      catalogue: { type: 'string' },
    },
  });
  const out = resolve(values.out ?? DEFAULT_OUT);
  const today = values.today ?? istToday();
  const catalogue = readCatalogueCodes(resolve(values.catalogue ?? DEFAULT_CATALOGUE_OUT));
  await writeDevAccountData(out, today, catalogue);
  console.log(
    `dev-account-fixtures: wrote ${DEV_FIRMS.length} partners for ${today} to ${out}` +
      ` (item codes from ${catalogue ? 'the catalogue feed.json' : 'the synthetic catalogue'})`,
  );
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((err: unknown) => {
    console.error(`dev-account-fixtures: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
