import { z } from 'zod';
import { withAsOf } from './asof.js';
import { BrandStoreLink } from './brand-search.js';
import { ProductCard } from './catalogue.js';
import { SUGGEST_PHRASES_MAX, SuggestGroup, SuggestPhrase } from './search-suggest.js';
import { USAGE_QUERY_MAX, normaliseSearchQuery } from './usage.js';

/*
 * Home polish (Ruling 406, owner 23-11-2026): "Your recently viewed items" and "Keep shopping
 * for" on Home, app-wide search history with "Trending", and the Buy again summary. Every shape
 * here is per person (the session's) within the session firm; nothing names another firm.
 */

/** `GET /v1/catalogue/home/recent`: kept offline on the phone with the Home read. */
export const RECENT_PATH = '/catalogue/home/recent';
/** `GET|DELETE /v1/catalogue/searches`, `POST /v1/catalogue/searches/remove`. */
export const SEARCHES_PATH = '/catalogue/searches';

/** The person's last product views shown, newest first. */
export const RECENT_VIEWS_MAX = 20;
/** A view older than this is not shown. */
export const RECENT_VIEWS_DAYS = 90;
/** Views kept per person, firm and kind (products, item groups); older ones are deleted. */
export const RECENT_VIEWS_KEEP = 50;
/** "Keep shopping for": groups browsed in the last 30 days and not ordered since. */
export const KEEP_SHOPPING_DAYS = 30;
export const KEEP_SHOPPING_MAX = 6;
export const KEEP_SHOPPING_THUMBS = 4;

/** Searches kept and shown per person (newest first). */
export const SEARCH_HISTORY_MAX = 10;
/** Trending: the top searches of all firms over the last 7 days that found something. */
export const TRENDING_MAX = 8;
export const TRENDING_DAYS = 7;
/**
 * A search counts for Trending only when at least this many firms made it (no firm is singled
 * out). Security review 30-11: 5 (was 2); migration 070 holds the same floor in the database.
 */
export const TRENDING_MIN_FIRMS = 5;

const Photo = z.strictObject({ id: z.uuid() }).nullable();

/** A thumbnail only: no price, no brand, no model (Keep shopping shows photos). */
export const KeepShoppingThumb = z.strictObject({ id: z.uuid(), name: z.string(), photo: Photo });
export type KeepShoppingThumb = z.infer<typeof KeepShoppingThumb>;

export const KeepShoppingGroup = z.strictObject({
  group: z.strictObject({ slug: z.string(), name: z.string() }),
  products: z.array(KeepShoppingThumb).min(1).max(KEEP_SHOPPING_THUMBS),
});
export type KeepShoppingGroup = z.infer<typeof KeepShoppingGroup>;

/** Cards carry a price only for the price roles, as every catalogue card (decision 102). */
export const HomeRecent = z.strictObject({
  recentlyViewed: z.array(ProductCard).max(RECENT_VIEWS_MAX),
  keepShopping: z.array(KeepShoppingGroup).max(KEEP_SHOPPING_MAX),
});
export type HomeRecent = z.infer<typeof HomeRecent>;
export const HomeRecentResponse = withAsOf(HomeRecent);
export type HomeRecentResponse = z.infer<typeof HomeRecentResponse>;

const Words = z.string().min(1).max(USAGE_QUERY_MAX);

/** The person's own searches and the words trending everywhere (words only, no counts). */
export const SearchHistory = z.strictObject({
  recent: z.array(Words).max(SEARCH_HISTORY_MAX),
  trending: z.array(Words).max(TRENDING_MAX),
  /**
   * Ruling 424: the catalogue's brands with items (as SAP has them), for "HP Store" suggestions
   * while typing and to open a brand's store when the search is the brand alone. An older API
   * sends none.
   */
  brands: z.array(BrandStoreLink).max(500).default([]),
  /**
   * Ruling 435: the catalogue's search words for the completions while typing ("hp laptop i5"),
   * and its item groups (the empty panel's categories, the "in Laptop" lines). Words only: no
   * price, photo or product. An older API sends none.
   */
  phrases: z.array(SuggestPhrase).max(SUGGEST_PHRASES_MAX).default([]),
  groups: z.array(SuggestGroup).max(500).default([]),
});
export type SearchHistory = z.infer<typeof SearchHistory>;
export const SearchHistoryResponse = withAsOf(SearchHistory);
export type SearchHistoryResponse = z.infer<typeof SearchHistoryResponse>;

/** `POST /v1/catalogue/searches/remove`: one search out of the person's history. */
export const SearchHistoryRemove = z.strictObject({ q: Words });
export type SearchHistoryRemove = z.infer<typeof SearchHistoryRemove>;

/** The history with `q` searched now: first, once, at most SEARCH_HISTORY_MAX. */
export function rememberSearch(list: readonly string[], q: string): string[] {
  const w = normaliseSearchQuery(q);
  if (w === '') return [...list];
  return [w, ...list.filter((x) => x !== w)].slice(0, SEARCH_HISTORY_MAX);
}

/** The history without `q`. */
export function forgetSearch(list: readonly string[], q: string): string[] {
  return list.filter((x) => x !== q);
}

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/**
 * What Buy again did: "4 items added · 1 no longer listed". A product that left the catalogue
 * is "no longer listed" (Ruling 340's words): never "available" or a stock word (Ruling 280).
 */
export function buyAgainSummary(added: number, skipped: number): string {
  const head = added > 0 ? `${items(added)} added` : 'Nothing added';
  return skipped > 0 ? `${head} · ${skipped} no longer listed` : head;
}
