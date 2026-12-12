import { CATEGORY_NAMES, type Product, type ProductCard } from './catalogue.js';
import { underItems, underRails, type LandingRail } from './shop-landing.js';
import { productsPath } from './catalogue-view.js';

/**
 * The product page's own parts (Ruling 387, owner 23-11-2026: "this is empty"), worked out
 * without a UI so the web and the app build the same page from the catalogue's own reads.
 */

/**
 * Values Sales Connect sends for "nothing here" (SAP's "#" for an empty UDF, a dash, NA, a 0):
 * shown nowhere, as if the field were empty. The API maps them to null and the screens check
 * again, so an older response never shows them either.
 */
// Ruling 422: "None" (an item master's empty model) is no value either
const PLACEHOLDERS = new Set(['', '#', '-', '--', 'na', 'n/a', 'nil', 'none', 'null', '0']);

/** A listed field's value, or null when it is empty or a placeholder ("#", "-", "NA", "0"). */
export function specValue(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = v.trim();
  return PLACEHOLDERS.has(s.toLowerCase()) ? null : s;
}

/**
 * "About this item": the item name's own bracketed list, as Sales Connect wrote it, one point per
 * "/" part ("Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/…)"). Verbatim: no label,
 * unit or meaning added (decision 105 stands for the Specifications table). A name without such
 * a list (two parts or more) gives nothing.
 */
export function aboutItem(name: string): string[] {
  for (const m of name.matchAll(/\(([^()]*)\)/g)) {
    const parts = m[1]!
      .split('/')
      .map((x) => x.trim())
      .filter((x) => specValue(x) !== null);
    const unique = [...new Set(parts)];
    if (unique.length >= 2) return unique;
  }
  return [];
}

/**
 * The rows of the Specifications table: the listed fields, then (Ruling 424) the key specs read
 * from the name, with the same labels and values as the chips, then the warranty; placeholders
 * left out.
 */
export function productSpecs(p: Product, categoryName: string): [string, string][] {
  const rows: [string, string | null][] = [
    ['Brand', specValue(p.brand)],
    ['Category', categoryName],
    ['Product type', specValue(p.group.name)],
    ['Model', modelText(p.model)],
    ['Part number', specValue(p.partNo)],
    ...(p.specs ?? []).map((c): [string, string] => [c.label, c.value]),
    ['Warranty', specValue(p.warranty)],
    // review P1 point 40: the title is short, so SAP's whole name stays readable here
    ['Full name', productTitle(p) === p.name ? null : p.name],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null && r[1] !== '');
}

const bare = (w: string) => w.replace(/^[([]+|[)\],]+$/g, '').toLowerCase();

/**
 * Review P1 point 40: the product page's title is the brand, the family and the model only
 * ("Laptop HP 15-fd1652TU (Intel Core 3 …)" → "HP Laptop 15-FD1652TU"); the chips, About this item
 * and the Specifications table (with the whole name) carry the rest. The family is the name's
 * words before the brand ("Laptop", "Air Conditioner"), or, for a name that starts with the brand,
 * its words between the brand and the model ("Midea Air Fryer MF-CN40D2 …" → "Air Fryer"): one to
 * three plain words. Derived from the name, brand and model only, never guessed: without a model,
 * a brand in the name or such a family, the name as it is.
 */
export function productTitle(p: { name: string; brand: string; model: string | null }): string {
  const model = modelText(p.model);
  const brand = (p.brand ?? '').trim();
  if (!model || !brand || !p.name || /\s/.test(brand)) return p.name;
  const words = titleWords(p.name.split('(')[0] ?? '');
  const at = words.findIndex((w) => bare(w) === brand.toLowerCase());
  if (at < 0) return p.name;
  let family: string[];
  if (at > 0) family = words.slice(0, at);
  else {
    const key = model.toLowerCase();
    const end = words.findIndex((w, i) => i > 0 && bare(w) === key);
    if (end < 0) return p.name;
    family = words.slice(1, end);
  }
  if (
    family.length < 1 ||
    family.length > 3 ||
    family.some((w) => !/^[A-Za-z][A-Za-z&-]*$/.test(w))
  )
    return p.name;
  return `${brand} ${family.join(' ')} ${model}`;
}

/**
 * The brand's slug from a list read's brand facet (the group read's facet ignores the brand
 * filter, so the product's own brand is in it); null when it is not there.
 */
export function brandSlugOf(
  brands: readonly { slug: string; name: string }[],
  brand: string,
): string | null {
  const b = brand.trim().toLowerCase();
  return brands.find((x) => x.name.trim().toLowerCase() === b)?.slug ?? null;
}

/**
 * Product page rails (owner 12-12-2026, "this part takes time to load"): the brand's slug for
 * "More from <brand>". The product read carries it (Ruling 418), so the rails need no other read
 * first; only an older API without it falls back to the item group's list read (its brand facet).
 */
export function railBrandSlug(
  p: Pick<Product, 'brand' | 'brandSlug'>,
  brands?: readonly { slug: string; name: string }[],
): string | null {
  if (p.brandSlug) return p.brandSlug;
  return brands ? brandSlugOf(brands, p.brand) : null;
}

/** The item group's list read the rails still need: only when the product has no brand slug. */
export function railGroupPath(p: Pick<Product, 'brandSlug' | 'group'>): string | null {
  return p.brandSlug ? null : productsPath({ group: p.group.slug });
}

