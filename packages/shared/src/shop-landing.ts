import type { CategoryCode, ProductCard } from './catalogue.js';
import { PRICE_BANDS, priceRangeLabel, type ListQuery } from './catalogue-view.js';
import { can, type Role } from './roles.js';

/**
 * A Shop category page as a landing page (Ruling 373, owner 23-11-2026: "the IT / CE / HA page
 * is looking very empty"), worked out without a UI so the web and the app build the same page.
 * Every module comes from the catalogue's own reads (`GET /catalogue/products` with filters):
 * nothing invented, no banner, no stock (decision 104), prices only where the API sent them.
 */

/** A group or brand needs this many products for its own rail. */
export const RAIL_MIN_PRODUCTS = 3;
/** At most this many item-group rails, biggest first. */
export const RAIL_MAX_GROUPS = 6;
/** Brand rails fill in until the page has this many group and brand rails. */
export const RAIL_FILL = 4;
/** Cards shown in one rail (a list read sends up to 25). */
export const RAIL_ITEMS = 12;

export interface LandingCount {
  slug: string;
  name: string;
  count: number;
}

/**
 * One product rail: its title, the list it reads (`read`, the same query that "See all" opens)
 * or, for `first`, the category's first page (newest first) filtered to new launches.
 */
export interface LandingRail {
  id: string;
  title: string;
  /** What "See all" opens. */
  query: ListQuery;
  source: 'read' | 'first';
}

/**
 * The rails of a category page, in page order: New arrivals, the biggest item group, the
 * products with customer (brand) offers, the other big groups, brand rails while there are
 * fewer than RAIL_FILL group rails, then bundles (only when the catalogue has any).
 * A brand that is the whole category gets no rail (it would repeat "See all").
 */
export function landingRails(args: {
  category: CategoryCode;
  categoryName: string;
  groups: readonly LandingCount[];
  brands: readonly LandingCount[];
  total: number;
  bundles: boolean;
}): LandingRail[] {
  const { category, categoryName, total } = args;
  const big = <T extends LandingCount>(xs: readonly T[]) =>
    [...xs]
      .filter((x) => x.count >= RAIL_MIN_PRODUCTS)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const groups: LandingRail[] = big(args.groups)
    .slice(0, RAIL_MAX_GROUPS)
    .map((g) => ({
      id: `group-${g.slug}`,
      title: g.name,
      query: { category, group: g.slug },
      source: 'read',
    }));
  const brands: LandingRail[] = big(args.brands)
    .filter((b) => b.count < total)
    .slice(0, Math.max(0, RAIL_FILL - groups.length))
    .map((b) => ({
      id: `brand-${b.slug}`,
      title: `${b.name} in ${categoryName}`,
      query: { category, brand: b.slug },
      source: 'read',
    }));
  const fresh: LandingRail = {
    id: 'new',
    title: 'New arrivals',
    query: { category, new: '1' },
    source: 'first',
  };
  const offers: LandingRail = {
    id: 'offers',
    title: 'With customer offers',
    query: { category, has: 'offer' },
    source: 'read',
  };
  const bundles: LandingRail[] = args.bundles
    ? [
        {
          id: 'bundles',
          title: 'Sold as a bundle',
          query: { category, has: 'bundle' },
          source: 'read',
        },
      ]
    : [];
  return [fresh, ...groups.slice(0, 1), offers, ...groups.slice(1), ...brands, ...bundles];
}

/** New arrivals from the first page (newest first, so every new launch comes first). */
export const newArrivals = (items: readonly ProductCard[]): ProductCard[] =>
  items.filter((p) => p.isNew).slice(0, RAIL_ITEMS);

export interface LandingPriceBand {
  label: string;
  query: ListQuery;
}

/**
 * "Shop by price" for price roles only: the ready-made ranges (PRICE_BANDS) that hold at least
 * one of the products the page has read, so a band never opens an empty list. The range is
 * GST-inclusive whole rupees and both ends count, as the API filters. Nothing for other roles,
 * and nothing while prices are withheld (the cards then carry no figure).
 */
