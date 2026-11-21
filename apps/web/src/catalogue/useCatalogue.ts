import {
  CatalogueHome,
  CatalogueSlug,
  CategoryCode,
  ProductSort,
  can,
  type ProductsQuery,
  type Role,
} from '@mygronext/shared';
import { API_BASE } from '../api/client';
import { useAccountQuery } from '../account/useAccountQuery';

/**
 * Catalogue reads go through the account query store: in memory only, dropped on a firm switch
 * and on log out (Bought before and the price budget are per firm), never browser storage.
 */
export { useAccountQuery as useCatalogueQuery } from '../account/useAccountQuery';

/** The one home read (categories, new launches, bought before); Shop and Home share it. */
export const useCatalogueHome = () => useAccountQuery('/catalogue/home', CatalogueHome);

/** Display names when only a code is at hand (the API sends the same names on Home). */
export const CATEGORY_NAME: Readonly<Record<CategoryCode, string>> = {
  IT: 'IT',
  CE: 'Consumer electronics',
  SDA: 'Home appliances',
  OTHER: 'Other',
};

/** A list filter as the page holds it: the API's query without the cursor. */
export type ListQuery = Omit<ProductsQuery, 'cursor'>;

/** Fixed key order, so one filter is always one path (and one in-memory copy). */
const KEYS = ['q', 'category', 'group', 'brand', 'sort'] as const;

const PRICE_SORTS: ReadonlySet<ProductSort> = new Set(['price_asc', 'price_desc']);

/** Sorts this role may ask for (decision 108): price sorts for price roles only. */
export const sortAllowed = (role: Role, s: ProductSort) =>
  !PRICE_SORTS.has(s) || can(role, 'catalogue.price');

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
  const sort = ProductSort.safeParse(p.get('sort'));
  if (sort.success && sortAllowed(role, sort.data)) out.sort = sort.data;
  return out;
}

/** `q=i5%2016gb&category=IT` in the fixed key order (spaces as %20). */
export function listQueryString(q: ListQuery): string {
  return KEYS.flatMap((k) => {
    const v = q[k];
    return v ? [`${k}=${encodeURIComponent(v)}`] : [];
  }).join('&');
}

/** The hash for a list: `#products?category=IT&group=laptops`. */
export function listHash(q: ListQuery): string {
  const s = listQueryString(q);
  return s ? `#products?${s}` : '#products';
}

export const productHash = (id: string) => `#product/${id}`;

/** The API path for one page of a list. */
export function productsPath(q: ListQuery, cursor?: string): string {
  const s = [listQueryString(q), cursor ? `cursor=${encodeURIComponent(cursor)}` : '']
    .filter(Boolean)
    .join('&');
  return s ? `/catalogue/products?${s}` : '/catalogue/products';
}

/** A photo behind the session (decision 110), same-origin through the /v1 proxy. */
export const photoSrc = (id: string, size: 'thumb' | 'full') =>
  `${API_BASE}/catalogue/photos/${encodeURIComponent(id)}?size=${size}`;

/** What the band search treats as a document number too (amends decision 90.10). */
export const DOC_NUMBER_RE = /^\d{5,12}$/;
