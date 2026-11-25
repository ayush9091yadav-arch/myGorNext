import { z } from 'zod';
import { storesOf, type BrandStoreLink, type StoreEntry } from './brand-search.js';
import type { ListQuery } from './catalogue-view.js';
import { groupLabel } from './group-label.js';
import { USAGE_QUERY_MAX } from './usage.js';

/*
 * Ruling 435 (owner 25-11-2026: "do not show products in search as Amazon never does it; rather
 * show searches, trending, stores etc"). The search box suggests words, never products: while
 * typing, the person's matching recent searches (clock, ×), then search completions (the typed
 * part plain, the rest bold), up to two "in <group>" lines under the first, then the brand's
 * store. Empty: recent searches, Trending, Popular stores (A to Z) and a few categories. The
 * completions come from the search history read (recent, trending) and the catalogue's own words
 * (brand + group, a spec or a family: "hp laptop", "hp laptop i5", "asus gaming laptop", "hp
 * victus"), read once with the history: no read while typing, no price, photo or product id.
 */

/** Completions shown while typing, the matching recent searches included. */
export const SUGGEST_MAX = 8;
/** Of those, recent searches at most. */
export const SUGGEST_RECENT_MAX = 3;
/** "in <group>" lines under the first completion. */
export const SUGGEST_SCOPED_MAX = 2;
/** Catalogue words sent with the history read (most items first). */
export const SUGGEST_PHRASES_MAX = 400;
/** Recent searches shown on the empty panel (room for Popular stores and categories). */
export const SUGGEST_RECENT_EMPTY = 5;
/** Categories shown on the empty panel. */
export const SUGGEST_GROUPS_SHOWN = 6;

const Slug = z.string().regex(/^[a-z0-9-]{1,80}$/);

/** A catalogue search phrase: its words, how many items it fits, its top groups (slugs). */
export const SuggestPhrase = z.strictObject({
  q: z.string().min(1).max(USAGE_QUERY_MAX),
  n: z.number().int().min(0),
  g: z.array(Slug).max(SUGGEST_SCOPED_MAX),
});
export type SuggestPhrase = z.infer<typeof SuggestPhrase>;

/** An item group with items: slug, SAP name (shown tidied) and its item count. */
export const SuggestGroup = z.strictObject({
  slug: Slug,
  name: z.string().min(1).max(100),
  n: z.number().int().min(0),
});
export type SuggestGroup = z.infer<typeof SuggestGroup>;

// ------------------------------------------------------------------ the catalogue's words (API)

/** One listed item, as the API reads it for the words. */
export interface PhraseItem {
  /** The store's name ("HP", "Dell" for DELL COMMERCIAL). */
  brand: string;
  /** SAP item group name and slug. */
  group: string;
  groupSlug: string;
  category: string | null;
  name: string;
  specs: unknown;
}

/*
 * Unit figures read the same both ways (owner 25-11-2026): "7kg", "7 kg", "7.0kg" and "7.0 kg"
 * are all "7 kg"; the same for L, ton, inch, star, GB, TB and W. Only a figure standing as its
 * own word is touched, so model codes ("MWMTL070RP1", "i5") and versions ("usb 3.0") never change.
 */
const UNITS: Readonly<Record<string, string>> = {
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  l: 'l',
  lt: 'l',
  ltr: 'l',
  ltrs: 'l',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  ton: 'ton',
  tons: 'ton',
  tonne: 'ton',
  inch: 'inch',
  inches: 'inch',
  '"': 'inch',
  star: 'star',
  gb: 'gb',
  tb: 'tb',
  w: 'w',
  watt: 'w',
  watts: 'w',
};
const UNIT_WORDS = Object.keys(UNITS);
/** "7.0" -> "7", "1.50" -> "1.5". */
const figure = (n: string) => (n.includes('.') ? n.replace(/\.?0+$/, '') : n);
/** A unit, or (at the end of what is typed) the start of one: "7k" is on its way to "7 kg". */
const unitAt = (w: string | undefined, last: boolean): string | null => {
  if (w === undefined || w === '') return null;
  const full = UNITS[w];
  if (full !== undefined) return full;
  return last && UNIT_WORDS.some((u) => u.startsWith(w)) ? w : null;
};

