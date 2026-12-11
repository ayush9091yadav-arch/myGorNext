import { z } from 'zod';
import {
  storeSuggestions,
  storesOf,
  type BrandStoreLink,
  type StoreEntry,
} from './brand-search.js';
import type { ListQuery } from './catalogue-view.js';
import { groupLabel } from './group-label.js';
import { SEARCH_SYNONYMS, normaliseSearchText } from './search.js';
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
  // Ruling 438: a category with what people ask of it ("laptop i5", "laptop 16 gb").
  const cpu =
    typeof s['processor'] === 'string' && s['processor'] !== ''
      ? processorWords(s['processor'])
      : null;
  const ram = typeof s['ram'] === 'string' && /^\d+ ?gb$/i.test(s['ram']) ? lower(s['ram']) : null;
  if (cpu !== null) out.push(`${b} ${g} ${cpu}`, `${g} ${cpu}`);
  if (ram !== null) out.push(`${g} ${ram}`);
  // the pair only for what people type as one ("laptop i5 16 gb"), not "laptop core 3 8 gb"
  if (cpu !== null && ram !== null && /^i\d$/.test(cpu)) out.push(`${g} ${cpu} ${ram}`);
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
  return [
    ...new Set(
      out.map(lower).filter((w) => w !== '' && w.length <= USAGE_QUERY_MAX && !looksLikeCode(w)),
    ),
  ];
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

/*
 * Ruling 438 (owner 25-11-2026: "why is products showing like 14-HT0050TU"): the panel suggests
 * what people search, never a model or part number. A word is a code when it has a dash or a
 * slash beside a digit ("14-ht0050tu", "10.5/6.0kg"), mixes 2+ letters with 2+ digits
 * ("mwmsa140gdx", "fd1458tu", "b13m") or is 4+ digits ("3420"); spec words people type are not
 * ("i5", "16gb", "rtx4050", "x360", "ryzen 7", "7 kg", "1.5 ton", "4k").
 */
const SPEC_WORD =
  /^(?:i[3579]|r[3579]|\d+(?:\.\d+)?(?:kg|l|ltr|ton|inch|in|gb|tb|mb|w|hz|mp|mah|k|p|g|v|star)|[rg]tx\d{3,4}|rx\d{3,4}|gen\d{1,2}|\d+(?:st|nd|rd|th)|ddr\d|wifi\d|usb\d|m\d)$/;

const codeWord = (w: string): boolean => {
  if (w === '' || SPEC_WORD.test(w)) return false;
  if (/[-/]/.test(w) && /\d/.test(w)) return true;
  const letters = (w.match(/[a-z]/g) ?? []).length;
  const digits = (w.match(/\d/g) ?? []).length;
  if (letters === 0) return digits >= 4 && !/\./.test(w);
  return letters >= 2 && digits >= 2 && w.length >= 4;
};

/** Whether words are (or hold) a model or part number: "14-HT0050TU", "hp mwmsa140gdx". */
export function looksLikeCode(words: string): boolean {
  // a figure with its unit ("1000 w", "190 l") is one spec, not a code
  const t = tidyUnits(words.toLowerCase().replace(/\s+/g, ' ').trim()).replace(
    /(^| )\d+(?:\.\d+)? (?:kg|l|ton|inch|star|gb|tb|w)(?= |$)/g,
    ' ',
  );
  return t.split(' ').some(codeWord);
}

/** -1: what is typed itself; 0: starts with it; 1: a later word does; null: no match. */
function matchRank(phrase: string, t: string): -1 | 0 | 1 | null {
  const p = lower(phrase);
  if (p === t.trim()) return -1;
  if (p.startsWith(t)) return 0;
  if (p.includes(` ${t}`)) return 1;
  return null;
}

/** The dealer words and what they mean, normalised ("fridge" -> "refrigerator"). */
const SAYINGS: { say: string; mean: string[] }[] = SEARCH_SYNONYMS.flatMap((syn) => {
  const mean = [
    ...new Set([syn.label, ...syn.means].map((m) => lower(normaliseSearchText(m)))),
  ].filter((m) => m !== '' && !m.includes(' and '));
  return syn.say.map((say) => ({ say: lower(normaliseSearchText(say)), mean }));
});

/**
 * Ruling 438: the typed words with a dealer word read as what it means ("fridge" ->
 * "refrigerator", "washer" -> "washing machine", "tv" -> "led tv"), whole words only.
 */
