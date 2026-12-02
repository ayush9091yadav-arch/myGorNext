import { z } from 'zod';
import { brandKit } from './brand-kit.js';

/**
 * Ruling 424 (owner 24-11-2026): searching a brand opens its store, as on Amazon. A store is one
 * brand as people say it: SAP's sub-lines ("DELL COMMERCIAL", "BPL SDA") fold into their brand
 * (Ruling 423's kits); the store opens at the kit's first catalogue slug present.
 */
export const BrandStoreLink = z.strictObject({
  slug: z.string().regex(/^[a-z0-9-]{1,60}$/),
  name: z.string().min(1).max(100),
});
export type BrandStoreLink = z.infer<typeof BrandStoreLink>;

/** A search's brand: its store, and whether the search was the brand alone (open the store). */
export const BrandStoreHit = BrandStoreLink.extend({ exact: z.boolean() });
export type BrandStoreHit = z.infer<typeof BrandStoreHit>;

/** A store with every way of saying it, as words ("dell", "dell commercial"). */
export interface StoreEntry extends BrandStoreLink {
  aliases: readonly string[];
}

/** Lower case, letters and digits only, single spaces ("Dell-Commercial " -> "dell commercial"). */
export const searchWordsOf = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** "HP Store". */
export const storeLabel = (name: string): string => `${name} Store`;

/** The stores of the catalogue's brands (each with items), one a brand, in the given order. */
export function storesOf(brands: readonly { slug: string; name: string }[]): StoreEntry[] {
  const out = new Map<string, { slug: string; name: string; aliases: Set<string> }>();
  for (const b of brands) {
    const kit = brandKit(b.slug);
    const key = kit?.key ?? b.slug;
    const have = new Set(brands.map((x) => x.slug));
    const slug = kit?.slugs.find((s) => have.has(s)) ?? b.slug;
    const e = out.get(key) ?? { slug, name: kit?.name ?? b.name, aliases: new Set<string>() };
    for (const a of [b.name, b.slug, kit?.name ?? '', ...(kit?.slugs ?? [])]) {
      const w = searchWordsOf(a);
      if (w !== '') e.aliases.add(w);
    }
    out.set(key, e);
  }
  return [...out.values()].map((e) => ({ slug: e.slug, name: e.name, aliases: [...e.aliases] }));
}

/**
 * The brand a search names, as whole words anywhere in it (the longest way of saying it wins):
 * `exact` when the search is the brand alone. Null: no brand named.
 */
export function matchStore(q: string, stores: readonly StoreEntry[]): BrandStoreHit | null {
  const w = searchWordsOf(q);
  if (w === '') return null;
  const padded = ` ${w} `;
  let best: { s: StoreEntry; alias: string } | null = null;
  for (const s of stores)
    for (const a of s.aliases)
      if (padded.includes(` ${a} `) && (best === null || a.length > best.alias.length))
        best = { s, alias: a };
  if (best === null) return null;
  return {
    slug: best.s.slug,
    name: best.s.name,
    exact: best.s.aliases.includes(w),
  };
}

/** At most one letter added, dropped or changed ("asis" = "asus", "tosiba" = "toshiba"). */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Stores to suggest while typing: a way of saying it starts with the words typed (case does not
 * matter: "hp", "asu", "bos"), or the words go on past it ("hp lap"). Ruling 438: one slip in a
 * brand of 4+ letters is forgiven ("asis", "bosh", "tosiba"), checked against the whole name only.
 */
export function storeSuggestions(
  typed: string,
  stores: readonly StoreEntry[],
  max = 2,
): BrandStoreLink[] {
  const w = searchWordsOf(typed);
  if (w === '') return [];
  const hit = (a: string) => a.startsWith(w) || (w.startsWith(`${a} `) && w.length > a.length);
  const slip = (a: string) => w.length >= 4 && a.length >= 4 && oneEditApart(w, a);
  const prefixed = stores.filter((s) => s.aliases.some(hit));
  const found = prefixed.length > 0 ? prefixed : stores.filter((s) => s.aliases.some(slip));
  return found.slice(0, max).map((s) => ({ slug: s.slug, name: s.name }));
}
