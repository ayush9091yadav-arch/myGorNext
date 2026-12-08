import { createContext, useContext } from 'react';
import type { Me, Role } from '@mygronext/shared';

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
  current = v;
}

export const isBrandView = (): boolean => current !== null;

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