/** Lower-case words with every unit figure as "<figure> <unit>" (see above). */
export function tidyUnits(words: string): string {
  const t = words.split(' ');
  const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const w = t[i]!;
    const m = /^(\d+(?:\.\d+)?)([a-z"]+)?$/.exec(w);
    if (m === null) {
      out.push(w);
      continue;
    }
    const n = m[1]!;
    if (m[2] !== undefined) {
      const u = unitAt(m[2], i === t.length - 1);
      out.push(u === null ? w : `${figure(n)} ${u}`);
      continue;
    }
    const u = unitAt(t[i + 1], i + 1 === t.length - 1);
    if (u === null) out.push(w);
    else {
      out.push(`${figure(n)} ${u}`);
      i++;
    }
  }
  return out.join(' ');
}

const lower = (s: string) => tidyUnits(s.toLowerCase().replace(/\s+/g, ' ').trim());

/** The group as people search it: "LED TV Smart" -> "smart led tv". */
export function groupNoun(name: string): string {
  const g = lower(groupLabel(name));
  return g.endsWith(' smart') ? `smart ${g.slice(0, -' smart'.length)}` : g;
}

/** "Core i5" -> "i5", "Core Ultra 5" -> "ultra 5", "Ryzen 7" -> "ryzen 7". */
function processorWords(p: string): string {
  const w = lower(p);
  return w.replace(/^core (i\d)$/, '$1').replace(/^core (ultra \d)$/, '$1');
}

const NOT_FAMILY = new Set([
  'gaming',
  'laptop',
  'notebook',
  'desktop',
  'with',
  'and',
  'the',
  'new',
]);

/**
 * The family in an IT item's name: the plain words after the brand, before the model ("Laptop
 * HP Omnibook 3 14-HT0050TU" -> "omnibook"; "Laptop Hp Gaming Victus 15-FB3120AX" -> "victus").
 */
export function familyOf(name: string, brand: string): string | null {
  const words = name.split(/\s+/);
  const b = lower(brand).split(' ')[0] ?? '';
  const at = words.findIndex((w) => lower(w) === b);
  if (at < 0) return null;
  const out: string[] = [];
  for (const w of words.slice(at + 1)) {
    if (!/^[A-Za-z]{3,}$/.test(w)) break;
    if (NOT_FAMILY.has(lower(w))) continue;
    out.push(lower(w));
    if (out.length === 2) break;
  }
  return out.length > 0 ? out.join(' ') : null;
}

const specOf = (s: unknown): Record<string, unknown> =>
  s !== null && typeof s === 'object' ? (s as Record<string, unknown>) : {};

/** The search phrases one item fits. */
export function itemPhrases(it: PhraseItem): string[] {
  const b = lower(it.brand);
  const g = groupNoun(it.group);
  const s = specOf(it.specs);
  const out = [b, g, `${b} ${g}`];
  if (s['gaming'] === true) out.push(`gaming ${g}`, `${b} gaming ${g}`);
  if (typeof s['processor'] === 'string' && s['processor'] !== '')
    out.push(`${b} ${g} ${processorWords(s['processor'])}`);
  if (typeof s['star'] === 'number') out.push(`${s['star']} star ${g}`);
  if (typeof s['tons'] === 'number')
    out.push(`${s['tons']} ton ${g}`, `${b} ${s['tons']} ton ${g}`);
  if (typeof s['load'] === 'string')
    out.push(`${s['load']} load ${g}`, `${b} ${s['load']} load ${g}`);
  if (typeof s['kg'] === 'number')
    out.push(
      `${s['kg']} kg ${g}`,
      ...(typeof s['load'] === 'string' ? [`${b} ${s['kg']} kg ${s['load']} load`] : []),
    );
  if (typeof s['litres'] === 'number') out.push(`${s['litres']} l ${g}`);
  if (typeof s['door'] === 'string')
    out.push(s['door'] === 'side-by-side' ? `side by side ${g}` : `${s['door']} door ${g}`);
  if (typeof s['inches'] === 'number') out.push(`${s['inches']} inch ${g}`);
  if (typeof s['type'] === 'string' && s['kind'] === 'cooler') out.push(`${s['type']} ${g}`);
  if (it.category === 'IT') {
    const f = familyOf(it.name, it.brand);
    if (f !== null && f !== b && !g.includes(f)) out.push(`${b} ${f}`);
  }
  return [...new Set(out.map(lower).filter((w) => w !== '' && w.length <= USAGE_QUERY_MAX))];
}

/**
 * The catalogue's search words: each phrase with the items it fits and its top two groups, most
 * items first (ties A to Z), at most SUGGEST_PHRASES_MAX; and the groups with items, most first.
 */
export function catalogueWords(items: readonly PhraseItem[]): {
  phrases: SuggestPhrase[];
  groups: SuggestGroup[];
} {
  const phrases = new Map<string, { n: number; g: Map<string, number> }>();
  const groups = new Map<string, SuggestGroup>();
  for (const it of items) {
    const gr = groups.get(it.groupSlug) ?? { slug: it.groupSlug, name: it.group, n: 0 };
    gr.n += 1;
    groups.set(it.groupSlug, gr);
    for (const q of itemPhrases(it)) {
      const p = phrases.get(q) ?? { n: 0, g: new Map<string, number>() };
      p.n += 1;
      p.g.set(it.groupSlug, (p.g.get(it.groupSlug) ?? 0) + 1);
      phrases.set(q, p);
    }
  }
  const most = <T>(a: [T, number], b: [T, number]) =>
    b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
  return {
    phrases: [...phrases.entries()]
      .map(([q, p]) => ({
        q,
        n: p.n,
        g: [...p.g.entries()]
          .sort(most)
          .slice(0, SUGGEST_SCOPED_MAX)
          .map(([slug]) => slug),
      }))
      .sort((a, b) => b.n - a.n || a.q.localeCompare(b.q))
      .slice(0, SUGGEST_PHRASES_MAX),
    groups: [...groups.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
  };
}

// ------------------------------------------------------------------ the panel (web and phone)

/** What is typed, as matched: lower case, single spaces, no leading space (a trailing one counts). */
export const typedWords = (typed: string): string =>
  tidyUnits(
    typed
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^ /, '')
      .slice(0, USAGE_QUERY_MAX),
  );

/** -1: what is typed itself; 0: starts with it; 1: a later word does; null: no match. */
function matchRank(phrase: string, t: string): -1 | 0 | 1 | null {
  const p = lower(phrase);
  if (p === t.trim()) return -1;
  if (p.startsWith(t)) return 0;
  if (p.includes(` ${t}`)) return 1;
  return null;
}

/** A completion's text in pieces: the typed part plain, the rest bold (as Amazon shows them). */
export interface SuggestPiece {
  text: string;
  bold: boolean;
}

export function boldRest(phrase: string, typed: string): SuggestPiece[] {
  const t = typedWords(typed);
  // a recent search kept as typed ("7kg"): matched tidied, shown as it was, all bold
  const p = phrase.toLowerCase() === lower(phrase) ? phrase.toLowerCase() : '\u0000';
  const at =
    t === '' ? -1 : p.startsWith(t) ? 0 : p.indexOf(` ${t}`) + (p.includes(` ${t}`) ? 1 : 0);
  const pieces: SuggestPiece[] =
    at < 0 || t === ''
      ? [{ text: phrase, bold: true }]
      : [
          { text: phrase.slice(0, at), bold: true },
          { text: phrase.slice(at, at + t.length), bold: false },
          { text: phrase.slice(at + t.length), bold: true },
        ];
  return pieces.filter((x) => x.text !== '');
}

export interface SuggestSource {
  recent: readonly string[];
  trending: readonly string[];
  phrases?: readonly SuggestPhrase[];
  groups?: readonly SuggestGroup[];
}

/** A scoped line under the first completion: "hp in Laptop" opens the search in that group. */
export interface ScopedLine {
  q: string;
  label: string;
  query: ListQuery;
}

export interface Suggestions {
  /** Matching recent searches (clock, ×), at most SUGGEST_RECENT_MAX. */
  recent: string[];
  /** Search completions (magnifier), best match first. */
  words: string[];
  /** Up to two "in <group>" lines under the first completion. */
  scoped: ScopedLine[];
}

const TRENDING_WEIGHT = 1_000_000;

/**
 * The words suggested for what is typed: matching recent searches first, then completions from
 * Trending and the catalogue's words, best match first (starts with the words, then a later word
 * does), then the most searched or the most items, then the shorter; once each; at most
 * SUGGEST_MAX in all. Never by brand.
 */
export function suggestWords(typed: string, src: SuggestSource): Suggestions {
  const t = typedWords(typed);
  if (t.trim() === '') return { recent: [], words: [], scoped: [] };
  const seen = new Set<string>();
  // a search kept twice in its spellings ("7kg", "7.0 kg") shows once, the newest
  const recent: string[] = [];
  for (const w of src.recent) {
    if (recent.length === SUGGEST_RECENT_MAX) break;
    if (matchRank(w, t) === null || seen.has(lower(w))) continue;
    seen.add(lower(w));
    recent.push(w);
  }
  const pool: { q: string; rank: number; score: number }[] = [];
  src.trending.forEach((w, i) => {
    const rank = matchRank(w, t);
    if (rank !== null) pool.push({ q: lower(w), rank, score: TRENDING_WEIGHT - i });
  });
  for (const p of src.phrases ?? []) {
    const rank = matchRank(p.q, t);
    if (rank !== null) pool.push({ q: lower(p.q), rank, score: p.n });
  }
  pool.sort(
    (a, b) =>
      a.rank - b.rank || b.score - a.score || a.q.length - b.q.length || a.q.localeCompare(b.q),
  );
  const words: string[] = [];
  for (const c of pool) {
    if (recent.length + words.length >= SUGGEST_MAX) break;
    if (seen.has(c.q)) continue;
    seen.add(c.q);
    words.push(c.q);
  }
  return { recent, words, scoped: scopedLines(words[0], src) };
}

/** The first completion's top groups, when the words do not already name the group. */
export function scopedLines(first: string | undefined, src: SuggestSource): ScopedLine[] {
  if (first === undefined) return [];
  const phrase = (src.phrases ?? []).find((p) => p.q === first);
  if (!phrase) return [];
  const names = new Map((src.groups ?? []).map((g) => [g.slug, g.name]));
  const out: ScopedLine[] = [];
  for (const slug of phrase.g) {
    const name = names.get(slug);
    if (name === undefined) continue;
    const noun = groupNoun(name);
    const named = (w: string) => ` ${first} `.includes(` ${w} `);
    if (named(noun) || named(noun.replace(/s$/, ''))) continue;
    out.push({ q: first, label: groupLabel(name), query: { q: first, group: slug } });
  }
  return out.slice(0, SUGGEST_SCOPED_MAX);
}

/** Popular stores on the empty panel: every brand store, A to Z (no brand first). */
export function popularStores(brands: readonly BrandStoreLink[]): StoreEntry[] {
  return storesOf(brands).sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );
}

/** The categories on the empty panel: the groups with the most items, labelled. */
export function topGroups(
  groups: readonly SuggestGroup[] | undefined,
  max = SUGGEST_GROUPS_SHOWN,
): { slug: string; label: string }[] {
  return (groups ?? []).slice(0, max).map((g) => ({ slug: g.slug, label: groupLabel(g.name) }));
}
