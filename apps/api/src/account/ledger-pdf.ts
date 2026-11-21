import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  formatDmy,
  formatDrCr,
  formatInr,
  ledgerParticulars,
  type LedgerStatement,
  toPaise,
} from '@mygronext/shared';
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
const LOGO = fileURLToPath(new URL('../../assets/mygronext-logo.png', import.meta.url));
let logo: Buffer | undefined;

const PAGE = { width: 595.28, height: 841.89 }; // A4 portrait, points
const M = 40; // margin
const W = PAGE.width - 2 * M;
const FOOTER_Y = PAGE.height - M + 10;
const BOTTOM = PAGE.height - M - 14; // last baseline area for table rows
const ROW_H = 14;
/** Each extra line of a wrapped Particulars cell adds this much to its row. */
const LINE_H = 10;
/** Particulars wrap onto at most this many lines; only a longer text is cut (with "…"). */
const MAX_LINES = 3;
const SIZE = 8;
/** Inter's tabular figures: every digit has one width, so right-aligned amounts line up. */
const FEATURES: PDFKit.Mixins.OpenTypeFeatures[] = ['tnum'];
/**
 * Only figures (amounts, dates, "Dr"/"Cr") are shaped with tnum: PDFKit does not cache a
 * layout made with features, and shaping every narration that way is ~10x slower.
 */
const FIGURES = /^[\d.,\-₹ ]*(?:Dr|Cr)?$/;
const featuresOf = (t: string): { features?: PDFKit.Mixins.OpenTypeFeatures[] } =>
  FIGURES.test(t) ? { features: FEATURES } : {};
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

/** The part of PDFKit's embedded font object that shapes text (not in its public types). */
interface ShapingFont {
  layout(text: string, features?: unknown, onlyWidth?: boolean): unknown;
}

/**
 * PDFKit caches a shaped word only when no OpenType feature is asked for; with tnum every
 * figure would be shaped again on every draw and measure (~10x slower for a long ledger).
 * Caches tnum layouts per font of this document, keyed by the text (features are always tnum).
 */
