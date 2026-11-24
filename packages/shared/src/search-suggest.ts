import type { ProductCard, ProductsResponse } from './catalogue.js';
import { productsPath, type ListQuery } from './catalogue-view.js';
import { groupLabel } from './group-label.js';
import { modelText } from './product-page.js';

/**
 * Review P1 point 18: while a search is typed ("hp lap"), the box suggests products as well as
 * the brand's store: up to five (photo, model, price for price roles) and one category line
 * ("Laptop in HP"). The read is the plain product search with `suggest=1`, so the words being
 * typed are never recorded as a search. Enter still opens the full results.
 */
export const SUGGEST_PRODUCTS = 5;
/** Fewer letters than this suggest no products (one letter matches most of the catalogue). */
export const SUGGEST_MIN = 2;
/** How long typing rests before the products are read. */
export const SUGGEST_WAIT_MS = 250;

const words = (typed: string) => typed.trim().replace(/\s+/g, ' ').slice(0, 120);

/** The read for what is typed, or null when too short. */
export function suggestPath(typed: string): string | null {
  const q = words(typed);
  return q.length < SUGGEST_MIN ? null : `${productsPath({ q })}&suggest=1`;
}

/** The suggested products: the search's first five. */
export const suggestProducts = (d: ProductsResponse['data']): ProductCard[] =>
  d.items.slice(0, SUGGEST_PRODUCTS);

/** The bold line of a suggested product: its model, else its name. */
export const suggestModel = (p: Pick<ProductCard, 'model' | 'name'>): string =>
  modelText(p.model) ?? p.name;

/**
 * The one category line: the item group most results are in, in the brand the words name
 * ("Laptop in HP", opening that group of that brand), or the words in that group ("“lap” in
 * Laptop"). Null when nothing was found.
 */
export function suggestCategory(
  d: ProductsResponse['data'],
  typed: string,
): { label: string; query: ListQuery } | null {
  const group = [...d.facets.groups].sort((a, b) => b.count - a.count)[0];
  if (!group || d.total === 0) return null;
  const name = groupLabel(group.name);
  const brand = d.store ?? null;
  if (brand)
    return { label: `${name} in ${brand.name}`, query: { group: group.slug, brand: brand.slug } };
  const q = words(typed);
  return { label: `“${q}” in ${name}`, query: { q, group: group.slug } };
}
