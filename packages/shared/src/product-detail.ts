import type { Product, ProductCard } from './catalogue.js';
import { aboutItem, modelText } from './product-page.js';

/**
 * The product page as amazon.in's (owner 27-11-2026): "Other models in this family" (the variant
 * buttons), "Top highlights" and the folded "About this item". All of it from the catalogue's own
 * fields (the model code, the key specs read from the name, the name's own list): nothing is made
 * up, and a product without the data simply shows no such block.
 */

/**
 * The family (series) part of a model code, or null when the code has no clear one. Upper case,
 * read up to the first "@" (SAP's registration code) and the first "(":
 *  - "E1504FA-IN5293WS" → "E1504FA" (letters and digits before the dash),
 *  - "15-FD1652TU" → "15-FD" (a size number, then the series letters),
 *  - "GR-RT338WE-PMI(49)" → "GR-RT338WE" (a short prefix, then the code),
 *  - "MRD190D2CWDW" → "MRD190" (letters, then 3 or more digits, before the variant letters).
 * Anything else ("32H-F7300", "43QG520", "N001L…/3420") has no family: no variant buttons.
 */
export function familyKey(model: string | null | undefined): string | null {
  const m = modelText(model);
  if (!m) return null;
  const s = m.toUpperCase().split('(')[0]!.replace(/\s+/g, '');
  const segs = s.split('-').filter(Boolean);
  if (segs.length >= 2) {
    const [a, b] = [segs[0]!, segs[1]!];
    if (a.length >= 4 && /[A-Z]/.test(a) && /\d/.test(a)) return a;
    if (/^\d{2,3}[A-Z]?$/.test(a)) {
      const lead = /^[A-Z]+/.exec(b)?.[0];
      return lead && lead.length >= 2 ? `${a}-${lead}` : null;
    }
    if (/^[A-Z]{1,3}$/.test(a) && b.length >= 4 && /\d/.test(b)) return `${a}-${b}`;
    return null;
  }
  return /^([A-Z]{2,}\d{3,})[A-Z]/.exec(s)?.[1] ?? null;
}

/** The colour words a name's own list may end with ("…/W11+Office 2024/Silver)"). */
const COLOURS =
  /\b(silver|grey|gray|green|black|blue|white|red|gold|golden|wine|purple|pink|brown|beige|titanium|maroon|steel|bronze|teal|cream|copper|graphite|navy|yellow|orange|platinum)\b/i;

/** The product's colour as its name states it (the last point of its list), or null. */
export function colourOf(name: string): string | null {
  const last = aboutItem(name).at(-1);
  if (!last || !/^[A-Za-z][A-Za-z &-]{1,30}$/.test(last) || !COLOURS.test(last)) return null;
  return last;
}

/** What a family's models can differ by, in the order the rows are shown. */
export type FamilyDimKey =
  'cpu' | 'ram' | 'storage' | 'capacity' | 'size' | 'stars' | 'gpu' | 'type' | 'colour' | 'model';

const DIM_LABEL: Record<FamilyDimKey, string> = {
  cpu: 'Processor',
  ram: 'Memory',
  storage: 'Storage',
  capacity: 'Capacity',
  size: 'Screen size',
  stars: 'Star rating',
  gpu: 'Graphics',
  type: 'Type',
  colour: 'Colour',
  model: 'Model',
};
const DIM_ORDER = Object.keys(DIM_LABEL) as FamilyDimKey[];

/** At most this many rows (the most useful first); the rest are not offered. */
export const FAMILY_DIMS_MAX = 3;
/** A row shows this many values, then "+N more" (the chosen one is always among them). */
export const FAMILY_VALUES_SHOWN = 8;

/** One button of a row: a value, and the model that has it (the nearest to this product's). */
export interface FamilyValue {
  value: string;
  /** The product the button opens (this product for the chosen value). */
  id: string;
  /** This product's own value (marked, not a link). */
  current: boolean;
  /** False when no model has this value together with this product's other values (dimmed). */
  exact: boolean;
  /** The figure a price role sees (incl. GST) for that model, else null. */
  price: string | null;
}

/** One row ("Processor: Core 3" and its buttons). */
export interface FamilyDim {
  key: FamilyDimKey;
  label: string;
  /** This product's value in this row. */
  current: string;
  values: FamilyValue[];
}

const figureOf = (c: ProductCard): string | null =>
  c.priceWithheld === undefined ? (c.price?.amountInclGst ?? null) : null;

/** The colour a refrigerator-style name ends with ("…DC-190L Orchid Blue"), or null. */
export function colourTail(name: string): string | null {
  const m = /\b\d+(?:\.\d+)?\s?L\b[\s-]*([A-Za-z]+(?:\s[A-Za-z]+){0,2})\s*$/i.exec(name.trim());
  return m?.[1] ?? null;
}

