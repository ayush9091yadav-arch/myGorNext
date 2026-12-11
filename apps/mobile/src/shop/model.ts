/**
 * What the app's Shop shows, worked out without React so it can be tested in node: the Shop
 * tab's route stack (Ruling 131), list titles, the Home rails in Ruling 137's order, the sort
 * chips a role may use (Ruling 134) and offers grouped by brand. Same rules as the web
 * (decisions 106-111, 120-128); the screens only lay these out.
 */
import {
  categoryTilesPhone,
  CATEGORY_NAMES,
  can,
  listSorts,
  listValues,
  sortAllowed,
  type CatalogueHome,
  type CategoryCode,
  type CategoryTile,
  type ListQuery,
  type OfferCard,
  type OffersFilter,
  type ProductCard,
  type ProductSort,
  type Role,
  uniqueGroups,
  boughtName,
} from '@mygronext/shared';

export type ShopRoute =
  | { name: 'shop'; code?: CategoryCode }
  | { name: 'products'; query: ListQuery }
  | { name: 'product'; id: string }
  | { name: 'offers'; filter: OffersFilter }
  | { name: 'offer'; id: string }
  | { name: 'bought' }
  // Ruling 416: "Explain to customer" for a product's offers, or one offer.
  | { name: 'explain'; product?: string; offer?: string }
  // Ruling 418: a brand's store; `title` is the brand's name when the opener knows it.
  | { name: 'brand'; slug: string; title?: string };

export const SHOP_ROOT: ShopRoute = { name: 'shop' };

/** How deep the stack may go; older screens (never the Shop menu) drop off first. */
export const MAX_DEPTH = 20;

/** Open a screen on top. Opening the Shop menu itself goes back to the root. */
export function push(stack: readonly ShopRoute[], r: ShopRoute): ShopRoute[] {
  if (r.name === 'shop') return [r];
  const base = stack.length > 0 ? [...stack] : [SHOP_ROOT];
  const top = base[base.length - 1];
  if (top && JSON.stringify(top) === JSON.stringify(r)) return base;
  const next = [...base, r];
  return next.length > MAX_DEPTH ? [next[0] ?? SHOP_ROOT, ...next.slice(-(MAX_DEPTH - 1))] : next;
}

/** One screen back; null at the Shop menu (Back then leaves the tab as the phone does). */
export function pop(stack: readonly ShopRoute[]): ShopRoute[] | null {
  return stack.length > 1 ? stack.slice(0, -1) : null;
}

export const topOf = (stack: readonly ShopRoute[]): ShopRoute =>
  stack[stack.length - 1] ?? SHOP_ROOT;

/** "air-conditioners" -> "Air conditioners", when the group's own name is not at hand. */
export const fromSlug = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');

/**
 * The product list's heading, as on the web: a search, an offer, then what the list is of (one
 * item group, a category), then bundles / offers / new launches (Ruling 342: a filter added on
 * top of a group or category keeps that heading; the chips say what else is on).
 */
export function listTitle(q: ListQuery, names: { group?: string; offer?: string } = {}): string {
  if (q.q) return `Results for “${q.q}”`;
  if (q.offer) return names.offer ?? 'Products in this offer';
  const groups = listValues(q.group);
  if (groups.length === 1 && groups[0]) return names.group ?? fromSlug(groups[0]);
  if (q.category) return CATEGORY_NAMES[q.category];
  if (q.has === 'bundle') return 'Bundles';
  if (q.has === 'offer') return 'Products with customer offers';
  if (q.new) return 'New launches';
  return q.sort === 'newest' ? 'Newest products' : 'All products';
}

/** A group's display name from the Home read, if it is there. */
export const groupName = (cats: readonly CategoryTile[] | undefined, slug: string) =>
  cats?.flatMap((c) => c.groups).find((g) => g.slug === slug)?.name;

/** Search text as the API takes it: trimmed, single spaces, at most 120 characters. */
export function cleanSearch(text: string): string | null {
  const q = text.trim().replace(/\s+/g, ' ').slice(0, 120);
  return q === '' ? null : q;
}

export type Group = CategoryTile['groups'][number] & { category: CategoryCode };

/** Study 1.6: the nine biggest item groups as tiles on Home. */
export function topGroups(cats: readonly CategoryTile[], n = 9): Group[] {
  // Ruling 428: a group under two categories (Cooler in CE and SDA) is one tile; review P1
  // point 14: biggest first, every tile the same light look (no dark ones first)
  return uniqueGroups(
    cats
      .flatMap((c) => c.groups.map((g) => ({ ...g, category: c.code })))
      .filter((g) => g.count > 0)
      .sort((a, b) => b.count - a.count),
  ).slice(0, n);
}

type HomeData = CatalogueHome['data'];

export type HomeRail =
  | { id: 'shop-by-category'; kind: 'tiles'; title: string; groups: Group[]; more: ShopRoute }
  | {
      id: 'buy-again' | 'bundles' | 'new-launches';
      kind: 'products';
      title: string;
      items: ProductCard[];
      more: ShopRoute;
    };

