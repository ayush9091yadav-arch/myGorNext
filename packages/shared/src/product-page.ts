import type { Product, ProductCard } from './catalogue.js';
import { can, type Role } from './roles.js';
import { RAIL_ITEMS, freshFirst, type LandingRail } from './shop-landing.js';

/**
 * The product page's own parts (Ruling 386, owner 23-11-2026: "this is empty"), worked out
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

/** A product rail needs this many cards (the product itself never counts). */
export const PRODUCT_RAIL_MIN = 2;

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
 * <brand>" (only once the brand's slug is known) and "Customer offers in <group>". Each "See all"
 * opens the list it reads.
 */
export function productRails(p: Product, brandSlug: string | null): LandingRail[] {
  const group = p.group.slug;
  return [
    { id: 'similar', title: 'Similar products', query: { group }, source: 'read' },
    ...(brandSlug
      ? [
          {
            id: 'brand',
            title: `More from ${p.brand}`,
            query: { brand: brandSlug },
            source: 'read' as const,
          },
        ]
      : []),
    {
      id: 'group-offers',
      title: `Customer offers in ${p.group.name}`,
      query: { group, has: 'offer' },
      source: 'read',
    },
  ];
}

const amount = (c: ProductCard): number | null => {
  const a = c.price?.amountInclGst;
  return a ? Number(a) : null;
};

/**
 * "Similar products": the same brand first, then, for a price role and a product with a price,
 * the nearest GST-inclusive price first (a card without a price after those with one). Ties keep
 * the read's order. The product itself is left out.
 */
export function similarOrder(
  items: readonly ProductCard[],
  p: Pick<Product, 'id' | 'brand' | 'price'>,
  role: Role,
): ProductCard[] {
  const own = p.price?.amountInclGst ? Number(p.price.amountInclGst) : null;
  const byPrice = can(role, 'catalogue.price') && own !== null;
  const brand = p.brand.trim().toLowerCase();
  const gap = (c: ProductCard) => {
    const a = amount(c);
    return a === null ? Number.POSITIVE_INFINITY : Math.abs(a - own!);
  };
  return items
    .filter((c) => c.id !== p.id)
    .map((c, i) => ({ c, i }))
    .sort((x, y) => {
      const bx = x.c.brand.trim().toLowerCase() === brand ? 0 : 1;
      const by = y.c.brand.trim().toLowerCase() === brand ? 0 : 1;
      if (bx !== by) return bx - by;
      if (byPrice) {
        const d = gap(x.c) - gap(y.c);
        if (d !== 0 && !Number.isNaN(d)) return d;
      }
      return x.i - y.i;
    })
    .map((x) => x.c);
}

/**
 * Each rail's cards: the product itself never, "Similar products" in `similarOrder`, every rail
 * opening on cards not shown higher up (`freshFirst`), and a rail with fewer than
 * PRODUCT_RAIL_MIN cards left out (empty).
 */
export function productRailItems(
  p: Pick<Product, 'id' | 'brand' | 'price'>,
  role: Role,
  rails: readonly { id: string; items: readonly ProductCard[] }[],
): Record<string, ProductCard[]> {
  const ordered = rails.map((r) => ({
    id: r.id,
    items: (r.id === 'similar'
      ? similarOrder(r.items, p, role)
      : r.items.filter((c) => c.id !== p.id)
    ).slice(0, RAIL_ITEMS),
  }));
  const out = freshFirst(ordered);
  for (const id of Object.keys(out)) if (out[id]!.length < PRODUCT_RAIL_MIN) out[id] = [];
  return out;
}
