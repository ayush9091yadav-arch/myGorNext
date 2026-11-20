import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { formatDmy, formatDrCr, formatInr, type LedgerStatement, toPaise } from '@mygronext/shared';
import PDFDocument from 'pdfkit';

/*
 * The ledger statement as an A4 PDF (Ruling 79): GroNext letterhead, Inter embedded from
 * @fontsource/inter (never a system or standard-14 font), lines with running balance only.
 * No overdue, due date or ageing anywhere: that is the Outstanding page's job.
 *
 * Inter's "latin" subset has no ₹ (U+20B9); its "latin-ext" subset has. Every string is drawn
 * in runs: characters of the latin subset in the latin file, everything else in latin-ext.
 */

export interface LedgerPdfHeader {
  firmName: string;
  cardCode: string;
  gstin: string | null;
  asOf: Date;
}

const require = createRequire(import.meta.url);
const font = (subset: 'latin' | 'latin-ext', weight: 400 | 600): string =>
  require.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-normal.woff`);
const FONTS = {
  regular: font('latin', 400),
  semibold: font('latin', 600),
  regularExt: font('latin-ext', 400),
  semiboldExt: font('latin-ext', 600),
};
const LOGO = fileURLToPath(new URL('../../assets/gronext-logo.png', import.meta.url));
let logo: Buffer | undefined;

const PAGE = { width: 595.28, height: 841.89 }; // A4 portrait, points
const M = 40; // margin
const W = PAGE.width - 2 * M;
const FOOTER_Y = PAGE.height - M + 10;
const BOTTOM = PAGE.height - M - 14; // last baseline area for table rows
const ROW_H = 14;
const SIZE = 8;
const INK = '#1a1f2b';
const MUTED = '#5b6474';
const RULE = '#d9dde4';
const BAND = '#eef1f5';

/** Code points in Inter's latin subset (its CSS unicode-range). */
function inLatin(c: number): boolean {
  return (
    c <= 0xff ||
    c === 0x131 ||
    c === 0x152 ||
    c === 0x153 ||
    c === 0x2bb ||
    c === 0x2bc ||
    c === 0x2c6 ||
    c === 0x2da ||
    c === 0x2dc ||
    c === 0x304 ||
    c === 0x308 ||
    c === 0x329 ||
    (c >= 0x2000 && c <= 0x206f) ||
    c === 0x20ac ||
    c === 0x2122 ||
    c === 0x2191 ||
    c === 0x2193 ||
    c === 0x2212 ||
    c === 0x2215 ||
    c === 0xfeff ||
    c === 0xfffd
  );
}

type Doc = PDFKit.PDFDocument;
type Weight = 'regular' | 'semibold';
interface TextOpts {
  size?: number;
  weight?: Weight;
  color?: string;
  width?: number;
  align?: 'left' | 'right' | 'center';
}

/** Splits text into runs of the latin and latin-ext subsets. */
function runs(text: string): { t: string; ext: boolean }[] {
  const out: { t: string; ext: boolean }[] = [];
  for (const ch of text) {
    const ext = !inLatin(ch.codePointAt(0) ?? 0);
    const last = out.at(-1);
    if (last !== undefined && last.ext === ext) last.t += ch;
    else out.push({ t: ch, ext });
  }
  return out;
}

const fontOf = (weight: Weight, ext: boolean): string =>
  weight === 'semibold'
    ? ext
      ? FONTS.semiboldExt
      : FONTS.semibold
    : ext
      ? FONTS.regularExt
      : FONTS.regular;

function widthOf(doc: Doc, text: string, size: number, weight: Weight): number {
  let w = 0;
  for (const r of runs(text))
    w += doc.font(fontOf(weight, r.ext)).fontSize(size).widthOfString(r.t);
  return w;
}

/** Cuts text to fit `width`, ending in an ellipsis when cut. */
function fit(doc: Doc, text: string, width: number, size: number, weight: Weight): string {
  if (widthOf(doc, text, size, weight) <= width) return text;
  // Width grows with the prefix length: binary-search the longest prefix + "…" that fits,
  // O(log n) measurements instead of one per dropped character.
  const chars = [...text];
  const fits = (n: number): boolean =>
    widthOf(doc, `${chars.slice(0, n).join('')}…`, size, weight) <= width;
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join('').trimEnd()}…`;
}

