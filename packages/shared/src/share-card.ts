import { brandLogo } from './brand-kit.js';
import { modelText } from './product-page.js';
import type { ShareableProduct } from './product-share.js';
import { explainOffers, type ExplainOffer } from './offer-explainer.js';
import { bankLogo, upiLogo } from './bank-match.js';

/*
 * The customer share card (owner 27-11-2026, mocks customer-card-v3): a 1080 x 1350 picture of one
 * product in white and ink, with the dealer's own firm name, phone and city at the foot. NO price,
 * NO stock, NO GroNext name or logo, no colour. The pure part is here: the key figures read from
 * the product, the name's line breaks and every position. The web draws the list of items on a
 * canvas, the phone as an SVG (react-native-svg) turned into a PNG. Ported from Sales Connect's
 * shareCard.mjs.
 */

export const SHARE_CARD = { w: 1080, h: 1350, padX: 72, padTop: 68, padBottom: 60 } as const;
export const CARD_INK = '#111111';
export const CARD_MUTE = '#66665f';
export const CARD_RULE = '#dcdcd7';
const MORE_INK = '#2b2b28';

const num = (s: string): string => String(Number(s)); // "07" -> "7", "1.50" -> "1.5"

// ---- key figures -----------------------------------------------------------------------------------------------

export interface Figure {
  key: string;
  value: string;
  label: string;
}

/** What the figures are read from: the name, SAP's warranty text and any short spec words. */
export interface FactsItem {
  name: string;
  warranty?: string | null;
  specs?: readonly string[];
}

/** "1 Year + 10 Years" style text from the warranty field -> "1+10 yrs"; what cannot be read short is left out. */
export function warrantyFigure(text: string | null | undefined): string | null {
  const t = String(text ?? '').trim();
  if (!/[a-z0-9]/i.test(t)) return null;
  const plus = t.match(/(\d+)\s*(?:y\w*)?\s*\+\s*(\d+)/i);
  if (plus) return `${plus[1]}+${plus[2]} yrs`;
  const one = t.match(/^(\d+)\s*(?:y|yr|yrs|year|years)\b/i);
  if (one) return `${one[1]} ${one[1] === '1' ? 'yr' : 'yrs'}`;
  return null;
}

function storage(name: string): { ram: string | null; disk: string | null } {
  // a size stands on its own ("8Gb", "/512Gb Ssd", "+1Tb"): never inside a model code (BAS-V123TBFG5 is not 123 TB)
  const hits = [
    ...name.matchAll(
      /(?<![a-z0-9.-])(\d{1,4})\s?(gb|tb)(?:\s*(ssd|hdd|emmc|nvme)\b|(?![a-z0-9]))/gi,
    ),
  ];
  const gb = (h: RegExpMatchArray) => Number(h[1]) * (h[2]!.toLowerCase() === 'tb' ? 1024 : 1);
  const label = (h: RegExpMatchArray) => `${h[1]} ${h[2]!.toUpperCase()}`;
  const disk = hits.find((h) => h[3]) ?? hits.find((h) => gb(h) >= 128);
  const ram = hits.find((h) => h !== disk && gb(h) <= 128 && !h[3]);
  return { ram: ram ? label(ram) : null, disk: disk ? label(disk) : null };
}

