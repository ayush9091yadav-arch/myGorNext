import type { CategoryCode, ProductCard } from './catalogue.js';
import { PRICE_BANDS, joinValues, priceRangeLabel, type ListQuery } from './catalogue-view.js';
import { can, type Role } from './roles.js';
import { tileName, uniqueGroups } from './home-look.js';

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
 * The rails of a category page, in page order: New arrivals, the item groups (biggest first),
 * brand rails while there are fewer than RAIL_FILL group rails, then bundles (only when the
 * catalogue has any). Review P1 point 29: no "With customer offers" rail (the list's "Customer
 * offer" chip is enough; a brand's offer is the end customer's).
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
  // Fable 24-11: a rail's title is the tile's clean name (Ruling 428/431(e)); two SAP groups
  // that differ only by the GST rate ("LED TV Smart (18%)", "LED TV Smart") are one rail that
  // reads both (the list takes a comma list of groups)
  const merged = new Map<string, LandingCount & { slugs: string[] }>();
  for (const g of args.groups) {
    const name = tileName(g.name);
    const key = name.toLowerCase();
    const at = merged.get(key);
    if (at) {
      at.count += g.count;
      at.slugs.push(g.slug);
    } else merged.set(key, { slug: g.slug, name, count: g.count, slugs: [g.slug] });
  }
  const groups: LandingRail[] = big([...merged.values()])
    .slice(0, RAIL_MAX_GROUPS)
    .map((g) => {
      const group = joinValues(g.slugs) ?? g.slug;
      return {
        id: `group-${group}`,
        title: g.name,
        query: { category, group },
        source: 'read',
      };
    });
  // review P0 point 27: brand rails never rank brands by size: A to Z (owner: no favoured brand)
  const brands: LandingRail[] = big(args.brands)
    .filter((b) => b.count < total)
    .sort((a, b) => a.name.localeCompare(b.name))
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
  return [fresh, ...groups, ...brands, ...bundles];
}

/** One "<Type> bundles" / "<Category> bundles" entry on a category page (Ruling 403). */
export interface LandingBundleLink {
  id: string;
  title: string;
  /** Products sold as a bundle behind the link (a product count, never stock). */
  count: number;
  /** The bundle list it opens. */
  query: ListQuery;
}

/**
 * Ruling 403 (owner 23-11-2026: "laptop bundles etc should be there!!!"): a category page names
 * its bundles where a partner looks, near the top, from the category's own bundle read (the
 * item-group facet of `has=bundle`). One type with bundles: "Laptop bundles". Several: "<Category>
 * bundles" first, then each type, biggest first. None: nothing. Never a price or a saving (122).
 */