/** One line of text at (x, y), never wrapped and never starting a page. */
function put(doc: Doc, text: string, x: number, y: number, o: TextOpts = {}): void {
  const size = o.size ?? SIZE;
  const weight = o.weight ?? 'regular';
  const t = o.width === undefined ? text : fit(doc, text, o.width, size, weight);
  const tw = widthOf(doc, t, size, weight);
  let cx = x;
  if (o.width !== undefined && o.align === 'right') cx = x + o.width - tw;
  if (o.width !== undefined && o.align === 'center') cx = x + (o.width - tw) / 2;
  doc.fillColor(o.color ?? INK);
  for (const r of runs(t)) {
    doc.font(fontOf(weight, r.ext)).fontSize(size);
    doc.text(r.t, cx, y, { lineBreak: false });
    cx += doc.widthOfString(r.t);
  }
}

/** Amount without the ₹ sign (the column header carries it). */
const plain = (m: string): string => formatInr(m).replace('₹', '');
const plainDrCr = (m: string): string => formatDrCr(m).replace('₹', '');

/** "20-11-2026 11:15" in IST (UTC+5:30, no DST). */
function istDateTime(d: Date): string {
  const t = new Date(d.getTime() + 330 * 60_000).toISOString();
  return `${formatDmy(t.slice(0, 10))} ${t.slice(11, 16)}`;
}

const COLS = [
  { key: 'date', title: 'Date', w: 56, align: 'left' },
  { key: 'doc', title: 'Document', w: 84, align: 'left' },
  { key: 'part', title: 'Particulars', w: 0, align: 'left' },
  { key: 'debit', title: 'Debit (₹)', w: 70, align: 'right' },
  { key: 'credit', title: 'Credit (₹)', w: 70, align: 'right' },
  { key: 'bal', title: 'Balance (₹)', w: 88, align: 'right' },
] as const;
type ColKey = (typeof COLS)[number]['key'];
const GAP = 6;
const PART_W = W - COLS.reduce((s, c) => s + c.w, 0) - GAP * (COLS.length - 1);
const colW = (c: (typeof COLS)[number]): number => (c.key === 'part' ? PART_W : c.w);

function row(
  doc: Doc,
  y: number,
  cells: Partial<Record<ColKey, string>>,
  o: { weight?: Weight; color?: string; band?: boolean } = {},
): void {
  if (o.band === true) doc.rect(M, y - 3, W, ROW_H).fill(BAND);
  let x = M;
  for (const c of COLS) {
    const v = cells[c.key];
    if (v !== undefined && v !== '')
      put(doc, v, x, y, {
        width: colW(c),
        align: c.align,
        ...(o.weight !== undefined && { weight: o.weight }),
        ...(o.color !== undefined && { color: o.color }),
      });
    x += colW(c) + GAP;
  }
  doc
    .moveTo(M, y + ROW_H - 3)
    .lineTo(M + W, y + ROW_H - 3)
    .lineWidth(0.5)
    .strokeColor(RULE)
    .stroke();
}

function tableHeader(doc: Doc, y: number): number {
  const cells: Partial<Record<ColKey, string>> = {};
  for (const c of COLS) cells[c.key] = c.title;
  row(doc, y, cells, { weight: 'semibold', band: true });
  return y + ROW_H + 2;
}