/**
 * The rails under a product, in page order: "Similar products" (its item group), "More from
 * <brand>" (once the brand's slug is known): the rails a few search results get (`underRails`,
 * Ruling 386), anchored on the product itself. Review P1 point 38: no "Customer offers in
 * <group>" rail at the foot; the product's own offers sit in its closed "Customer offers" row.
 */
export function productRails(p: Product, brandSlug: string | null): LandingRail[] {
  return underRails({}, 1, false, CATEGORY_NAMES[p.category], {
    group: { slug: p.group.slug, name: p.group.name },
    ...(brandSlug ? { brand: { slug: brandSlug, name: p.brand } } : {}),
  }).filter((r) => r.id !== 'group-offers');
}

/**
 * Each rail's cards: never the product itself, every rail opening on cards not shown higher up,
 * and a rail with fewer than RAIL_MIN_SHOWN (2) cards left out (empty), as under a few search
 * results (`underItems`). Ruling 415: "Similar products" come from
 * `GET /catalogue/products/:id/similar`, already matched on specs and ranked by the API (its
 * order is kept; it is the first rail, so nothing above it reorders it). The cards keep their
 * own fields (a similar card's `why` line).
 */
export function productRailItems<T extends ProductCard>(
  p: ProductCard,
  rails: readonly { id: string; items: readonly T[] }[],
): Record<string, T[]> {
  return underItems([p], rails) as Record<string, T[]>;
}

/**
 * Ruling 422 (a): a model as people know it. SAP's model field can carry "@" and a registration
 * code after it ("MRD190D2CWDW@Y2310100060024"); only the part before "@" shows. Placeholders and
 * an empty part are no model. Display only: search still matches the whole field.
 */
export function modelText(m: string | null | undefined): string | null {
  if (m === null || m === undefined) return null;
  return specValue(m.split('@')[0] ?? '') || null;
}

/** What may not end a clamped title before its ellipsis: a space or an opening mark. */
const CLAMP_TAIL = /[\s(/\-,·+&[{]+$/u;
const titleWords = (t: string) => t.split(/\s+/).filter(Boolean);

/** A piece of a title: a word, or a part of one that ends with "/" ("8Gb/"). */
export interface TitleToken {
  text: string;
  /** a space comes before it (it starts a word) */
  space: boolean;
}

/**
 * Ruling 422 (b): a title in the pieces it may be clamped between: its words, and the specs of a
 * word joined by "/" ("(I3-1315U/" "8Gb/" "256Gb"), so a title can end after one spec instead of
 * losing the whole run. Never inside a model code ("15-FD1652TU" is one piece).
 */
export function titleTokens(text: string): TitleToken[] {
  const out: TitleToken[] = [];
  titleWords(text).forEach((w, i) =>
    w.split(/(?<=\/)(?=.)/).forEach((p, j) => out.push({ text: p, space: i > 0 && j === 0 })),
  );
  return out;
}
const joinTokens = (ts: readonly TitleToken[]) =>
  ts.map((x, i) => (i > 0 && x.space ? ' ' : '') + x.text).join('');

/**
 * Ruling 422 (b): where to start clamping a title. Given the lines a text laid out in (the app's
 * onTextLayout), the number of pieces (titleTokens) in the first `max` lines; null when the text
 * fits. The screen then shows clampText(text, n) and steps n down while "…" does not fit.
 */
export function clampStart(lines: readonly string[], max: number): number | null {
  if (lines.length <= max) return null;
  return titleTokens(lines.slice(0, max).join(' ')).length;
}

/**
 * Ruling 422 (b): a title cut to its first `n` pieces (at least one) and an ellipsis, so it always
 * ends at a word or after a "/": never inside a word, never a dangling "(", "/", "-", "," or "+".
 */
export function clampText(text: string, n: number): string {
  const all = titleTokens(text);
  if (n >= all.length) return joinTokens(all);
  const kept = joinTokens(all.slice(0, Math.max(1, n))).replace(CLAMP_TAIL, '');
  return `${kept || (all[0]?.text ?? '')}…`;
}

/**
 * Ruling 422 (b): a product card's title. The card shows the model on its own line right under
 * the title, so a model code that is one word of the name is left out of the card's title
 * ("Laptop Asus (Intel Core 3…" over "E1504FA-BQ2117WS"), and the two title lines carry the
 * specs. Display only, cards only, and never under two words; the product page keeps the name.
 */
export function cardTitle(name: string, model: string | null): string {
  if (!model || /\s/.test(model)) return name;
  const all = titleWords(name);
  const key = model.toLowerCase();
  // "(60L-BCW060CGB)" is the model in brackets: it goes with them
  const kept = all.filter(
    (w) => w.toLowerCase() !== key && w.replace(/^[([]+|[)\],]+$/g, '').toLowerCase() !== key,
  );
  return kept.length === all.length || kept.length < 2 ? name : kept.join(' ');
}

/**
 * Ruling 424: a card that shows its key-spec line under the title shows the name only up to its
 * "(" (the bracket repeats the specs: "Laptop HP" over "Core 3 · 8 GB · 512 GB · 15.6\""), when
 * that leaves at least two words. Without a spec line, or when the cut would leave one word, the
 * card title of Ruling 422 (b). Display only: screen readers and the product page keep the name.
 */
export function specTitle(name: string, model: string | null, specLine: string | null): string {
  const t = cardTitle(name, model);
  if (!specLine) return t;
  const head = t.split('(')[0]!.trim();
  return head !== t && titleWords(head).length >= 2 ? head : t;
}
