import type { ItemSpecs } from './specs.js';

/*
 * Ruling 436 (owner 25-11-2026: "7kg is 7.0kg etc!!!!", "I want 7.0kg also and 7kg also"): a
 * figure with a unit is ONE search word, whatever way SAP's name or the dealer writes it. "7kg",
 * "7 kg", "7.0kg", "7.0 KG", "7 kilo" and "7kgs" are all the canonical word `7kg`; "1.50 Ton"
 * and "1.5 TR" are `1.5ton`; "190.0 L", "190 Ltr" and "190 litres" are `190l`; 15.6", "15.6
 * inch" and "15.6in" are `15.6inch`.
 *
 * Both sides: the sync puts the canonical words of the name (and of its parsed specs) in front
 * of the stored search text (`unitSearchWords`), and the query's unit words are matched by a
 * regular expression (`unitSearchRegex`) that finds the canonical word and SAP's own spellings
 * (so a row not yet re-synced is found too). Names are NEVER changed for display.
 *
 * Only a whitelist of units, and only a figure that stands on its own (not inside a model code):
 * "MWMSA140GDX(KG)", "INV1.5T3S", "15-fd1652TU", "i5-1235U", "USB 3.0", "Wi-Fi 6.0",
 * "Bluetooth 5.0", "HDMI 2.0" and "Android 14.0" are left as they are.
 */

/** Canonical unit -> its spellings (lower case). `in` counts only written onto the figure ("15in"). */
const UNIT_SPELLINGS = {
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  l: ['l', 'lt', 'lts', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters'],
  ton: ['ton', 'tons', 'tonne', 'tonnes', 'tr'],
  inch: ['inch', 'inches', 'in', '"', "''", '”', '″'],
  gb: ['gb'],
  tb: ['tb'],
  w: ['w', 'watt', 'watts'],
} as const;
export type SearchUnit = keyof typeof UNIT_SPELLINGS;

const UNIT_OF = new Map<string, SearchUnit>(
  (Object.entries(UNIT_SPELLINGS) as [SearchUnit, readonly string[]][]).flatMap(([u, ss]) =>
    ss.map((s) => [s, u] as [string, SearchUnit]),
  ),
);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALT = [...UNIT_OF.keys()]
  .sort((a, b) => b.length - a.length)
  .map(esc)
  .join('|');
const FIG = String.raw`\d{1,4}(?:\.\d{1,3})?`;
/**
 * A figure (or a washer dryer's "10.5/6.0") with a unit, standing on its own: not after a letter,
 * digit, dot or hyphen (model codes: "A2RUDX-110IN", "S03-0019IN", "INV1.5T3S"), and not followed
 * by a letter or digit.
 */
const UNIT_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}.\-])(${FIG})(?:\s*\/\s*(${FIG}))?(\s*)(${ALT})(?![\p{L}\p{N}])`,
  'giu',
);

/** "7.0" -> "7", "1.50" -> "1.5", "07" -> "7". */
const figure = (s: string): string => String(Number(s));

/** The unit figures in a text, each as its canonical word ("7kg", "10.5kg", "15.6inch"), in order. */
export function unitWords(text: string): { word: string; at: number; length: number }[] {
  const out: { word: string; at: number; length: number }[] = [];
  for (const m of text.matchAll(UNIT_RE)) {
    const [whole, a = '', b, space = '', spelt = ''] = m;
    const unit = UNIT_OF.get(spelt.toLowerCase());
    if (unit === undefined) continue;
    // "15 in" is the word "in"; only "15in" is inches.
    if (spelt.toLowerCase() === 'in' && space !== '') continue;
    // Only a washer dryer's kg come in pairs ("10.5/6.0KG"); "Ryzen 5 40/16Gb" is 16 GB.
    const figs = b === undefined ? [a] : unit === 'kg' ? [a, b] : [b];
    for (const f of figs)
      out.push({ word: `${figure(f)}${unit}`, at: m.index, length: whole.length });
  }
  return out;
}

/** A canonical unit word as a query token: `7kg`, `10.5kg`, `1.5ton`, `15.6inch`. */
const UNIT_TOKEN = /^(\d{1,4})(?:\.(\d{1,3}))?(kg|l|ton|inch|gb|tb|w)$/;

/** Whether a query token is a canonical unit word. */
export const isUnitToken = (t: string): boolean => UNIT_TOKEN.test(t);

/**
 * The query's words with each unit figure as one canonical token ("Washing 7.0 KG" ->
 * ["washing", "7kg"]). `normalise` is the search normaliser (letters and digits, one space).
 */
export function withUnitTokens(q: string, normalise: (s: string) => string): string[] {
  const found = unitWords(q);
  if (found.length === 0) return normalise(q).split(' ');
  const parts: string[] = [];
  let from = 0;
  let last = -1;
  for (const f of found) {
    if (f.at !== last) {
      parts.push(...normalise(q.slice(from, f.at)).split(' '));
      from = f.at + f.length;
      last = f.at;
    }
    parts.push(f.word);
  }
  parts.push(...normalise(q.slice(from)).split(' '));
  return parts;
}

/**
 * The stored-search spellings of each canonical unit after normalising (letters and digits
 * only, so `"` is gone: SAP's 15.6" is found through the canonical word the sync adds).
 */
const STORED: Record<SearchUnit, string> = {
  kg: '(kg|kgs|kilo|kilos|kilogram|kilograms)',
  l: '(l|lt|lts|ltr|ltrs|litre|litres|liter|liters)',
  ton: '(ton|tons|tonne|tonnes|tr)',
  inch: '(inch|inches)',
  gb: '(gb)',
  tb: '(tb)',
  w: '(w|watt|watts)',
};

/**
 * A Postgres (ARE) regular expression finding a unit token in the stored search text: the
 * canonical word the sync adds and SAP's own spellings ("7 0kg", "7kg", "7 kg", "7 0 kg"), as a
 * whole word, and not the tail of a bigger figure ("7 5kg" is not "5kg", "17kg" not "7kg").
 * Null for a token that is not a unit word.
 */
export function unitSearchRegex(token: string): string | null {
  const m = UNIT_TOKEN.exec(token);
  if (m === null) return null;
  const [, whole = '', decimals, unit = 'kg'] = m;
  const dec = (decimals ?? '').replace(/0+$/, '');
  const fig = dec === '' ? `${whole}( 0+)?` : `${whole} ${dec}0*`;
  const spelt = unit === 'inch' ? '( ?(inch|inches)|in)' : ` ?${STORED[unit as SearchUnit]}`;
  return `(?<![0-9] )\\m${fig}${spelt}\\M`;
}

/** Spec figures as canonical words: what the name says even when only its model code does. */
function specWords(s: ItemSpecs | null | undefined): string[] {
  if (!s) return [];
  const n = (v: number | null, unit: SearchUnit) =>
    v === null ? [] : [`${figure(String(v))}${unit}`];
  switch (s.kind) {
    case 'wm':
      return n(s.kg, 'kg');
    case 'fridge':
    case 'cooler':
      return n(s.litres, 'l');
    case 'ac':
      return n(s.tons, 'ton');
    case 'tv':
    case 'monitor':
      return n(s.inches, 'inch');
    default:
      return [];
  }
}

/**
 * The words the sync puts in front of an item's search text: every unit figure of the name and
 * of its parsed specs as a canonical word, once each, normalised ("7 5kg 190l 15 6inch").
 */
export function unitSearchWords(name: string, specs?: ItemSpecs | null): string {
  const words = [...unitWords(name).map((w) => w.word), ...specWords(specs)];
  return [...new Set(words)].map((w) => w.replace('.', ' ')).join(' ');
}