export function landingBundleLinks(args: {
  category: CategoryCode;
  categoryName: string;
  /** The item-group facet of the category's `has=bundle` read. */
  groups: readonly LandingCount[];
}): LandingBundleLink[] {
  const { category } = args;
  const groups = args.groups
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const links: LandingBundleLink[] = groups.map((x) => ({
    id: `bundles-${x.slug}`,
    title: `${x.name} bundles`,
    count: x.count,
    query: { category, group: x.slug, has: 'bundle' },
  }));
  if (links.length < 2) return links;
  return [
    {
      id: 'bundles',
      title: `${args.categoryName} bundles`,
      count: groups.reduce((n, x) => n + x.count, 0),
      query: { category, has: 'bundle' },
    },
    ...links,
  ];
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
export function landingCounts(total: number, brands: number): string {
  // review P0 point 26: no customer-offer count (a scheme count may take the place later)
  return [
    plural(total, 'product', 'products'),
    ...(brands > 0 ? [plural(brands, 'brand', 'brands')] : []),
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

// ---- few results (owner 23-11-2026: one search result "looks a lot empty"; Ruling 386) ----

/** A list of this many products or fewer shows wide result rows (Amazon's few-results look). */
export const FEW_RESULTS = 4;

/** Wide rows for a list of 1 to FEW_RESULTS products; the grid for more. */
export const wideRows = (shown: number): boolean => shown > 0 && shown <= FEW_RESULTS;

/** A rail under a list needs this many products the list does not show, or it is left out. */
export const RAIL_MIN_SHOWN = 2;

export interface NamedSlug {
  slug: string;
  name: string;
}

/** The biggest of a facet (most products, then by name); undefined for none. */
const biggest = (xs: readonly LandingCount[]): NamedSlug | undefined => {
  const top = [...xs]
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];
  return top ? { slug: top.slug, name: top.name } : undefined;
};

/**
 * What a few results are "like": the item group and the brand most of them are in, from the
 * list's own facets (a facet counts the list without its own filter, so for a search they are
 * the results' groups and brands).
 */
export function fewAnchor(facets: {
  groups: readonly LandingCount[];
  brands: readonly LandingCount[];
}): { group?: NamedSlug; brand?: NamedSlug } {
  return { group: biggest(facets.groups), brand: biggest(facets.brands) };
}

/**
 * The rails under a short list (Rulings 373 and 386): a short list of one category keeps "More
 * in <category>" and its customer offers (`moreRails`). Any other list of FEW_RESULTS products or
 * fewer on one page (a search above all) gets "Similar products" (its item group), "More from
 * <brand>" and "Customer offers in <group>", each opening its own list. Nothing for an offer's
 * products. The screens leave out the cards already listed and a rail with fewer than
 * RAIL_MIN_SHOWN products of its own.
 */
export function underRails(
  query: ListQuery,
  total: number,
  hasMore: boolean,
  categoryName: string,
  anchor: { group?: NamedSlug; brand?: NamedSlug },
): LandingRail[] {
  const more = moreRails(query, total, hasMore, categoryName);
  if (more.length > 0) return more;
  if (query.offer || hasMore || !wideRows(total)) return [];
  const rails: LandingRail[] = [];
  const { group, brand } = anchor;
  if (group)
    rails.push({
      id: 'similar',
      title: 'Similar products',
      query: { group: group.slug },
      source: 'read',
    });
  if (brand)
    rails.push({
      id: 'brand',
      title: `More from ${brand.name}`,
      query: { brand: brand.slug },
      source: 'read',
    });
  if (group && query.has !== 'offer')
    rails.push({
      id: 'group-offers',
      title: `Customer offers in ${group.name}`,
      query: { group: group.slug, has: 'offer' },
      source: 'read',
    });
  return rails;
}

const priceOf = (p: ProductCard): number | null => {
  const n = p.price?.amountInclGst ? Number(p.price.amountInclGst) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * "Similar products" in order: the brand of the first result first, then the nearest price to
 * it (price roles only: other roles' cards carry no price, so their order stays the API's).
 */
export function similarOrder(items: readonly ProductCard[], like: ProductCard): ProductCard[] {
  const at = priceOf(like);
  const gap = (p: ProductCard) => {
    const n = priceOf(p);
    return at === null || n === null ? Number.POSITIVE_INFINITY : Math.abs(n - at);
  };
  return items
    .map((p, i) => ({ p, i }))
    .sort(
      (a, b) =>
        Number(b.p.brand === like.brand) - Number(a.p.brand === like.brand) ||
        gap(a.p) - gap(b.p) ||
        a.i - b.i,
    )
    .map((x) => x.p);
}

/**
 * The rails' products to show under a list: each rail without the listed cards, in its own
 * order (`order`, e.g. `similarOrder`), then `freshFirst` across the rails, and a rail with
 * fewer than RAIL_MIN_SHOWN products left is dropped.
 */
export function underItems(
  listed: readonly ProductCard[],
  rails: readonly { id: string; items: readonly ProductCard[] }[],
): Record<string, ProductCard[]> {
  const ids = new Set(listed.map((p) => p.id));
  const ordered = freshFirst([
    { id: '__list', items: listed },
    ...rails.map((r) => ({ id: r.id, items: r.items.filter((p) => !ids.has(p.id)) })),
  ]);
  const out: Record<string, ProductCard[]> = {};
  for (const r of rails) {
    const got = ordered[r.id] ?? [];
    out[r.id] = got.length >= RAIL_MIN_SHOWN ? got : [];
  }
  return out;
}

/**
 * A search with no results (Ruling 386): the biggest item groups of the catalogue (from the Home
 * read) and its biggest brands (from the list of all products), as ready-made lists to open.
 */
export function popularGroups(
  categories: readonly { groups: readonly LandingCount[] }[],
  n = 8,
): LandingCount[] {
  const seen = new Set<string>();
  return categories
    .flatMap((c) => c.groups)
    .filter((g) => g.count > 0 && !seen.has(g.slug) && (seen.add(g.slug), true))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, n);
}

/**
 * "Popular types" on a search with no results (review P0 point 22): the biggest groups as Home's
 * tiles show them, one tile a group and no SAP GST-rate suffix ("LED TV Smart (18%)" read as a
 * discount; Ruling 428).
 */
export function popularTypes(
  categories: readonly { groups: readonly LandingCount[] }[],
  n = 9,
): LandingCount[] {
  return uniqueGroups(popularGroups(categories, Number.MAX_SAFE_INTEGER))
    .slice(0, n)
    .map((g) => ({ ...g, name: tileName(g.name) }));
}

export function popularBrands(brands: readonly LandingCount[], n = 10): LandingCount[] {
  return [...brands]
    .filter((b) => b.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, n);
}

// ---- owner 27-11-2026 ("looks empty"): a category page full at every catalogue size ----

/** The photo a type tile shows: a bestseller's photo first, else the first product with one. */
export function bestPhoto(items: readonly ProductCard[]): string | null {
  // Ruling 433: a photo that fails the size and white-edge test only when no other has one
  const withPhoto = items.filter((p) => p.photo);
  const good = withPhoto.filter((p) => !p.photo?.weak);
  const pool = good.length > 0 ? good : withPhoto;
  return (pool.find((p) => p.isBestseller) ?? pool[0])?.photo?.id ?? null;
}

/** The "Under ₹X" steps, smallest first (GST-inclusive whole rupees, both ends count). */
export const BUDGET_STEPS: readonly number[] = [5000, 10000, 15000, 25000, 50000, 100000];
/** An "Under ₹X" card needs this many products read under the step. */
export const BUDGET_MIN = 2;

/**
 * "Under ₹X" for price roles: the smallest step that holds at least BUDGET_MIN of the products
 * the page has read and is not every one of them (it would repeat "See all"). Cheapest first.
 * Nothing for other roles or while prices are withheld.
 */
export function budgetPick(
  category: CategoryCode,
  seen: readonly ProductCard[],
  role: Role,
): { max: number; title: string; query: ListQuery; items: ProductCard[] } | null {
  if (!can(role, 'catalogue.price')) return null;
  const priced = seen
    .map((p) => ({ p, n: p.price?.amountInclGst ? Number(p.price.amountInclGst) : 0 }))
    .filter((x) => x.n > 0);
  for (const max of BUDGET_STEPS) {
    const under = priced.filter((x) => x.n <= max);
    if (under.length >= BUDGET_MIN && under.length < priced.length)
      return {
        max,
        title: priceRangeLabel(undefined, max),
        query: { category, maxPrice: String(max) },
        items: under.sort((a, b) => a.n - b.n).map((x) => x.p),
      };
  }
  return null;
}

/** A 2 x 2 card on a category page (Amazon's department cards): a title, photos, "See all". */
export interface LandingQuad {
  id: string;
  title: string;
  query: ListQuery;
  /** 4, 2 or 1 products, each with a photo (never a blank cell). */
  items: ProductCard[];
}

/** At most this many 2 x 2 cards in the row. */
export const QUAD_MAX = 4;

/**
 * The row of 2 x 2 cards that keeps a small category full: New arrivals (when its own rail is
 * not shown), "Bestsellers in <category>", "Under ₹X" (price roles), "Recently viewed" (the
 * person's own, in this category), then the types biggest first, up to QUAD_MAX. A card shows
 * 4 photos, else 2, else 1; each prefers products no card before it showed. Real data only.
 */
export function landingQuads(args: {
  category: CategoryCode;
  categoryName: string;
  role: Role;
  /** New arrivals for a card; empty when the page shows them as a rail. */
  fresh: readonly ProductCard[];
  /** Every card the page has read. */
  seen: readonly ProductCard[];
  /** The person's recently viewed products (any category; filtered here). */
  recent: readonly ProductCard[];
  /** Each type's read products. */
  groups: readonly { slug: string; name: string; count: number; items: readonly ProductCard[] }[];
}): LandingQuad[] {
  const { category } = args;
  const used = new Set<string>();
  const out: LandingQuad[] = [];
  const add = (id: string, title: string, query: ListQuery, pool: readonly ProductCard[]) => {
    if (out.length >= QUAD_MAX) return;
    const photos = uniqueCards([pool]).filter((p) => p.photo);
    const ordered = [
      ...photos.filter((p) => !used.has(p.id)),
      ...photos.filter((p) => used.has(p.id)),
    ];
    if (ordered.length === 0 || photos.every((p) => used.has(p.id))) return;
    const n = ordered.length >= 4 ? 4 : ordered.length >= 2 ? 2 : 1;
    const items = ordered.slice(0, n);
    for (const p of items) used.add(p.id);
    out.push({ id, title, query, items });
  };
  add('new', 'New arrivals', { category, new: '1' }, args.fresh);
  add(
    'best',
    `Bestsellers in ${args.categoryName}`,
    { category },
    args.seen.filter((p) => p.isBestseller),
  );
  const budget = budgetPick(category, args.seen, args.role);
  if (budget) add('budget', budget.title, budget.query, budget.items);
  const ids = new Set(args.seen.map((p) => p.id));
  add(
    'recent',
    'Recently viewed',
    { category },
    args.recent.filter((p) => (p.category ? p.category === category : ids.has(p.id))),
  );
  const merged = new Map<
    string,
    { name: string; count: number; slugs: string[]; items: ProductCard[] }
  >();
  for (const g of args.groups) {
    const name = tileName(g.name);
    const at = merged.get(name.toLowerCase());
    if (at) {
      at.count += g.count;
      at.slugs.push(g.slug);
      at.items.push(...g.items);
    } else
      merged.set(name.toLowerCase(), {
        name,
        count: g.count,
        slugs: [g.slug],
        items: [...g.items],
      });
  }
  for (const g of [...merged.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  ))
    add(
      `type-${g.slugs.join(',')}`,
      g.name,
      { category, group: joinValues(g.slugs) ?? g.slugs[0]! },
      g.items,
    );
  return out;
}