function cacheFeatureLayouts(doc: Doc): void {
  for (const f of Object.values(FONTS)) {
    doc.font(f);
    const font = (doc as unknown as { _font: ShapingFont })._font;
    const plain = font.layout.bind(font);
    const cache = new Map<string, unknown>();
    font.layout = (text, features, onlyWidth) => {
      if (features === undefined) return plain(text, features, onlyWidth);
      let run = cache.get(text);
      if (run === undefined) {
        run = plain(text, features, false);
        cache.set(text, run);
      }
      return run;
    };
  }
  doc.font(FONTS.regular);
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
    w += doc.font(fontOf(weight, r.ext)).fontSize(size).widthOfString(r.t, featuresOf(text));
  // Measured with the same features `put` draws with: featuresOf(whole text).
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

/**
 * Word-wraps `text` into lines of at most `width` (a word longer than a line is split by
 * characters). Beyond `maxLines`, the last line is cut with an ellipsis.
 */
function wrap(
  doc: Doc,
  text: string,
  width: number,
  size: number,
  weight: Weight,
  maxLines = MAX_LINES,
): string[] {
  if (widthOf(doc, text, size, weight) <= width) return [text];
  // Each word is measured once; a line's width is its words plus the spaces between them.
  const cache = new Map<string, number>();
  const w = (t: string): number => {
    let v = cache.get(t);
    if (v === undefined) {
      v = widthOf(doc, t, size, weight);
      cache.set(t, v);
    }
    return v;
  };
  const space = w(' ');
  const lines: string[] = [];
  let cur = '';
  let curW = 0;
  for (const word of text.split(/\s+/).filter((x) => x !== '')) {
    if (lines.length >= maxLines) break;
    const ww = w(word);
    if (cur !== '' && curW + space + ww <= width) {
      cur += ` ${word}`;
      curW += space + ww;
      continue;
    }
    if (cur !== '') lines.push(cur);
    cur = word;
    curW = ww;
    // a word wider than the column: split it by characters
    while (curW > width && lines.length < maxLines) {
      const chars = [...cur];
      let n = 0;
      let acc = 0;
      while (n < chars.length && acc + w(chars[n] ?? '') <= width) acc += w(chars[n++] ?? '');
      n = Math.max(1, n);
      lines.push(chars.slice(0, n).join(''));
      cur = chars.slice(n).join('');
      curW = w(cur);
    }
  }
  if (cur !== '') lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines - 1);
  return [...kept, fit(doc, lines.slice(maxLines - 1).join(' '), width, size, weight)];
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
  // Draw with exactly the features the text was measured (and wrapped) with: tnum only for
  // figure-only strings, else narrations would be drawn wider than measured.
  const feat = featuresOf(t);
  for (const r of runs(t)) {
    doc.font(fontOf(weight, r.ext)).fontSize(size);
    doc.text(r.t, cx, y, { lineBreak: false, ...feat });
    cx += doc.widthOfString(r.t, feat);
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
  { key: 'doc', title: 'Document', w: 68, align: 'left' },
  { key: 'part', title: 'Particulars', w: 0, align: 'left' },
  { key: 'debit', title: 'Debit (₹)', w: 64, align: 'right' },
  { key: 'credit', title: 'Credit (₹)', w: 64, align: 'right' },
  { key: 'bal', title: 'Balance (₹)', w: 88, align: 'right' },
] as const;
type ColKey = (typeof COLS)[number]['key'];
const GAP = 6;
const PART_W = W - COLS.reduce((s, c) => s + c.w, 0) - GAP * (COLS.length - 1);
const colW = (c: (typeof COLS)[number]): number => (c.key === 'part' ? PART_W : c.w);
/** Layout facts for tests (the Particulars column width in points). */
export const LEDGER_PDF_LAYOUT = { particularsWidth: PART_W } as const;

/** The Particulars text of a row as its wrapped lines (one line for every other cell). */
const partLines = (doc: Doc, text: string | undefined, weight: Weight = 'regular'): string[] =>
  text === undefined || text === '' ? [] : wrap(doc, text, PART_W, SIZE, weight);

/** A row's height for its number of Particulars lines. */
const rowHeight = (lines: number): number => ROW_H + Math.max(0, lines - 1) * LINE_H;

/**
 * One table row. Particulars may wrap (up to MAX_LINES lines, the row grows); every other cell
 * is one line on the row's first line. Returns the row's height.
 */
function row(
  doc: Doc,
  y: number,
  cells: Partial<Record<ColKey, string>>,
  o: { weight?: Weight; color?: string; band?: boolean } = {},
  part: string[] = partLines(doc, cells.part, o.weight),
): number {
  const h = rowHeight(part.length);
  if (o.band === true) doc.rect(M, y - 3, W, h).fill(BAND);
  const style = {
    ...(o.weight !== undefined && { weight: o.weight }),
    ...(o.color !== undefined && { color: o.color }),
  };
  let x = M;
  for (const c of COLS) {
    if (c.key === 'part') {
      part.forEach((t, i) => put(doc, t, x, y + i * LINE_H, { width: colW(c), ...style }));
    } else {
      const v = cells[c.key];
      if (v !== undefined && v !== '')
        put(doc, v, x, y, { width: colW(c), align: c.align, ...style });
    }
    x += colW(c) + GAP;
  }
  doc
    .moveTo(M, y + h - 3)
    .lineTo(M + W, y + h - 3)
    .lineWidth(0.5)
    .strokeColor(RULE)
    .stroke();
  return h;
}

function tableHeader(doc: Doc, y: number): number {
  const cells: Partial<Record<ColKey, string>> = {};
  for (const c of COLS) cells[c.key] = c.title;
  return y + row(doc, y, cells, { weight: 'semibold', band: true }) + 2;
}

/** Page 1: letterhead, partner, period, as-of and the summary; returns the table's top y. */
function letterhead(doc: Doc, s: LedgerStatement, h: LedgerPdfHeader): number {
  logo ??= readFileSync(LOGO);
  doc.image(logo, M, M + 2, { width: 132 }); // myGroNext lockup (option A), 600x105 px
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

  cacheFeatureLayouts(doc);
  let y = tableHeader(doc, letterhead(doc, statement, header));
  /** Draws a row, first starting a new page when it would not fit on this one. */
  const add = (
    cells: Partial<Record<ColKey, string>>,
    o: { weight?: Weight; color?: string; band?: boolean } = {},
  ): void => {
    const part = partLines(doc, cells.part, o.weight);
    if (y + rowHeight(part.length) > BOTTOM) {
      doc.addPage();
      y = tableHeader(doc, continuation(doc, statement, header));
    }
    y += row(doc, y, cells, o, part);
  };

  add(
    { date: formatDmy(statement.from), part: 'Opening balance', bal: plainDrCr(statement.opening) },
    { weight: 'semibold' },
  );
  for (const l of statement.lines)
    add(
      {
        date: formatDmy(l.date),
        doc: [l.code, l.number].filter((v) => v !== null && v !== '').join(' '),
        part: ledgerParticulars(l),
        debit: toPaise(l.debit) === 0n ? '' : plain(l.debit),
        credit: toPaise(l.credit) === 0n ? '' : plain(l.credit),
        bal: plainDrCr(l.balance),
      },
      l.cancelled ? { color: MUTED } : {},
    );
  add(
    { part: 'Total', debit: plain(statement.debit), credit: plain(statement.credit) },
    { weight: 'semibold' },
  );
  add(
    { date: formatDmy(statement.to), part: 'Closing balance', bal: plainDrCr(statement.closing) },
    { weight: 'semibold', band: true },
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
