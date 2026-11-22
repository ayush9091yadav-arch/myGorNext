import {
  CATEGORY_NAMES,
  CatalogueHome,
  CatalogueSlug,
  CategoryCode,
  ProductSort,
  OfferCategory,
  OfferResponse,
  OffersResponse,
  listQueryString,
  offersQueryString,
  offerPath,
  offersPath,
  productsPath,
  sortAllowed,
  type ListQuery,
  type OffersFilter,
  type Role,
} from '@mygronext/shared';
import { z } from 'zod';
import { API_BASE } from '../api/client';
import { useAccountQuery } from '../account/useAccountQuery';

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
  const out: ListQuery = {};
  const q = p.get('q')?.trim().replace(/\s+/g, ' ');
  if (q) out.q = q.slice(0, 120);
  const cat = CategoryCode.safeParse(p.get('category'));
  if (cat.success) out.category = cat.data;
  const group = CatalogueSlug.safeParse(p.get('group'));
  if (group.success) out.group = group.data;
  const brand = CatalogueSlug.safeParse(p.get('brand'));
  if (brand.success) out.brand = brand.data;
  const offer = z.uuid().safeParse(p.get('offer'));
  if (offer.success) out.offer = offer.data;
  const has = p.get('has');
  if (has === 'bundle' || has === 'offer') out.has = has;
  const sort = ProductSort.safeParse(p.get('sort'));
  if (sort.success && sortAllowed(role, sort.data)) out.sort = sort.data;
  return out;
}

/** The hash for a list: `#products?category=IT&group=laptops`. */
export function listHash(q: ListQuery): string {
  const s = listQueryString(q);
  return s ? `#products?${s}` : '#products';
}

export const productHash = (id: string) => `#product/${id}`;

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
export const photoSrc = (id: string, size: 'thumb' | 'full') =>
  `${API_BASE}/catalogue/photos/${encodeURIComponent(id)}?size=${size}`;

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
  offers: 'Brand offers',
  cart: 'Cart',
  orders: 'Orders',
  notifications: 'Notifications',
  outstanding: 'Outstanding',
  ledger: 'Ledger',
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
            ? 'Products with brand offers'
            : q.group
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
  if (/^offer\/[0-9a-f-]{36}$/i.test(h)) return { href, label: 'Brand offer' };
  if (/^offers\?/.test(h)) return { href, label: 'Brand offers' };
  if (/^(order|ordered)\/[0-9a-f-]{36}$/i.test(h)) return { href, label: 'Order' };
  return null;
}
