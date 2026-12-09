import { createContext, useContext, useSyncExternalStore } from 'react';
import type { CatalogueHome, HomeHero, Me, Role, SearchHistory } from '@mygronext/shared';

/**
 * Owner 08-12-2026: brand logins. A brand's person sees only Products and Brands (their own
 * brands), as a store sees them, and nothing that belongs to a store. The server refuses every
 * other route (403); the app does not even ask: `brandPathAllowed` mirrors the server's
 * allow-list and useAccountQuery leaves every other read unasked while a brand login is open.
 */
export type BrandView = NonNullable<Me['brandView']>;

let current: BrandView | null = null;

/** Set from the signed-in /me (null for a store login or signed out). */
export function setBrandView(v: BrandView | null): void {
  if (v === null) {
    panel = null;
    shopHome = LOADING;
    hero = HERO_LOADING;
  }
  current = v;
}

export const isBrandView = (): boolean => current !== null;

/**
 * Owner 09-12-2026: the search screen's panel for a brand login (its brands as stores, its
 * categories), made by the brand Home from reads the login may make. The store's own panel read
 * (`/catalogue/searches`: history and every store's trending words) is never asked.
 */
let panel: SearchHistory | null = null;
export function setBrandSearchPanel(p: SearchHistory | null): void {
  panel = current === null ? null : p;
}
export const brandSearchPanelNow = (): SearchHistory | null => (current === null ? null : panel);

/**
 * Owner 09-12-2026 (the store's tab bar in the brand app): what the store's Shop menu reads as
 * "/catalogue/home" (a store read, never asked by a brand login), made by the brand Home from
 * the login's own brand-scoped reads: its categories and types, new launches and live offers.
 * Never "bought before": that is a store's.
 */
export interface BrandShopHome {
  state: 'loading' | 'ok' | 'error';
  data?: CatalogueHome['data'];
  asOf?: string;
  code?: string;
  retry(): void;
}
const LOADING: BrandShopHome = { state: 'loading', retry: () => undefined };
let shopHome: BrandShopHome = LOADING;
const shopSubs = new Set<() => void>();
export function setBrandShopHome(next: BrandShopHome): void {
  if (current === null) return;
  shopHome = next;
  shopSubs.forEach((f) => f());
}
/** The Shop menu's read for a brand login (re-renders the menu when the brand Home's reads land). */
export function useBrandShopHome(): BrandShopHome {
  return useSyncExternalStore(
    (f) => {
      shopSubs.add(f);
      return () => shopSubs.delete(f);
    },
    () => shopHome,
    () => shopHome,
  );
}

/**
 * Owner 09-12-2026 (the brand Home is the store Home): what the store Home's banner slider
 * reads as "/catalogue/home/hero" (a store read: managed banners and a store's own offer pick),
 * made for a brand login from its brands' own reads: each brand's offer, new launches and store.
 */
export interface BrandHero {
  state: 'loading' | 'ok';
  data?: HomeHero['data'];
  asOf?: string;
  retry(): void;
}
const HERO_LOADING: BrandHero = { state: 'loading', retry: () => undefined };
let hero: BrandHero = HERO_LOADING;
export function setBrandHero(next: BrandHero): void {
  if (current === null) return;
  hero = next;
  shopSubs.forEach((f) => f());
}
export function useBrandHero(): BrandHero {
  return useSyncExternalStore(
    (f) => {
      shopSubs.add(f);
      return () => shopSubs.delete(f);
    },
    () => hero,
    () => hero,
  );
}

/** The reads (paths after /v1) a brand login may make: the server's @BrandView routes. */
const ALLOWED: readonly RegExp[] = [
  /^\/me$/,
  /^\/catalogue\/products(\?.*)?$/,
  /^\/catalogue\/products\/[^/?]+(\?.*)?$/,
  /^\/catalogue\/products\/[^/?]+\/similar(\?.*)?$/,
  /^\/catalogue\/brands\/[^/?]+(\?.*)?$/,
  /^\/catalogue\/photos\/[^/?]+(\?.*)?$/,
  /^\/catalogue\/brand-art\/[^/?]+(\?.*)?$/,
  /^\/catalogue\/offers(\?.*)?$/,
  /^\/catalogue\/offers\/[^/?]+(\?.*)?$/,
];

export const brandPathAllowed = (path: string): boolean => ALLOWED.some((r) => r.test(path));

/** A read path as this login may ask it: null (not asked) for a store read in a brand login. */
export const gatePath = (path: string | null): string | null =>
  path !== null && current !== null && !brandPathAllowed(path) ? null : path;

/**
 * The role the shared screens are drawn for: a brand login shows prices as a price role does
 * (the catalogue price, the same for every store) unless the server says no prices.
 */
export const brandDisplayRole = (v: BrandView): Role => (v.prices ? 'purchaser' : 'viewer');

/** True inside a brand login's screens: hides Wish List, share card, schemes, recent views. */
export const BrandViewContext = createContext(false);
export const useBrandView = (): boolean => useContext(BrandViewContext);