export function typedMeanings(t: string): string[] {
  const words = t.trim();
  if (words === '') return [];
  const out = new Set<string>();
  const padded = ` ${words} `;
  // the last word still being typed ("frid" of "fridge"), 3+ letters
  const last = t.endsWith(' ') ? '' : (words.split(' ').at(-1) ?? '');
  const head = words.slice(0, words.length - last.length);
  for (const { say, mean } of SAYINGS) {
    const whole = padded.includes(` ${say} `);
    const part =
      !whole && last.length >= 3 && say.startsWith(last) && !mean.some((m) => m.startsWith(last));
    if (!whole && !part) continue;
    for (const m of mean) {
      if (m === say) continue;
      const alt = whole ? padded.replace(` ${say} `, ` ${m} `).trim() : `${head}${m}`;
      if (alt !== words) out.add(t.endsWith(' ') ? `${alt} ` : alt);
    }
  }
  return [...out].slice(0, 6);
}

/** The best rank of a phrase for the words or what they mean (a meaning ranks after). */
function rankFor(phrase: string, t: string, alts: readonly string[]): number | null {
  const r = matchRank(phrase, t);
  if (r !== null) return r;
  let best: number | null = null;
  for (const a of alts) {
    const x = matchRank(phrase, a);
    if (x !== null && (best === null || x + 2 < best)) best = x + 2;
  }
  return best;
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
  /** Ruling 438: the catalogue's brands, for the store rows ("HP Store"). */
  brands?: readonly BrandStoreLink[];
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
  /** Ruling 438: matching Trending searches (not already a recent one), at most SUGGEST_TRENDING_MAX. */
  trending: string[];
  /** Search completions (magnifier), best match first. */
  words: string[];
  /** Up to two "in <group>" lines under the first completion (none when a brand is typed). */
  scoped: ScopedLine[];
  /** Ruling 438: the brand stores the words start ("hp" -> HP Store), shown after Trending. */
  stores: BrandStoreLink[];
  /**
   * Ruling 438: what is typed is a model or part number ("14-ht"): the panel's only row,
   * "Search for '14-ht'" (as typed, spaces tidied); null otherwise.
   */
  searchFor: string | null;
}

/** Of the rows while typing, Trending matches at most. */
export const SUGGEST_TRENDING_MAX = 2;

const NONE: Suggestions = {
  recent: [],
  trending: [],
  words: [],
  scoped: [],
  stores: [],
  searchFor: null,
};

/**
 * The panel while typing (Ruling 438, amending Ruling 435 (a)): the matching recent searches
 * (clock), then matching Trending searches, then the brand's store, then completions from the
 * catalogue's words; never a model code (a typed code shows only "Search for ..."). Completions:
 * the words themselves, then for a typed brand its categories ("hp laptop", "hp aio": only what
 * the brand has), then by items: a phrase starting with the words counts its items, one where a
 * later word starts with them half, one matching what a dealer word means ("fridge" ->
 * "refrigerator") a third; then the shorter. Once each; at most SUGGEST_MAX rows of words.
 */
export function suggestWords(typed: string, src: SuggestSource): Suggestions {
  const t = typedWords(typed);
  if (t.trim() === '') return NONE;
  if (looksLikeCode(t)) return { ...NONE, searchFor: typed.trim().replace(/\s+/g, ' ') };
  let alts = typedMeanings(t);
  const usable = (w: string) => !looksLikeCode(w);
  const seen = new Set<string>();
  // a search kept twice in its spellings ("7kg", "7.0 kg") shows once, the newest
  const recent: string[] = [];
  for (const w of src.recent) {
    if (recent.length === SUGGEST_RECENT_MAX) break;
    if (!usable(w) || rankFor(w, t, alts) === null || seen.has(lower(w))) continue;
    seen.add(lower(w));
    recent.push(w);
  }
  const trending: string[] = [];
  const hot = src.trending
    .map((w, i) => ({ q: lower(w), rank: rankFor(w, t, alts), i }))
    .filter((x): x is { q: string; rank: number; i: number } => x.rank !== null && usable(x.q))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  for (const { q } of hot) {
    if (trending.length === SUGGEST_TRENDING_MAX) break;
    if (seen.has(q)) continue;
    seen.add(q);
    trending.push(q);
  }
  const entries = storesOf(src.brands ?? []);
  const stores = storeSuggestions(typed, entries);
  // a brand typed (or being typed): its categories come first ("hp" -> "hp laptop", "hp aio")
  const brandWords = entries
    .filter((e) => stores.some((s) => s.slug === e.slug))
    .flatMap((e) => e.aliases);
  // a brand with one slip ("asis"): complete as the brand itself
  if (stores.length > 0 && !brandWords.some((a) => a.startsWith(t.trim()) || t.startsWith(a)))
    alts = [...alts, ...brandWords];
  const nouns = new Set((src.groups ?? []).map((g) => groupNoun(g.name)));
  const brandCategory = (q: string) =>
    brandWords.some((a) => q.startsWith(`${a} `) && nouns.has(q.slice(a.length + 1)));
  const pool: { q: string; rank: number; kind: number; n: number }[] = [];
  for (const p of src.phrases ?? []) {
    const rank = rankFor(p.q, t, alts);
    if (rank === null || !usable(p.q)) continue;
    const q = lower(p.q);
    const kind = rank === -1 || brandWords.includes(q) ? 0 : brandCategory(q) ? 1 : 2;
    pool.push({ q, rank, kind, n: p.n });
  }
  // a later-word match counts half ("lap": "hp laptop" with 27 items beside "laptop 8 gb" with
  // 12), a meaning a third
  const weight = (c: { rank: number; n: number }) => c.n / (1 + Math.max(c.rank, 0));
  pool.sort(
    (a, b) =>
      a.kind - b.kind ||
      weight(b) - weight(a) ||
      a.rank - b.rank ||
      a.q.length - b.q.length ||
      a.q.localeCompare(b.q),
  );
  const words: string[] = [];
  for (const c of pool) {
    if (recent.length + trending.length + words.length >= SUGGEST_MAX) break;
    if (seen.has(c.q)) continue;
    seen.add(c.q);
    words.push(c.q);
  }
  return {
    recent,
    trending,
    words,
    scoped: stores.length > 0 ? [] : scopedLines(words[0], src),
    stores,
    searchFor: null,
  };
}