/** Page 1: letterhead, partner, period, as-of and the summary; returns the table's top y. */
function letterhead(doc: Doc, s: LedgerStatement, h: LedgerPdfHeader): number {
  logo ??= readFileSync(LOGO);
  doc.image(logo, M, M, { width: 120 });
  put(doc, 'Ledger statement', M, M + 4, {
    size: 16,
    weight: 'semibold',
    width: W,
    align: 'right',
  });
  put(doc, `Period ${formatDmy(s.from)} to ${formatDmy(s.to)}`, M, M + 26, {
    size: 9,
    color: MUTED,
    width: W,
    align: 'right',
  });

  let y = M + 56;
  put(doc, h.firmName, M, y, { size: 12, weight: 'semibold', width: W * 0.6 });
  y += 17;
  const ids = [`Code ${h.cardCode}`, ...(h.gstin === null ? [] : [`GSTIN ${h.gstin}`])];
  put(doc, ids.join('    '), M, y, { size: 9, color: MUTED, width: W * 0.6 });
  y += 13;
  put(doc, `As of ${istDateTime(h.asOf)} IST`, M, y, { size: 9, color: MUTED, width: W * 0.6 });

  // summary, right column
  const sx = M + W * 0.6;
  const sw = W * 0.4;
  const sum: [string, string][] = [
    ['Opening balance', formatDrCr(s.opening)],
    ['Debit total', formatInr(s.debit)],
    ['Credit total', formatInr(s.credit)],
    ['Closing balance', formatDrCr(s.closing)],
  ];
  let sy = M + 56;
  for (const [label, value] of sum) {
    const strong = label === 'Closing balance';
    put(doc, label, sx, sy, { size: 9, color: strong ? INK : MUTED, width: sw / 2 });
    put(doc, value, sx + sw / 2, sy, {
      size: 9,
      weight: strong ? 'semibold' : 'regular',
      width: sw / 2,
      align: 'right',
    });
    sy += 13;
  }
  return Math.max(y, sy) + 20;
}

/** Continuation pages: a one-line reminder of whose statement it is. */
function continuation(doc: Doc, s: LedgerStatement, h: LedgerPdfHeader): number {
  put(
    doc,
    `${h.firmName}  ·  Ledger statement  ·  ${formatDmy(s.from)} to ${formatDmy(s.to)}`,
    M,
    M,
    { size: 8, color: MUTED, width: W },
  );
  return M + 20;
}

/** Renders the statement (from AccountRepo.buildLedger) as an A4 PDF. */
export function renderLedgerPdf(
  statement: LedgerStatement,
  header: LedgerPdfHeader,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'portrait',
    margin: M,
    bufferPages: true,
    font: FONTS.regular,
    info: { Title: 'Ledger statement', Author: 'GroNext', Subject: header.cardCode },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  let y = tableHeader(doc, letterhead(doc, statement, header));
  const next = (): void => {
    if (y + ROW_H <= BOTTOM) return;
    doc.addPage();
    y = tableHeader(doc, continuation(doc, statement, header));
  };

  next();
  row(
    doc,
    y,
    { date: formatDmy(statement.from), part: 'Opening balance', bal: plainDrCr(statement.opening) },
    {
      weight: 'semibold',
    },
  );
  y += ROW_H;
  for (const l of statement.lines) {
    next();
    row(
      doc,
      y,
      {
        date: formatDmy(l.date),
        doc: [l.code, l.number].filter((v) => v !== null && v !== '').join(' '),
        part: l.cancelled ? `${l.narration} (cancelled)` : l.narration,
        debit: toPaise(l.debit) === 0n ? '' : plain(l.debit),
        credit: toPaise(l.credit) === 0n ? '' : plain(l.credit),
        bal: plainDrCr(l.balance),
      },
      l.cancelled ? { color: MUTED } : {},
    );
    y += ROW_H;
  }
  next();
  row(
    doc,
    y,
    { part: 'Total', debit: plain(statement.debit), credit: plain(statement.credit) },
    {
      weight: 'semibold',
    },
  );
  y += ROW_H;
  next();
  row(
    doc,
    y,
    { date: formatDmy(statement.to), part: 'Closing balance', bal: plainDrCr(statement.closing) },
    {
      weight: 'semibold',
      band: true,
    },
  );

  // Footer on every page; the bottom margin is lifted so the footer never starts a page.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    put(doc, 'Generated on myGroNext', M, FOOTER_Y, { size: 7, color: MUTED, width: W / 2 });
    put(doc, `Page ${i - range.start + 1} of ${range.count}`, M + W / 2, FOOTER_Y, {
      size: 7,
      color: MUTED,
      width: W / 2,
      align: 'right',
    });
  }
  doc.end();
  return done;
}
