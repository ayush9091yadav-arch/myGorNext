import { CATEGORY_NAMES, type Product, type ProductCard } from './catalogue.js';
import { similarOrder, underItems, underRails, type LandingRail } from './shop-landing.js';

/**
 * The product page's own parts (Ruling 387, owner 23-11-2026: "this is empty"), worked out
 * without a UI so the web and the app build the same page from the catalogue's own reads.
 */

/**
 * Values Sales Connect sends for "nothing here" (SAP's "#" for an empty UDF, a dash, NA, a 0):
 * shown nowhere, as if the field were empty. The API maps them to null and the screens check
 * again, so an older response never shows them either.
 */
const PLACEHOLDERS = new Set(['', '#', '-', '--', 'na', 'n/a', 'nil', '0']);

/** A listed field's value, or null when it is empty or a placeholder ("#", "-", "NA", "0"). */
export function specValue(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = v.trim();
  return PLACEHOLDERS.has(s.toLowerCase()) ? null : s;
}

/**
 * "About this item": the item name's own bracketed list, as Sales Connect wrote it, one point per
 * "/" part ("Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/…)"). Verbatim: no label,
 * unit or meaning added (decision 105 stands for the Specifications table). A name without such
 * a list (two parts or more) gives nothing.
 */
export function aboutItem(name: string): string[] {
  for (const m of name.matchAll(/\(([^()]*)\)/g)) {
    const parts = m[1]!
      .split('/')
      .map((x) => x.trim())
      .filter((x) => specValue(x) !== null);
    const unique = [...new Set(parts)];
    if (unique.length >= 2) return unique;
  }
  return [];
}

/** The rows of the Specifications table: listed fields only, placeholders left out. */
export function productSpecs(p: Product, categoryName: string): [string, string][] {
  const rows: [string, string | null][] = [
    ['Brand', specValue(p.brand)],
    ['Category', categoryName],
    ['Product type', specValue(p.group.name)],
    ['Model', specValue(p.model)],
    ['Part number', specValue(p.partNo)],
    ['Warranty', specValue(p.warranty)],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null && r[1] !== '');
}

/**
 * The brand's slug from a list read's brand facet (the group read's facet ignores the brand
 * filter, so the product's own brand is in it); null when it is not there.
 */
export function brandSlugOf(
  brands: readonly { slug: string; name: string }[],
  brand: string,
): string | null {
  const b = brand.trim().toLowerCase();
  return brands.find((x) => x.name.trim().toLowerCase() === b)?.slug ?? null;
}

/**
 * The rails under a product, in page order: "Similar products" (its item group), "More from
 * <brand>" (once the brand's slug is known) and "Customer offers in <group>": the same rails a
 * few search results get (`underRails`, Ruling 386), anchored on the product itself.
 */
export function productRails(p: Product, brandSlug: string | null): LandingRail[] {
  return underRails({}, 1, false, CATEGORY_NAMES[p.category], {
    group: { slug: p.group.slug, name: p.group.name },
    ...(brandSlug ? { brand: { slug: brandSlug, name: p.brand } } : {}),
  });
}

/**
 * Each rail's cards: never the product itself, "Similar products" with the product's brand
 * first and then the nearest price (`similarOrder`; only price roles' cards carry one), every
 * rail opening on cards not shown higher up, and a rail with fewer than RAIL_MIN_SHOWN (2) cards
 * left out (empty), as under a few search results (`underItems`).
 */
export function productRailItems(
  p: ProductCard,
  rails: readonly { id: string; items: readonly ProductCard[] }[],
): Record<string, ProductCard[]> {
  return underItems(
    [p],
    rails.map((r) => (r.id === 'similar' ? { id: r.id, items: similarOrder(r.items, p) } : r)),
  );
}