/** One model's differentiating facts by row, read from its key-spec line and name. */
export function familyFacts(
  c: Pick<ProductCard, 'name' | 'model' | 'specLine'>,
): Map<FamilyDimKey, string> {
  const out = new Map<FamilyDimKey, string>();
  const types: string[] = [];
  let gb = 0;
  for (const part of (c.specLine ?? '')
    .split('·')
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (/^\d+(?:\.\d+)? ?(?:L|kg)$/i.test(part)) out.set('capacity', part);
    else if (/^\d+ Star$/i.test(part)) out.set('stars', part);
    else if (/^\d+(?:\.\d+)?"$/.test(part)) out.set('size', part);
    else if (/^\d+ ?(?:GB|TB)$/i.test(part)) out.set(gb++ === 0 ? 'ram' : 'storage', part);
    else if (/\b(?:RTX|GTX|Radeon|Arc)\b/i.test(part)) out.set('gpu', part);
    else if (
      /^(?:Core|Ryzen|Celeron|Pentium|Athlon|MediaTek|Snapdragon|Apple|Intel|AMD|M\d)/i.test(part)
    )
      out.set('cpu', part);
    else types.push(part);
  }
  if (types.length > 0) out.set('type', types.join(' · '));
  const colour = colourOf(c.name) ?? colourTail(c.name);
  if (colour) out.set('colour', colour);
  const model = modelText(c.model);
  if (model) out.set('model', model);
  return out;
}

/** A sortable number from "512 GB", "1 TB", "9 kg", "15.6\"" ("2 Star"); null for words. */
function magnitude(v: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s?(GB|TB|L|kg|Star|")?/i.exec(v);
  if (!m) return null;
  return Number(m[1]) * (m[2]?.toUpperCase() === 'TB' ? 1024 : 1);
}

/**
 * "Other models in this family" (owner 27-11, Amazon's Size / Style buttons): this product and the
 * catalogue's other items of the same brand and series (`familyKey`), as rows by what really
 * differs between them (Processor, Memory, Storage, Capacity, Colour …; never the whole SAP name).
 * A row holds each value once, in order (numbers ascending, words cheapest first); its button
 * opens the model that has that value and, of this product's other values, as many as possible.
 * Only the three most useful differing rows; when the specs are all alike, one Model row.
 * Fewer than 2 models: none. `cards` are the same item group's (the screen's search is held to it).
 */
export function familyDims(p: ProductCard, cards: readonly ProductCard[]): FamilyDim[] {
  const key = familyKey(p.model);
  if (key === null) return [];
  const brand = p.brand.trim().toLowerCase();
  const seen = new Set<string>([p.id]);
  const members: ProductCard[] = [p];
  for (const c of cards) {
    if (seen.has(c.id) || c.brand.trim().toLowerCase() !== brand || familyKey(c.model) !== key)
      continue;
    seen.add(c.id);
    members.push(c);
  }
  if (members.length < 2) return [];
  const facts = new Map(members.map((c) => [c.id, familyFacts(c)]));
  const mine = facts.get(p.id)!;
  const differs = (k: FamilyDimKey) =>
    mine.has(k) &&
    members.every((c) => facts.get(c.id)!.has(k)) &&
    new Set(members.map((c) => facts.get(c.id)!.get(k))).size > 1;
  let keys = DIM_ORDER.filter((k) => k !== 'model' && differs(k)).slice(0, FAMILY_DIMS_MAX);
  if (keys.length === 0) keys = differs('model') ? ['model'] : [];
  const num = (c: ProductCard) => (figureOf(c) === null ? Infinity : Number(figureOf(c)));
  return keys.map((k): FamilyDim => {
    const others = keys.filter((o) => o !== k);
    const byValue = new Map<string, ProductCard[]>();
    for (const c of members) {
      const v = facts.get(c.id)!.get(k)!;
      byValue.set(v, [...(byValue.get(v) ?? []), c]);
    }
    const matches = (c: ProductCard) =>
      others.reduce(
        (n, o, i) => n + (facts.get(c.id)!.get(o) === mine.get(o) ? 2 ** (others.length - i) : 0),
        0,
      );
    const values = [...byValue.entries()].map(([value, group]): FamilyValue => {
      const isCurrent = value === mine.get(k);
      const best = isCurrent
        ? p
        : [...group].sort((a, b) => matches(b) - matches(a) || num(a) - num(b))[0]!;
      return {
        value,
        id: best.id,
        current: isCurrent,
        exact: others.every((o) => facts.get(best.id)!.get(o) === mine.get(o)),
        price: figureOf(best),
      };
    });
    const cheapest = (v: FamilyValue) => Math.min(...byValue.get(v.value)!.map(num));
    values.sort((a, b) => {
      const [x, y] = [magnitude(a.value), magnitude(b.value)];
      if (x !== null && y !== null && x !== y) return x - y;
      return cheapest(a) - cheapest(b) || a.value.localeCompare(b.value);
    });
    return { key: k, label: DIM_LABEL[k], current: mine.get(k)!, values };
  });
}

/** The row's buttons shown: all when `all` or few, else the first few with the chosen one kept. */
export function shownFamilyValues(dim: FamilyDim, all: boolean): FamilyValue[] {
  if (all || dim.values.length <= FAMILY_VALUES_SHOWN) return dim.values;
  const head = dim.values.slice(0, FAMILY_VALUES_SHOWN);
  if (head.some((v) => v.current)) return head;
  return [...head.slice(0, FAMILY_VALUES_SHOWN - 1), dim.values.find((v) => v.current)!];
}

/** The words the screen searches the item group with to find the family (its key), or null. */
export const familyQuery = (p: { model: string | null }): string | null => familyKey(p.model);

/** The operating system and Office, as the name says them ("W11+Office 2024"), or null. */
export function softwareOf(name: string): string | null {
  const os = /\b(?:w|win|windows)\s?11\b/i.test(name)
    ? 'Windows 11'
    : /\b(?:w|win|windows)\s?10\b/i.test(name)
      ? 'Windows 10'
      : null;
  const office = /\b(?:ms\s?)?office\b(?:\s*(?:h&s|home\s*(?:&|and)\s*student))?\s*(20\d\d)?/i.exec(
    name,
  );
  const off = office ? (office[1] ? `Office ${office[1]}` : 'Office') : null;
  if (os && off) return `${os} + ${off}`;
  return os ?? off;
}

/** How each key spec reads as a highlight line (its value with what it is). */
const PHRASE: Readonly<Record<string, (v: string) => string | null>> = {
  Processor: (v) => `${v} processor`,
  RAM: (v) => `${v} RAM`,
  Storage: (v) => `${v} storage`,
  Screen: (v) => `${v} screen`,
  Graphics: (v) =>
    v === 'Integrated'
      ? null
      : v === 'Dedicated'
        ? 'Dedicated graphics'
        : `${v.replace(/^Dedicated · /, '')} graphics`,
  Capacity: (v) => `${v} capacity`,
  Cooling: (v) => v,
  Door: (v) => v,
  Energy: (v) => `${v.replace(/star/i, 'Star')} energy rating`,
  Compressor: (v) => `${v} compressor`,
  Convertible: () => 'Convertible',
  Type: (v) => v,
  Resolution: (v) => `${v} resolution`,
  Smart: (v) => v,
  Panel: (v) => `${v} panel`,
  Load: (v) => v,
  Automatic: (v) => v,
  Refresh: (v) => `${v} refresh rate`,
  Print: (v) => `${v} printing`,
  Function: (v) => v,
  Sweep: (v) => `${v} sweep`,
  Motor: (v) => `${v} motor`,
};

/** The order a computer's highlights read in (the rest keep their chips' order). */
const FIRST = ['Processor', 'RAM', 'Storage', 'Screen', 'Software', 'Graphics'];

/** Up to this many highlight lines. */
export const HIGHLIGHTS_MAX = 5;

/**
 * "Top highlights" (owner 27-11): 3 to 5 short lines from the key specs read from the name
 * (processor, RAM, storage, screen …) and the Windows / Office the name states. No marketing
 * words: only what the name says. Fewer than 2 lines: none (the block is left out).
 */
export function topHighlights(p: Pick<Product, 'name' | 'specs'>): string[] {
  const rows: { label: string; text: string }[] = [];
  for (const c of p.specs ?? []) {
    const text = PHRASE[c.label]?.(c.value);
    if (text) rows.push({ label: c.label, text });
  }
  const sw = softwareOf(p.name);
  if (sw) rows.push({ label: 'Software', text: sw });
  const rank = (l: string) => {
    const i = FIRST.indexOf(l);
    return i < 0 ? FIRST.length : i;
  };
  const out = rows
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => rank(a.label) - rank(b.label) || a.i - b.i)
    .map((r) => r.text);
  const unique = [...new Set(out)].slice(0, HIGHLIGHTS_MAX);
  return unique.length >= 2 ? unique : [];
}

/** "About this item" shows this many points, then "See more". */
export const ABOUT_SHOWN = 5;

/** The buy box's call line: "Call GroNext IT desk" / "Call GroNext CE & SDA desk". */
export const callDeskText = (category: string): string =>
  category === 'IT' ? 'Call GroNext IT desk' : 'Call GroNext CE & SDA desk';