/** Ruling 438: the empty panel's searches (no model code): recent (newest 5) and Trending. */
export function emptyPanel(src: SuggestSource): { recent: string[]; trending: string[] } {
  const seen = new Set<string>();
  const recent: string[] = [];
  for (const w of src.recent) {
    if (recent.length === SUGGEST_RECENT_EMPTY) break;
    if (looksLikeCode(w) || seen.has(lower(w))) continue;
    seen.add(lower(w));
    recent.push(w);
  }
  return { recent, trending: src.trending.filter((w) => !looksLikeCode(w)) };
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

// ------------------------------------------------------- search redesign (owner 11-12-2026)

/** Products suggested while typing, at most this many. */
export const SUGGEST_PRODUCTS = 4;
/** No product suggestions under this many typed letters. */
export const SUGGEST_PRODUCTS_FROM = 2;

/**
 * The products read while typing: the list read with `suggest=1` (review P1 point 18), so the
 * words are never a search the person made (no search event, history line or miss count).
 * Null when too little is typed.
 */
export function suggestProductsPath(typed: string): string | null {
  const q = typed.trim().replace(/\s+/g, ' ');
  if (q.length < SUGGEST_PRODUCTS_FROM) return null;
  return `/catalogue/products?q=${encodeURIComponent(q.slice(0, 120))}&suggest=1`;
}

/**
 * The item groups whose name has a word starting with what is typed ("lap" → Laptops), the
 * biggest first, at most `max`.
 */
export function typedGroups(
  typed: string,
  groups: readonly SuggestGroup[] | undefined,
  max = 3,
): { slug: string; label: string }[] {
  const t = typed.trim().toLowerCase();
  if (t.length < 2) return [];
  return (groups ?? [])
    .filter((g) =>
      groupLabel(g.name)
        .toLowerCase()
        .split(/[\s/&,-]+/)
        .some((w) => w.startsWith(t) || (w.length >= 3 && t.startsWith(w))),
    )
    .slice(0, max)
    .map((g) => ({ slug: g.slug, label: groupLabel(g.name) }));
}

/**
 * A product's name with each typed word found at a word's start marked ("lapt" in "Laptop i5 …"),
 * case aside; the rest plain.
 */
export function typedParts(name: string, typed: string): { text: string; typed: boolean }[] {
  const words = typed
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return [{ text: name, typed: false }];
  const low = name.toLowerCase();
  const marks: [number, number][] = [];
  for (const w of words) {
    let at = low.indexOf(w);
    while (at > 0 && /[a-z0-9]/.test(low[at - 1] ?? '')) at = low.indexOf(w, at + 1);
    if (at >= 0) marks.push([at, at + w.length]);
  }
  marks.sort((a, b) => a[0] - b[0]);
  const out: { text: string; typed: boolean }[] = [];
  let i = 0;
  for (const [a, b] of marks) {
    if (a < i) continue;
    if (a > i) out.push({ text: name.slice(i, a), typed: false });
    out.push({ text: name.slice(a, b), typed: true });
    i = b;
  }
  if (i < name.length) out.push({ text: name.slice(i), typed: false });
  return out;
}