/**
 * Home's commerce rails (Rulings 127, 137, 344; review P1 points 7, 8): Buy again (was "Bought
 * before", now first) · Shop by category · Bundles · New launches. "Shop by brand" sits lower on
 * Home (after the recent rows). Brand offers are not on Home (owner 23-11: they are on each
 * product page). A rail with nothing to show is left out, never a placeholder.
 */
export function homeRails(d: HomeData, mayOrder = true): HomeRail[] {
  const rails: HomeRail[] = [
    {
      id: 'buy-again',
      kind: 'products',
      // M5 (UX review 09-12-2026): "Bought before" for a person who may not order
      title: boughtName(mayOrder),
      items: d.boughtBefore,
      more: { name: 'bought' },
    },
    {
      id: 'shop-by-category',
      kind: 'tiles',
      title: 'Shop by category',
      // Ruling 433 (point 77): the first six types, most models first, two tiles a row
      groups: categoryTilesPhone(d.categories),
      more: SHOP_ROOT,
    },
    {
      id: 'bundles',
      kind: 'products',
      title: 'Bundles',
      // Ruling 445: absent while bundles are off; an empty rail is left out
      items: d.bundles ?? [],
      more: { name: 'products', query: { has: 'bundle' } },
    },
    {
      id: 'new-launches',
      kind: 'products',
      title: 'New launches',
      items: d.newLaunches,
      more: { name: 'products', query: { sort: 'newest' } },
    },
  ];
  return rails.filter((r) => (r.kind === 'tiles' ? r.groups.length > 0 : r.items.length > 0));
}

/**
 * The sort chips (Ruling 134): Best match only for a search; the price orders only for price
 * roles, and hidden once prices are withheld (unless one is already the open order).
 */
export function sortChips(role: Role, q: ListQuery, priceOrderOff: boolean): ProductSort[] {
  // Ruling 413: Bestsellers, Newest and Offers first next to the default (unchanged).
  const all = listSorts(Boolean(q.q));
  const open = q.sort ?? defaultSort(q);
  return all.filter(
    (s) =>
      sortAllowed(role, s) &&
      (!priceOrderOff || (s !== 'price_asc' && s !== 'price_desc') || s === open),
  );
}

export const defaultSort = (q: ListQuery): ProductSort => (q.q ? 'relevance' : 'newest');

/** Short chip labels for the phone. */
export const SORT_CHIP: Readonly<Record<ProductSort, string>> = {
  relevance: 'Best match',
  newest: 'Newest',
  name: 'Name',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
  bestseller: 'Bestsellers',
  offers: 'Offers first',
};

export const mayPrice = (role: Role): boolean => can(role, 'catalogue.price');

/** Offers grouped by brand, keeping the list order (ending soonest first) inside each. */
export function byBrand(
  offers: readonly OfferCard[],
): { slug: string; name: string; offers: OfferCard[] }[] {
  const out: { slug: string; name: string; offers: OfferCard[] }[] = [];
  for (const o of offers) {
    const g = out.find((x) => x.slug === o.brand.slug);
    if (g) g.offers.push(o);
    else out.push({ slug: o.brand.slug, name: o.brand.name, offers: [o] });
  }
  return out;
}

export const countText = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

/** How a Shop screen opens another, and goes back (Ruling 131). */
export interface ShopNav {
  open(r: ShopRoute): void;
  back(): void;
  /** What Back returns to, for the "‹ label" row. */
  backLabel: string;
  /** Ruling 214: open the Documents tab searched for a number ("Find document <n>"). */
  findDocument?: (n: string) => void;
  /** Ruling 418: open a letter, or the Letters list on a brand (roles with `letters.view`). */
  openLetter?: (id: string) => void;
  openLetters?: (brandCode: string) => void;
  /** Schemes (owner 04-12-2026): open a scheme (the product page's scheme line). */
  /** Null opens the schemes list ("+N more schemes", ruling 07-12-2026). */
  scheme?: (code: string | null) => void;
  /** Product page redesign (owner 11-12-2026): the top bar's search (opens the search screen). */
  search?: () => void;
  /** Product page redesign: the top bar's cart (the Cart tab). */
  cart?: () => void;
}

/**
 * The "‹ label" of the screen under the open one. `outside`: the name of the place outside Shop
 * the stack was opened from (Home unless the opener says otherwise).
 */
export function backLabel(
  prev: ShopRoute | undefined,
  from: 'home' | 'shop',
  outside = 'Home',
): string {
  if (!prev || (prev.name === 'shop' && from === 'home')) return from === 'home' ? outside : 'Shop';
  switch (prev.name) {
    case 'shop':
      return 'Shop';
    case 'products':
      return listTitle(prev.query);
    case 'product':
      return 'Product';
    case 'offers':
      return 'Customer offers';
    case 'offer':
      return 'Customer offer';
    case 'brand':
      return `${prev.title ?? fromSlug(prev.slug)} store`;
    case 'bought':
      return 'Bought before';
    case 'explain':
      return 'Explain to customer';
  }
}