/** The figures the product's name and warranty give, in the order they could be shown. */
export function findFigures(item: FactsItem): Figure[] {
  const name = String(item.name || '');
  const found: Record<string, { value: string; label: string }> = {};
  const { ram, disk } = storage(name);
  const laptop = Boolean(ram || disk);
  const inch =
    name.match(/(\d{2,3}(?:\.\d)?)\s*(?:"|″|”|inch\b|in\b)/i) ??
    name.match(/(?<![\w.-])(\d{2,3})(?=\s*(?:mini\s?led|qled|oled|uhd|4k|fhd|led\b))/i);
  const res = name.match(/\b(4k|uhd|fhd|full\s?hd|hd)\b/i);
  const panel =
    name.match(/(?<![a-z])(mini\s?led|qled|oled)(?![a-z])/i) ?? name.match(/\b(led)\b/i);
  const litre = name.match(/(?<![\d.])(\d{2,4})\s?(?:ltrs?|litres?|l)\b/i);
  const ton = name.match(/(\d(?:\.\d)?)\s?(?:ton|tr)\b/i);
  const kg = name.match(/(?<![\d.])(\d{1,2}(?:\.\d)?)\s?kg\b/i);
  const star = name.match(/(\d)\s?star/i);
  const warranty = warrantyFigure(item.warranty);
  const screen = inch ? `${num(inch[1]!)}″` : null;
  const resolution = res
    ? /^4k|uhd/i.test(res[1]!)
      ? '4K'
      : /^f/i.test(res[1]!) || /full/i.test(res[1]!)
        ? 'Full HD'
        : 'HD'
    : null;
  if (ram) found.ram = { value: ram, label: 'Memory' };
  if (disk) found.disk = { value: disk, label: /ssd/i.test(name) ? 'SSD storage' : 'Storage' };
  if (laptop && screen)
    found.screen = {
      value: screen,
      label: resolution === 'Full HD' ? 'Full HD display' : 'Display',
    };
  if (!laptop && screen) found.screen = { value: screen, label: 'Screen size' };
  if (!laptop && resolution) found.resolution = { value: resolution, label: 'Resolution' };
  if (!laptop && panel)
    found.panel = {
      value: /mini/i.test(panel[1]!) ? 'Mini LED' : panel[1]!.toUpperCase(),
      label: 'Panel',
    };
  if (!laptop && litre) found.litre = { value: `${litre[1]} L`, label: 'Capacity' };
  if (ton) found.ton = { value: `${num(ton[1]!)} Ton`, label: 'Capacity' };
  if (kg) found.kg = { value: `${num(kg[1]!)} kg`, label: 'Capacity' };
  if (star) found.star = { value: `${star[1]} Star`, label: 'Energy rating' };
  if (warranty) found.warranty = { value: warranty, label: 'Warranty' };
  const order = laptop
    ? ['ram', 'disk', 'screen', 'warranty']
    : ['litre', 'ton', 'kg', 'screen', 'resolution', 'panel', 'star', 'warranty'];
  return order.filter((k) => found[k]).map((k) => ({ key: k, ...found[k]! }));
}

const FEATURES = [
  'Google TV',
  'Android TV',
  'Smart TV',
  'Dolby Vision',
  'Dolby Atmos',
  'Convertible',
  'Inverter',
  'Frost Free',
  'Double Door',
  'Single Door',
  'Direct Cool',
  'Front Load',
  'Top Load',
  'Semi Automatic',
  'Fully Automatic',
  'Backlit Kbd',
  'Wi-Fi',
  'Split',
  'Window',
];

/** Up to 3 figures for the row (any known one, owner 28-11) and the one line of secondary specs. */
export function cardFacts(item: FactsItem): { figures: Figure[]; more: string } {
  const all = findFigures(item);
  // owner 28-11 ("this looks empty"): one known figure is shown big too ("15 L Capacity")
  const figures = all.slice(0, 3);
  const shown = new Set(figures.map((f) => f.key));
  const name = String(item.name || '');
  const parts: string[] = [];
  const inside = [...name.matchAll(/\(([^()]*)\)/g)].map((m) => m[1]).join('/');
  if (inside.includes('/')) {
    // laptops: the bracket holds "Core 5-120U/16Gb/512Gb Ssd/Backlit Kbd/15.6" FHD/W11+Office 2024/Silver"
    const used = /^\d+\s?(gb|tb)\b|^\d+\s?(gb|tb)\s*(ssd|hdd)|^\d{2}(\.\d)?\s*("|″|”)/i;
    for (const p of inside
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (shown.has('ram') && /^\d+\s?gb$/i.test(p)) continue;
      if (shown.has('disk') && /^\d+\s?(gb|tb)\s*(ssd|hdd|nvme|emmc)/i.test(p)) continue;
      if (shown.has('screen') && /^\d{2}(\.\d)?\s*("|″|”)/.test(p)) continue;
      if (!used.test(p) || figures.length === 0) parts.push(p);
    }
  } else {
    for (const f of FEATURES)
      if (new RegExp(`(^|[^a-z])${f.replace(/ /g, '[\\s-]?')}([^a-z]|$)`, 'i').test(name))
        parts.push(f);
  }
  if (figures.length === 0) {
    // too little to show as figures: say what is known in the line
    const known = all.map((f) => f.value);
    const flat = (s: string) => s.replace(/\s/g, '').toLowerCase();
    const extra = (item.specs ?? []).filter((s) => !known.some((k) => flat(k) === flat(String(s))));
    parts.unshift(...known, ...extra);
  }
  const seen = new Set<string>();
  const unique = parts.filter((p) => !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
  return { figures, more: unique.join(' · ') };
}

// ---- line breaking -----------------------------------------------------------------------------------------------

export interface NamePiece {
  text: string;
  space: boolean;
}

/** The name as pieces that may start a line: after a space or after a "/" (the "/" stays on the line before). */
export function nameBreaks(text: string): NamePiece[] {
  const pieces: NamePiece[] = [];
  for (const word of String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)) {
    const bits = word.split(/(?<=\/)(?=.)/);
    bits.forEach((bit, i) => pieces.push({ text: bit, space: i === 0 && pieces.length > 0 }));
  }
  return pieces;
}

function greedy(pieces: NamePiece[], width: number, measure: (t: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  const put = (piece: NamePiece) => {
    const joined = line ? (piece.space ? `${line} ${piece.text}` : line + piece.text) : piece.text;
    if (!line || measure(joined) <= width) {
      line = joined;
      return;
    }
    lines.push(line);
    line = piece.text;
  };
  for (const piece of pieces) {
    if (measure(piece.text) <= width) {
      put(piece);
      continue;
    }
    // a piece wider than the line (a long model code): cut it by characters
    let rest = piece.text;
    let first = true;
    while (rest) {
      let n = rest.length;
      while (n > 1 && measure(rest.slice(0, n)) > width) n--;
      put({ text: rest.slice(0, n), space: first && piece.space });
      rest = rest.slice(n);
      if (rest) {
        lines.push(line);
        line = '';
      }
      first = false;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Wrapped lines, balanced: as many lines as a plain wrap needs, each about as wide (CSS text-wrap: balance). */
export function wrapBalanced(
  text: string,
  width: number,
  measure: (t: string) => number,
): string[] {
  const pieces = nameBreaks(text);
  const base = greedy(pieces, width, measure);
  if (base.length < 2) return base;
  let lo = 0;
  let hi = width;
  let best = base;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const lines = greedy(pieces, mid, measure);
    if (lines.length > base.length) lo = mid;
    else {
      best = lines;
      hi = mid;
    }
  }
  return best;
}

/** Plain wrap (not balanced), for the secondary specs line. */
export const wrapPlain = (text: string, width: number, measure: (t: string) => number): string[] =>
  greedy(nameBreaks(String(text)), width, measure);

// ---- trimming the photo's white margins ----------------------------------------------------------------------------

/** The box of the pixels that are not near-white; null when the picture is blank. data = RGBA bytes. */
export function trimBounds(
  data: ArrayLike<number>,
  w: number,
  h: number,
  threshold = 244,
): { x: number; y: number; w: number; h: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const solid =
        data[i + 3]! > 12 &&
        (data[i]! < threshold || data[i + 1]! < threshold || data[i + 2]! < threshold);
      if (solid) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(w, h) * 0.01);
  const x = Math.max(0, x0 - pad);
  const y = Math.max(0, y0 - pad);
  return { x, y, w: Math.min(w, x1 + pad + 1) - x, h: Math.min(h, y1 + pad + 1) - y };
}

// ---- layout ----------------------------------------------------------------------------------------------------

export const CARD_LOGO_H = 64;
const LOGO_MAX_W = 300;

export interface CardFont {
  size: number;
  weight: number;
  /** Letter spacing in em. */
  ls: number;
}

export const CARD_FONTS = {
  // owner 28-11 ("the text is different"): Safari's canvas drew the tight tracking squeezed;
  // near-normal tracking reads the same on the laptop, the phone and the shared PNG
  brand: { size: 34, weight: 700, ls: 0.12 },
  name: (size: number): CardFont => ({ size, weight: 700, ls: -0.01 }),
  model: { size: 25, weight: 500, ls: 0.01 },
  figure: { size: 56, weight: 700, ls: -0.015 },
  label: { size: 22, weight: 500, ls: 0 },
  more: { size: 26, weight: 400, ls: 0 },
  small: { size: 22, weight: 500, ls: 0.02 },
  firm: { size: 50, weight: 700, ls: -0.01 },
  phone: { size: 38, weight: 600, ls: 0 },
  offerHead: { size: 26, weight: 700, ls: 0 },
  offerAmt: { size: 30, weight: 700, ls: 0 },
  offerSub: { size: 22, weight: 500, ls: 0 },
  chip: { size: 22, weight: 600, ls: 0 },
  city: { size: 26, weight: 500, ls: 0 },
} as const;

/** The offers block's accent (Amazon's deal orange). */
export const CARD_OFFER = '#C45500';

export interface CardData {
  name: string;
  model?: string | null;
  /** The brand's name, drawn in bold capitals when there is no logo. */
  brand?: string | null;
  figures: readonly Figure[];
  more: string;
  firm: string;
  phone: string;
  city?: string | null;
  /** The (trimmed) photo's size; null: no photo. */
  photo: { w: number; h: number } | null;
  /** The brand logo's size; null: the name is drawn as text. */
  logo: { w: number; h: number } | null;
  /** Owner 28-11 ("add customer offers", a tick): the customer offers; none: no block. */
  offers?: readonly CardOffer[];
}

/**
 * One customer offer on the card (owner 28-11, "the image of bank upi etc"): the banks' or UPI's
 * logos as the explainer shows them, a bank without art as its name in a chip, then the line.
 */
export interface CardOffer {
  /** "₹250 cashback", "Up to ₹15,000 cashback on bills from ₹39,999". */
  text: string;
  /** "on these cards", "on UPI payments", "3, 6 or 9 months"… */
  sub: string;
  chips: (
    { kind: 'art'; uri: string; aspect: number; name: string } | { kind: 'name'; name: string }
  )[];
}

export type CardItem =
  | {
      type: 'text';
      text: string;
      font: CardFont;
      x: number;
      y: number;
      color: string;
      align: 'left' | 'right';
    }
  | { type: 'logo'; x: number; y: number; w: number; h: number }
  | { type: 'rule'; x: number; y: number; w: number; t: number; color: string }
  | { type: 'vrule'; x: number; y: number; h: number; t: number; color: string }
  | { type: 'phoneIcon'; x: number; y: number; size: number }
  /** a white chip with a hairline edge (a bank or UPI) */
  | { type: 'chip'; x: number; y: number; w: number; h: number }
  /** a bank's or UPI's logo (a data URI) */
  | { type: 'art'; uri: string; x: number; y: number; w: number; h: number };

export interface CardLayout {
  items: CardItem[];
  photoBox: { x: number; y: number; w: number; h: number } | null;
  nameLines: string[];
  moreLines: string[];
  figures: Figure[];
  nameSize: number;
  width: number;
  height: number;
}

/** The phone icon's line drawing, in a 24 x 24 box (stroke 2, round caps). */
export const PHONE_ICON_PATH =
  'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z';

/**
 * Every position of the card. `measure(text, font)` gives a text's width in px (the canvas's, or
 * an estimate on the phone). Items are drawn in order; the photo goes in `photoBox`.
 */
export function layoutCard(
  data: CardData,
  measure: (text: string, font: CardFont) => number,
): CardLayout {
  const { w, h: baseH, padX, padTop, padBottom } = SHARE_CARD;
  const inner = w - padX * 2;
  const items: CardItem[] = [];
  const m = (font: CardFont) => (t: string) => measure(t, font);
  const text = (
    t: string,
    font: CardFont,
    x: number,
    y: number,
    color: string = CARD_INK,
    align: 'left' | 'right' = 'left',
  ) => items.push({ type: 'text', text: t, font, x, y, color, align });
  let y: number = padTop;

  // brand: its logo at a fixed height, else its name in bold capitals
  if (data.logo) {
    const lw = Math.min(data.logo.w * (CARD_LOGO_H / data.logo.h), LOGO_MAX_W);
    const lh = Math.min(CARD_LOGO_H, data.logo.h * (lw / data.logo.w));
    items.push({ type: 'logo', x: padX, y: y + (CARD_LOGO_H - lh) / 2, w: lw, h: lh });
  } else if (data.brand) text(String(data.brand).toUpperCase(), CARD_FONTS.brand, padX, y + 40);
  y += CARD_LOGO_H;

  // the name block, measured first because the photo takes whatever height is left
  const nameSize = String(data.name || '').length > 60 ? 44 : 52;
  const nameFont = CARD_FONTS.name(nameSize);
  const nameLines = wrapBalanced(data.name, inner, m(nameFont));
  const nameLh = nameSize * 1.12;
  const nameH = nameLines.length * nameLh;
  const modelH = data.model ? 12 + 30 : 0;

  const figures = data.figures.slice(0, 3);
  const figH = figures.length ? 30 + 1.5 + 24 + 56 + 10 + 27 : 0;
  const moreLines = data.more ? wrapPlain(data.more, inner, m(CARD_FONTS.more)) : [];
  const moreLh = 26 * 1.45;
  const moreH = moreLines.length ? 24 + 1.5 + 22 + moreLines.length * moreLh : 0;
  const footH = 30 + 3 + 22 + 27 + 8 + 55 + 12 + 46;
  // the customer offers (a tick on the share sheet): up to 3, each its logo chips (two rows at
  // most) then the amount in bold and how in grey
  const CH = 50;
  const CGAP = 10;
  const chipW = (c: CardOffer['chips'][number]): number =>
    c.kind === 'art'
      ? Math.round(Math.min(150, 28 * c.aspect)) + 28
      : Math.round(measure(c.name, CARD_FONTS.chip)) + 28;
  const offerPlans = (data.offers ?? []).slice(0, 3).map((o) => {
    const rows: { c: CardOffer['chips'][number]; x: number; w: number }[][] = [[]];
    let x = 0;
    for (const c of o.chips) {
      const w = chipW(c);
      if (x > 0 && x + w > inner) {
        if (rows.length === 2) break;
        rows.push([]);
        x = 0;
      }
      rows.at(-1)!.push({ c, x, w });
      x += w + CGAP;
    }
    const used = rows.filter((r) => r.length > 0);
    // owner 03-12: a long benefit ("ASUS Assurance: Pay just ...") wraps, never runs off the card
    const lines = wrapPlain(o.text, inner, m(CARD_FONTS.offerAmt));
    const subs = o.sub ? wrapPlain(o.sub, inner, m(CARD_FONTS.offerSub)) : [];
    return {
      o,
      rows: used,
      lines,
      subs,
      h: used.length * (CH + CGAP) + lines.length * 38 + subs.length * 30 + 14,
    };
  });
  const offersH = offerPlans.length
    ? 24 + 1.5 + 20 + 34 + offerPlans.reduce((a, p) => a + p.h, 0)
    : 0;
  // owner 28-11: the offers make the card taller (the photo keeps its size)
  const h = baseH + offersH;
  const photoTop = y + 20;
  const textH = nameH + modelH + figH + moreH + offersH + footH;
  const photoBottom = h - padBottom - textH - 26;
  let photoBox: CardLayout['photoBox'] = null;
  if (data.photo) {
    const boxH = Math.max(photoBottom - photoTop, 120);
    const scale = Math.min(inner / data.photo.w, boxH / data.photo.h);
    const pw = data.photo.w * scale;
    const ph = data.photo.h * scale;
    photoBox = { x: padX + (inner - pw) / 2, y: photoTop + (boxH - ph) / 2, w: pw, h: ph };
    y = photoTop + boxH + 26;
  } else {
    // no photo: no empty box; the name, figures and specs sit centred between the brand and the foot
    const free = h - padBottom - (footH - 30) - y;
    y += Math.max(20, (free - (nameH + modelH + figH + moreH + offersH)) / 2);
  }

  nameLines.forEach((line, i) => text(line, nameFont, padX, y + nameLh * i + nameSize * 0.84));
  y += nameH;
  if (data.model) {
    text(`Model ${data.model}`, CARD_FONTS.model, padX, y + 12 + 25 * 0.9, CARD_MUTE);
    y += modelH;
  }

  if (figures.length) {
    y += 30;
    items.push({ type: 'rule', x: padX, y, w: inner, t: 1.5, color: CARD_RULE });
    const colW = inner / 3;
    figures.forEach((f, i) => {
      const x = padX + colW * i + (i ? 36 : 0);
      if (i)
        items.push({
          type: 'vrule',
          x: padX + colW * i,
          y: y + 1.5 + 24,
          h: 56 + 10 + 27,
          t: 1.5,
          color: CARD_RULE,
        });
      text(f.value, CARD_FONTS.figure, x, y + 1.5 + 24 + 56 * 0.82);
      text(f.label, CARD_FONTS.label, x, y + 1.5 + 24 + 56 + 10 + 22 * 0.82, CARD_MUTE);
    });
    y += 1.5 + 24 + 56 + 10 + 27;
  }
  if (moreLines.length) {
    y += 24;
    items.push({ type: 'rule', x: padX, y, w: inner, t: 1.5, color: CARD_RULE });
    y += 1.5 + 22;
    moreLines.forEach((line, i) =>
      text(line, CARD_FONTS.more, padX, y + moreLh * i + 26 * 1.05, MORE_INK),
    );
    y += moreLines.length * moreLh;
  }
  if (offerPlans.length) {
    y += 24;
    items.push({ type: 'rule', x: padX, y, w: inner, t: 1.5, color: CARD_RULE });
    y += 1.5 + 20;
    text('Offers on this product', CARD_FONTS.offerHead, padX, y + 26 * 0.86, CARD_INK);
    y += 34;
    for (const p of offerPlans) {
      for (const row of p.rows) {
        for (const { c, x, w } of row) {
          items.push({ type: 'chip', x: padX + x, y, w, h: CH });
          if (c.kind === 'art') {
            const lw = w - 28;
            const lh = Math.round(lw / c.aspect);
            items.push({
              type: 'art',
              uri: c.uri,
              x: padX + x + 14,
              y: y + (CH - lh) / 2,
              w: lw,
              h: lh,
            });
          } else text(c.name, CARD_FONTS.chip, padX + x + 14, y + CH / 2 + 8, CARD_INK);
        }
        y += CH + CGAP;
      }
      for (const line of p.lines) {
        text(line, CARD_FONTS.offerAmt, padX, y + 30 * 0.9, CARD_INK);
        y += 38;
      }
      for (const line of p.subs) {
        text(line, CARD_FONTS.offerSub, padX, y + 22 * 0.9, CARD_MUTE);
        y += 30;
      }
      y += 14;
    }
  }

  // the foot: heavy rule, "For more details contact", firm, phone with its icon, city on the right
  y = h - padBottom - (footH - 30);
  items.push({ type: 'rule', x: padX, y, w: inner, t: 3, color: CARD_INK });
  let fy = y + 3 + 22;
  text('For more details contact', CARD_FONTS.small, padX, fy + 22 * 0.9, CARD_MUTE);
  fy += 27 + 8;
  let firm = String(data.firm || '');
  while (firm.length > 3 && measure(firm, CARD_FONTS.firm) > inner)
    firm = firm.slice(0, -2).trimEnd() + '…';
  text(firm, CARD_FONTS.firm, padX, fy + CARD_FONTS.firm.size * 0.86);
  fy += 55 + 12;
  if (data.phone) {
    items.push({ type: 'phoneIcon', x: padX, y: fy + (46 - 34) / 2, size: 34 });
    text(data.phone, CARD_FONTS.phone, padX + 34 + 14, fy + 38 * 0.88 + 3);
  }
  if (data.city) text(data.city, CARD_FONTS.city, w - padX, fy + 26 * 0.88 + 8, CARD_MUTE, 'right');

  return { items, photoBox, nameLines, moreLines, figures, nameSize, width: w, height: h };
}

/** A phone as it reads on the card: "98250 00000" or "+919825000000" -> "+91 98250 00000"; else as typed. */
export function cardPhone(value: string | null | undefined): string {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  const ten =
    digits.length === 10
      ? digits
      : digits.length === 12 && digits.startsWith('91')
        ? digits.slice(2)
        : '';
  return ten && /^[6-9]/.test(ten) ? `+91 ${ten.slice(0, 5)} ${ten.slice(5)}` : raw;
}

/** True when the typed phone has enough digits to be a number someone could call (7 to 13). */
export const phoneUsable = (value: string): boolean => {
  const n = value.replace(/\D/g, '').length;
  return n >= 7 && n <= 13;
};

/** The firm's own details for the card's foot (the firm selected in "Ordering for:"). */
export interface CardFirm {
  name: string;
  /** The firm's phone, or the account's mobile, when the app knows it; '' when it does not. */
  phone: string;
  city?: string | null;
}

/** What the card needs of a product: only the fields a share may read (no price, offer or stock). */
export type CardProduct = ShareableProduct & {
  brandSlug?: string | null;
  /** The live brand offers on the product (customer ones only reach the card). */
  offers?: readonly ExplainOffer[];
};

/** A logo chip for each bank that has art, else a name chip. */
function bankChips(names: readonly string[]): CardOffer['chips'] {
  return names.map((n) => {
    const l = bankLogo(n);
    return l
      ? { kind: 'art' as const, uri: l.uri, aspect: l.aspect, name: l.name }
      : { kind: 'name' as const, name: n };
  });
}

/** Owner 28-11: the customer offers for the card, from the explainer's own figures (never a price). */
export function cardOfferLines(offers: readonly ExplainOffer[]): CardOffer[] {
  if (offers.length === 0) return [];
  return explainOffers({ offers, product: null, showFirm: false }).benefits.map((b) => {
    const pt = b.parts;
    if (!pt) return { text: b.text, sub: '', chips: [] };
    if (b.kind === 'emi')
      return {
        text: pt.lead,
        sub: [pt.months, pt.on].filter(Boolean).join(' · '),
        chips: bankChips(pt.emiBanks),
      };
    const slabs = pt.slabs;
    const top = slabs.at(-1)?.cashback;
    if (!top) return { text: b.text, sub: '', chips: [] };
    const amount = slabs.length > 1 ? `Up to ${top} cashback` : `${top} cashback`;
    const from = slabs.length === 1 && slabs[0]?.bill ? ` on bills from ${slabs[0].bill}` : '';
    if (pt.upi) {
      const u = upiLogo();
      return {
        text: `${amount}${from}`,
        sub: 'Pay by UPI',
        chips: u
          ? [{ kind: 'art', uri: u.uri, aspect: u.aspect, name: 'UPI' }]
          : [{ kind: 'name', name: 'UPI' }],
      };
    }
    return {
      text: `${amount}${from}`,
      sub: pt.banks.length ? 'Pay with these cards' : 'On card payments',
      chips: bankChips(pt.banks),
    };
  });
}

/** The brand logo the card draws for a product (key and shape), or null (its name is drawn). */
export function cardLogo(p: CardProduct): { key: string; aspect: number } | null {
  const l = p.brandSlug ? brandLogo(p.brandSlug) : null;
  return l ? { key: l.key, aspect: l.aspect } : null;
}

/** The card's text from a product and the dealer's firm; the photo and logo sizes are added by the drawer. */
export function cardContent(
  p: CardProduct,
  firm: CardFirm,
  phone: string,
  withOffers = false,
): Omit<CardData, 'photo' | 'logo'> {
  const facts = cardFacts({
    name: p.name,
    warranty: p.warranty ?? null,
    specs: (p.specs ?? []).map((s) => s.value),
  });
  return {
    name: p.name,
    model: modelText(p.model) || null,
    brand: p.brand,
    figures: facts.figures,
    more: facts.more,
    firm: firm.name,
    phone: cardPhone(phone),
    city: firm.city ?? null,
    offers: withOffers ? cardOfferLines(p.offers ?? []) : [],
  };
}

/** The file name of the card: "Toshiba GR-RT338WE-PMI(49) card.png", safe for any gallery. */
export function cardFileName(p: Pick<ShareableProduct, 'brand' | 'model' | 'name'>): string {
  const base =
    [p.brand, modelText(p.model) || null].filter(Boolean).join(' ') || p.name || 'product';
  return `${base} card.png`.replace(/[^\w.() -]/g, '_');
}
