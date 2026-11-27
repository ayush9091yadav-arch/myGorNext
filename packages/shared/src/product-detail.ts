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

/** One "Other models in this family" button. */
export interface FamilyOption {
  id: string;
  /** What sets it apart from the others ("Ryzen 5 · 16 GB · 512 GB"), else its model code. */
  label: string;
  model: string | null;
  /** The figure a price role sees (incl. GST), else null (no figure under the button). */
  price: string | null;
  /** This product (outlined, not a link). */
  current: boolean;
}

/** At most this many buttons (this product always among them). */
export const FAMILY_MAX = 12;

const figureOf = (c: ProductCard): string | null =>
  c.priceWithheld === undefined ? (c.price?.amountInclGst ?? null) : null;

/**
 * "Other models in this family" (owner 27-11): this product and the catalogue's other items of
 * the same brand whose model has the same family (`familyKey`). Each button reads what sets it
 * apart: the key specs (and colour) not shared by every one of them; when they share them all,
 * the model code. Cheapest first (no figure last), this product included. Fewer than 2: none.
 * `cards` are the same item group's (the screen's search is held to the group).
 */
export function familyOptions(p: ProductCard, cards: readonly ProductCard[]): FamilyOption[] {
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
  const partsOf = (c: ProductCard) => {
    const parts = (c.specLine ?? '')
      .split('·')
      .map((x) => x.trim())
      .filter(Boolean);
    const colour = colourOf(c.name);
    return colour ? [...parts, colour] : parts;
  };
  const all = members.map(partsOf);
  const common = new Set(all[0]!.filter((x) => all.every((ps) => ps.includes(x))));
  const opts = members.map((c, i): FamilyOption => {
    const own = all[i]!.filter((x) => !common.has(x)).join(' · ');
    const model = modelText(c.model);
    return {
      id: c.id,
      label: own || model || c.name,
      model,
      price: figureOf(c),
      current: c.id === p.id,
    };
  });
  // two buttons that would read the same: each says its model code too
  const count = new Map<string, number>();
  for (const o of opts) count.set(o.label, (count.get(o.label) ?? 0) + 1);
  for (const o of opts)
    if ((count.get(o.label) ?? 0) > 1 && o.model && o.label !== o.model)
      o.label = `${o.label} · ${o.model}`;
  const num = (o: FamilyOption) => (o.price === null ? Infinity : Number(o.price));
  const sorted = opts.sort((a, b) => num(a) - num(b) || a.label.localeCompare(b.label));
  if (sorted.length <= FAMILY_MAX) return sorted;
  const kept = sorted.slice(0, FAMILY_MAX);
  if (!kept.some((o) => o.current)) kept[FAMILY_MAX - 1] = sorted.find((o) => o.current)!;
  return kept.sort((a, b) => num(a) - num(b) || a.label.localeCompare(b.label));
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
