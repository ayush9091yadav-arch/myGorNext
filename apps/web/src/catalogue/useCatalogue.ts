import {
  BrandStoreResponse,
  brandHash,
  brandStorePath,
  CATEGORY_NAMES,
  CatalogueHome,
  CatalogueSlug,
  CategoryCode,
  OfferCategory,
  OfferResponse,
  OffersResponse,
  listQueryString,
  listValues,
  offersQueryString,
  PREFETCH_MAX,
  ProductResponse,
  parseListParams,
  offerPath,
  productPath,
  offersPath,
  productsPath,
  sortAllowed,
  type ListQuery,
  type OffersFilter,
  type Role,
} from '@mygronext/shared';
import { API_BASE } from '../api/client';
import { useCallback } from 'react';
import { onAccountCacheClear, prefetchAccount, useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';

/**
 * Catalogue reads go through the account query store: in memory only, dropped on a firm switch
 * and on log out (Bought before is per firm), never browser storage.
 */
export { useAccountQuery as useCatalogueQuery } from '../account/useAccountQuery';

/** The one home read (categories, new launches, bought before); Shop and Home share it. */
export const useCatalogueHome = () => useAccountQuery('/catalogue/home', CatalogueHome);

/** Display names when only a code is at hand (the API sends the same names on Home). */
export const CATEGORY_NAME: Readonly<Record<CategoryCode, string>> = CATEGORY_NAMES;

/** Paths and the sort allow-list are shared with the app (`@mygronext/shared` catalogue-view). */
export { listQueryString, offerPath, offersPath, productsPath, sortAllowed };
export type { ListQuery, OffersFilter };

/**
 * `#products?…` back to a filter. Anything the API would refuse (an unknown key, a bad slug, a
 * price sort for a role without prices, an over-long search) is dropped here, so a typed or old
 * link still opens a list instead of an error.
 */
export function parseListQuery(qs: string, role: Role): ListQuery {
  const p = new URLSearchParams(qs);
  return parseListParams((k) => p.get(k), role);
}

/** The hash for a list: `#products?category=IT&group=laptops`. */
export function listHash(q: ListQuery): string {
  const s = listQueryString(q);
  return s ? `#products?${s}` : '#products';
}

export const productHash = (id: string) => `#product/${id}`;

// ---- brand stores (Ruling 418) ----

export { brandHash };

/** A brand's store, narrowed to one of its item groups when given. */
export const useBrandStore = (slug: string, group?: string) =>
  useAccountQuery(
    group === undefined
      ? brandStorePath(slug)
      : `${brandStorePath(slug)}?group=${encodeURIComponent(group)}`,
    BrandStoreResponse,
  );

// ---- brand offers (plan 7) ----

/** `#offers?category=IT&brand=x` back to a filter; anything else is dropped. */
export function parseOffersQuery(qs: string): OffersFilter {
  const p = new URLSearchParams(qs);
  const out: OffersFilter = {};
  const cat = OfferCategory.safeParse(p.get('category'));
  if (cat.success) out.category = cat.data;
  const brand = CatalogueSlug.safeParse(p.get('brand'));
  if (brand.success) out.brand = brand.data;
  return out;
}

export const offersHash = (f: OffersFilter = {}) => {
  const s = offersQueryString(f);
  return s ? `#offers?${s}` : '#offers';
};

export const offerHash = (id: string) => `#offer/${id}`;

export const useOffers = (f: OffersFilter) => useAccountQuery(offersPath(f), OffersResponse);
export const useOffer = (id: string) => useAccountQuery(offerPath(id), OfferResponse);

/** A photo behind the session (decision 110), same-origin through the /v1 proxy. */
/**
 * A photo's address. Ruling 433 (point 78): a thumbnail is the card picture trimmed to the
 * product's own edges (the API sends the thumbnail as it is when it has none), so every product
 * fills its box the same; the full size is never trimmed.
 */
export const photoSrc = (id: string, size: 'thumb' | 'full') =>
  `${API_BASE}/catalogue/photos/${encodeURIComponent(id)}?size=${size}${size === 'thumb' ? '&fit=trim' : ''}`;

/** What the band search treats as a document number too (amends decision 90.10). */
export { DOC_NUMBER_RE } from '@mygronext/shared';

// ---- the product page's back link (Ruling 299) ----

/** Where a product page was opened from, as the link back: the page's own hash and name. */
export interface BackLink {
  href: string;
  label: string;
}

const PAGE_NAMES: Readonly<Record<string, string>> = {
  '': 'Home',
  shop: 'Shop',
  bought: 'Bought before',
  offers: 'Customer offers',
  cart: 'Cart',
  orders: 'Orders',
  notifications: 'Notifications',
  outstanding: 'Total Receivable',
  documents: 'Documents',
  account: 'Account',
};

/**
 * The link back to the page the product was opened from (search results, a list, Home, an offer,
 * the cart, an order …), named as the mobile app names it. `group` is the product's own type:
 * a list of exactly that type keeps its name. Null when the page was opened directly (a typed
 * link, a reload, a notification from outside): the product page then shows its type crumb.
 */
export function backLink(
  fromHash: string | null,
  role: Role,
  group: { slug: string; name: string },
  brand?: string,
): BackLink | null {
  if (fromHash === null) return null;
  const h = fromHash.replace(/^#/, '');
  const href = h === '' ? '#' : `#${h}`;
  const named = PAGE_NAMES[h];
  if (named !== undefined) return { href, label: named };
  const shop = /^shop\/([A-Z]{2,5})$/.exec(h);
  if (shop) {
    const code = CategoryCode.safeParse(shop[1]);
    return { href, label: code.success ? CATEGORY_NAMES[code.data] : 'Shop' };
  }
  const list = /^products(?:\?(.*))?$/.exec(h);
  if (list) {
    const q = parseListQuery(list[1] ?? '', role);
    const label = q.q
      ? `Results for “${q.q}”`
      : q.offer
        ? 'Products in this offer'
        : q.has === 'bundle'
          ? 'Bundles'
          : q.has === 'offer'
            ? 'Products with customer offers'
            : listValues(q.group).length > 0
              ? q.group === group.slug
                ? group.name
                : 'Back to results'
              : q.category
                ? CATEGORY_NAMES[q.category]
                : q.sort === 'newest'
                  ? 'Newest products'
                  : 'All products';
    return { href, label };
  }
  // Ruling 418: from a brand store, back to "HP store".
  if (/^brand\/[a-z0-9-]{1,60}$/.test(h))
    return { href, label: brand ? `${brand} store` : 'Store' };
  if (/^offer\/[0-9a-f-]{36}$/i.test(h)) return { href, label: 'Customer offer' };
  if (/^offers\?/.test(h)) return { href, label: 'Customer offers' };
  if (/^(order|ordered)\/[0-9a-f-]{36}$/i.test(h)) return { href, label: 'Order' };
  return null;
}

// ---- prefetch (Ruling 396) ----

interface NetInfo {
  saveData?: boolean;
  type?: string;
}

/**
 * Fetch ahead only on Wi-Fi, a wired line or an unknown network; never on mobile data or with
 * Data Saver on (Chrome's navigator.connection; other browsers do not say: unknown).
 */
export function mayPrefetch(): boolean {
  const c = (navigator as Navigator & { connection?: NetInfo }).connection;
  if (!c) return true;
  if (c.saveData === true) return false;
  return c.type === undefined || !['cellular', 'bluetooth', 'wimax'].includes(c.type);
}

/** Automatic (first-visible) fetches ahead: at most PREFETCH_MAX per screen-sized window. */
const AUTO_WINDOW_MS = 5_000;
let autoTimes: number[] = [];

/**
 * Review P0 point 62: a pointer sweeping over a grid hovers many cards; at most this many
 * hovered or focused cards are fetched ahead in the same window (each a look-ahead the API
 * counts in its own bucket).
 */
export const HOVER_AHEAD_MAX = 8;
let hoverTimes: number[] = [];

/** True while the automatic budget allows one more (tests reset it with the cache). */
function autoBudget(): boolean {
  const now = Date.now();
  autoTimes = autoTimes.filter((t) => now - t < AUTO_WINDOW_MS);
  if (autoTimes.length >= PREFETCH_MAX) return false;
  autoTimes.push(now);
  return true;
}
function hoverBudget(): boolean {
  const now = Date.now();
  hoverTimes = hoverTimes.filter((t) => now - t < AUTO_WINDOW_MS);
  if (hoverTimes.length >= HOVER_AHEAD_MAX) return false;
  hoverTimes.push(now);
  return true;
}
onAccountCacheClear(() => {
  autoTimes = [];
  hoverTimes = [];
});

/**
 * Fetches a product page ahead into the in-memory cache: a hovered or focused card always (on a
 * fitting network), the first cards of a list or rail (`auto`) at most PREFETCH_MAX at a time.
 */
export function usePrefetchProduct(): (id: string, auto?: boolean) => void {
  const firmId = useMe().firm.id;
  return useCallback(
    (id: string, auto = false) => {
      if (!mayPrefetch() || !(auto ? autoBudget() : hoverBudget())) return;
      prefetchAccount(productPath(id), ProductResponse, firmId);
    },
    [firmId],
  );
}
