/*
 * Forgiving product search (Ruling 395): one normaliser, a light English stemmer and the
 * dealer-word synonym list, shared by the API (the query) and the sync worker (the stored
 * `catalogue.item.search` text). Approach: the stored text is NOT stemmed; the query side
 * matches a word if the word OR its stem occurs in the text (ILIKE substring), so "laptops"
 * finds "laptop" and the stored text needs no rebuild.
 *
 * The synonym list is maintained here, in code. Editing it from Sales Connect is out of scope
 * for now (a later plan may move it to a table).
 */

import { unitSearchRegex, withUnitTokens } from './unit-search.js';

/** At most this many query words are used (decision 108). */
export const SEARCH_MAX_TOKENS = 6;
/** A query word is cut to this many characters. */
export const SEARCH_TOKEN_MAX = 40;

/**
 * Lower case, every run of characters other than letters and digits one space, trimmed.
 * Exactly how the sync builds `item.search` (decision 108), so "A.C." = "a c" and
 * "Led-TV" = "led tv".
 */
export function normaliseSearchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The query's words: normalised, at most 6 of at most 40 characters each. Ruling 436: a figure
 * with a unit is one canonical word ("7.0 KG", "7 kilo" -> "7kg"; see unit-search.ts).
 */
export function searchTokens(q: string): string[] {
  return withUnitTokens(q, normaliseSearchText)
    .filter((t) => t.length > 0)
    .slice(0, SEARCH_MAX_TOKENS)
    .map((t) => t.slice(0, SEARCH_TOKEN_MAX));
}

/** A name without spaces: "A.C." and "ac" are both "ac", "Led-TV" and "ledtv" both "ledtv". */
export const compactName = (s: string): string => normaliseSearchText(s).replace(/ /g, '');

/** Words that end like a plural but are not one (left as they are). */
const NO_STEM = new Set([
  'series',
  'species',
  'lens',
  'news',
  'canvas',
  'bios',
  'chassis',
  'always',
  'plus',
  'gas',
  'bus',
  'ups',
]);

/**
 * A light English stemmer for plurals only: batteries -> battery, boxes -> box, switches ->
 * switch, laptops -> laptop, machines -> machine. A word with a digit (a model or part number,
 * "8gb", "15s") or shorter than 4 letters is never touched.
 */