export function landingPriceBands(
  category: CategoryCode,
  seen: readonly ProductCard[],
  role: Role,
): LandingPriceBand[] {
  if (!can(role, 'catalogue.price')) return [];
  const prices = seen
    .map((p) => (p.price?.amountInclGst ? Number(p.price.amountInclGst) : 0))
    .filter((n) => n > 0);
  return PRICE_BANDS.filter((b) =>
    prices.some((n) => (b.min === undefined || n >= b.min) && (b.max === undefined || n <= b.max)),
  ).map((b) => ({
    label: priceRangeLabel(b.min, b.max),
    query: {
      category,
      ...(b.min !== undefined ? { minPrice: String(b.min) } : {}),
      ...(b.max !== undefined ? { maxPrice: String(b.max) } : {}),
    },
  }));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The band's count line: "38 products · 7 brands · 12 with customer offers". The offers part
 * shows once its read is in and is left out at 0.
 */
export function landingCounts(total: number, brands: number, offers?: number): string {
  return [
    plural(total, 'product', 'products'),
    ...(brands > 0 ? [plural(brands, 'brand', 'brands')] : []),
    ...(offers ? [`${offers} with customer offers`] : []),
  ].join(' · ');
}

/** Distinct cards by id, first seen kept (the page's reads overlap). */
export function uniqueCards(lists: readonly (readonly ProductCard[])[]): ProductCard[] {
  const seen = new Set<string>();
  const out: ProductCard[] = [];
  for (const l of lists)
    for (const p of l)
      if (!seen.has(p.id)) {
        seen.add(p.id);
        out.push(p);
      }
  return out;
}

/** A list this short (one page, no "Show more") leaves room for more rails under it. */
export const SHORT_LIST = 10;

/**
 * Under a short list of one category (Ruling 373; owner 23-11-2026: five Aio results left the
 * page empty below the cards): "More in <category>" (the category's other products) and
 * "Customer offers in <category>", each only when it has products the list does not show
 * (the screens leave out the cards already listed). Nothing for a search, an offer's products,
 * a list without a category, the whole category itself, or a list with more pages.
 */
export function moreRails(
  query: ListQuery,
  total: number,
  hasMore: boolean,
  categoryName: string,
): LandingRail[] {
  const category = query.category;
  if (!category || query.q || query.offer || hasMore || total > SHORT_LIST) return [];
  const refined = Object.entries(query).some(
    ([k, v]) => v !== undefined && k !== 'category' && k !== 'sort',
  );
  if (!refined) return [];
  const rails: LandingRail[] = [
    {
      id: 'more',
      title: `More in ${categoryName}`,
      query: { category },
      source: 'read',
    },
  ];
  if (query.has !== 'offer')
    rails.push({
      id: 'more-offers',
      title: `Customer offers in ${categoryName}`,
      query: { category, has: 'offer' },
      source: 'read',
    });
  return rails;
}

/** About how many cards of a rail show before it scrolls. */
export const RAIL_VISIBLE = 5;

/**
 * The rails' cards in page order, each rail with the products not yet shown higher up first
 * (owner 23-11-2026: the Laptop, New arrivals and offers rails opened on the same five laptops).
 * Every card stays a member of its rail; only the order inside a rail changes. A rail whose
 * products are all shown higher up is left out (empty).
 */
export function freshFirst(
  rails: readonly { id: string; items: readonly ProductCard[] }[],
  visible = RAIL_VISIBLE,
): Record<string, ProductCard[]> {
  const shown = new Set<string>();
  const out: Record<string, ProductCard[]> = {};
  for (const r of rails) {
    const items = r.items.slice(0, RAIL_ITEMS);
    const fresh = items.filter((p) => !shown.has(p.id));
    const again = items.filter((p) => shown.has(p.id));
    // A rail with nothing new to show adds nothing: it is left out.
    out[r.id] = fresh.length === 0 ? [] : [...fresh, ...again];
    for (const p of out[r.id]!.slice(0, visible)) shown.add(p.id);
  }
  return out;
}