export function stemToken(t: string): string {
  if (t.length < 4 || /\p{N}/u.test(t) || NO_STEM.has(t)) return t;
  if (t.endsWith('ies') && t.length > 4) return `${t.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(t)) return t;
  if (/(x|ch|sh|ss|z)es$/.test(t)) return t.slice(0, -2);
  if (t.endsWith('s')) return t.slice(0, -1);
  return t;
}

export interface SearchSynonym {
  /** What a dealer types (one or more words, normalised and stemmed when compared). */
  say: readonly string[];
  /** Item group names (or words of them) it means; also searched as text when every word is 3+ letters. */
  means: readonly string[];
  /** Shown as "Showing results for <label>". */
  label: string;
  /**
   * Ruling 415: also an item whose stored specs say so: `gaming` = a laptop, desktop, AIO or
   * workstation with its own graphics or of a gaming series (`isGaming`).
   */
  spec?: 'gaming';
}

/**
 * Indian dealer words -> our item group names (owner 23-11-2026). Matching is on whole words
 * after normalising and stemming, so plurals ("fridges") match too. Group names match when the
 * meant words occur as a run of whole words of the name ("led tv" matches "Led-TV Smart (18%)")
 * or the names are equal without spaces ("ac" = "A.C.").
 */
export const SEARCH_SYNONYMS: readonly SearchSynonym[] = [
  { say: ['notebook', 'notebook pc', 'ultrabook'], means: ['laptop'], label: 'laptop' },
  {
    say: ['fridge', 'frig', 'frige', 'refrigerater', 'refridgerator', 'refrigirator'],
    means: ['refrigerator'],
    label: 'refrigerator',
  },
  {
    say: ['tv', 'television', 'smart tv', 'led tv', 'ledtv', 'smarttv', 'tele vision'],
    means: ['led tv', 'tv', 'television'],
    label: 'LED TV',
  },
  {
    say: [
      'ac',
      'a c',
      'aircon',
      'air con',
      'air conditioner',
      'airconditioner',
      'split',
      'split ac',
      'window ac',
      'inverter ac',
    ],
    means: ['a c', 'air conditioner'],
    label: 'AC',
  },
  {
    say: ['geyser', 'gyser', 'geaser', 'water heater', 'geyser heater'],
    means: ['instant heater', 'storage heater', 'water heater', 'geyser'],
    label: 'water heater',
  },
  {
    say: ['all in one', 'allinone', 'desktop', 'pc', 'computer', 'cpu', 'desktop pc'],
    means: ['aio', 'desktop', 'all in one'],
    label: 'desktop and all-in-one',
  },
  {
    // Ruling 438: "wm" / "w/m" as dealers write it (never searched as a substring: "%wm%" is in
    // Midea's model codes "MWM...").
    say: [
      'washer',
      'washing',
      'washing machine',
      'washingmachine',
      'front load',
      'top load',
      'wm',
      'w m',
    ],
    means: ['washing machine'],
    label: 'washing machine',
  },
  {
    say: ['mixer', 'grinder', 'mixie', 'mixi', 'mixer grinder', 'mixergrinder'],
    means: ['mixer grinder'],
    label: 'mixer grinder',
  },
  { say: ['dish washer', 'dishwasher'], means: ['dishwasher'], label: 'dishwasher' },
  { say: ['airfryer', 'air fryer'], means: ['air fryer'], label: 'air fryer' },
  { say: ['tab', 'ipad'], means: ['tablet'], label: 'tablet' },
  // Ruling 438: a monitor as dealers say it.
  {
    say: ['monitor', 'display', 'led monitor', 'lcd monitor', 'computer monitor'],
    means: ['led monitor', 'monitor'],
    label: 'monitor',
  },
  { say: ['air cooler', 'aircooler', 'cooler'], means: ['cooler'], label: 'cooler' },
  // Owner 23-11-2026: "why is gaming only 5 SKUs?" Only 5 names say "Gaming"; a gaming laptop is
  // one with its own graphics (RTX / GTX / Radeon RX / Arc) or of a gaming series (Ruling 415).
  { say: ['gaming', 'gamer', 'gamers'], means: [], label: 'gaming', spec: 'gaming' },
];

const stemWords = (s: string): string[] =>
  normaliseSearchText(s)
    .split(' ')
    .filter((w) => w.length > 0)
    .map(stemToken);

/** Synonym phrases by their stemmed words, longest first (greedy match). */
const PHRASES: { words: string[]; syn: SearchSynonym }[] = SEARCH_SYNONYMS.flatMap((syn) =>
  syn.say.map((s) => ({ words: stemWords(s), syn })),
).sort((a, b) => b.words.length - a.words.length);
const MAX_PHRASE = Math.max(...PHRASES.map((p) => p.words.length));

/** One query term: a word, or several words a synonym phrase took together. */
export interface SearchTerm {
  /** The term's words as typed (normalised). */
  text: string;
  /** Substrings, any of which in the search text matches (the word and its stem). */
  contains: string[];
  /** Item group names a synonym says the term means (resolved by the API). */
  means: string[];
  /** The synonym's label when one applied. */
  label: string | null;
  /** Ruling 415: items whose stored specs say this also match (see SearchSynonym.spec). */
  spec: 'gaming' | null;
  /**
   * Ruling 436: a unit word ("7kg") matches this Postgres regular expression instead of a
   * substring (the canonical word or SAP's spellings "7 0kg", "7 kg"; never "17kg" or "7 5kg").
   */
  regex?: string;
}

/** A word may be searched as a substring: 3+ characters, or any word with a digit. */
const longEnough = (w: string) => w.length >= 3 || /\p{N}/u.test(w);

/**
 * The query's terms: each word with its stem, and synonym phrases (longest first) taken
 * together with what they mean. A word of 1-2 letters that is a synonym ("ac", "tv", "pc") is
 * NOT also searched as a substring: "%ac%" would match "black", "pack" and "machine".
 */
export function expandSearch(tokens: readonly string[]): SearchTerm[] {
  const stems = tokens.map(stemToken);
  const out: SearchTerm[] = [];
  for (let i = 0; i < tokens.length;) {
    let hit: { n: number; syn: SearchSynonym } | null = null;
    for (const p of PHRASES) {
      const n = p.words.length;
      if (n > MAX_PHRASE || i + n > tokens.length) continue;
      if (p.words.every((w, k) => stems[i + k] === w || tokens[i + k] === w)) {
        hit = { n, syn: p.syn };
        break;
      }
    }
    const n = hit?.n ?? 1;
    const words = tokens.slice(i, i + n);
    const unit = n === 1 ? unitSearchRegex(words[0] ?? '') : null;
    if (unit !== null) {
      out.push({
        text: words[0] ?? '',
        contains: [],
        means: [],
        label: null,
        spec: null,
        regex: unit,
      });
      i += 1;
      continue;
    }
    const text = words.join(' ');
    const contains = new Set<string>();
    if (n === 1) {
      const t = words[0] ?? '';
      if (hit === null || longEnough(t)) {
        contains.add(t);
        contains.add(stemToken(t));
      }
    } else if (words.every(longEnough)) {
      contains.add(text);
      contains.add(words.map(stemToken).join(' '));
    }
    const means = hit === null ? [] : [...hit.syn.means];
    for (const m of means) {
      const mw = normaliseSearchText(m);
      if (mw.split(' ').every((w) => w.length >= 3)) contains.add(mw);
    }
    out.push({
      text,
      contains: [...contains],
      means,
      label: hit?.syn.label ?? null,
      spec: hit?.syn.spec ?? null,
    });
    i += n;
  }
  return out;
}

/**
 * Whether a group or brand name is meant by a phrase: the phrase's (stemmed) words occur as a
 * run of whole words of the (stemmed) name, or the two are equal without spaces ("ac" =
 * "A.C."). A phrase with a digit never names a group (model numbers are not group names).
 */
export function nameMatches(name: string, phrase: string): boolean {
  const p = stemWords(phrase);
  if (p.length === 0 || p.some((w) => /\p{N}/u.test(w))) return false;
  if (compactName(name) === p.join('')) return true;
  const n = stemWords(name);
  for (let i = 0; i + p.length <= n.length; i++) if (p.every((w, k) => n[i + k] === w)) return true;
  return false;
}

/** "Showing results for ..." text: a synonym's label in place of its term. */
export const searchShowing = (terms: readonly SearchTerm[]): string =>
  terms.map((t) => t.label ?? t.text).join(' ');

/** Single words a typo may be corrected to (synonym words and meanings, 4+ letters). */
export const SEARCH_VOCABULARY: readonly string[] = [
  ...new Set(
    SEARCH_SYNONYMS.flatMap((s) => [...s.say, ...s.means])
      .flatMap((p) => normaliseSearchText(p).split(' '))
      .filter((w) => w.length >= 4),
  ),
].sort();
