import { z } from 'zod';
import { withAsOf } from './asof.js';
import { BRAND } from './brand.js';
import { CatalogueSlug, CategoryCode, ProductCard } from './catalogue.js';
import { OFFER_LIMITS, OfferCard } from './offers.js';
import { productBadges, type BadgeFacts, type ProductBadge } from './badges.js';
import {
  EMPTY_SHOWCASE,
  StoreShowcase,
  sectionInGroup,
  showcaseQuery,
  type FeaturedCard,
  type ShowcaseSection,
} from './brand-showcase.js';
import type { ListQuery } from './catalogue-view.js';

/**
 * Brand stores (Ruling 418), like Amazon's "Visit the HP Store": one page per brand on the web
 * (`#brand/<slug>`) and the phone (the `brand` Shop route). `GET /v1/catalogue/brands/:slug`
 * returns every section in one read; "All products" is the ordinary list
 * (`/catalogue/products?brand=<slug>`) and the letters are the Letters list filtered to the
 * brand's code (`/letters?brand=<code>`, `letters.view` roles only). Each section hides when
 * empty. Prices follow the card rules (decision 102): only price roles' cards carry one, and a
 * brand offer never carries a "Buy for" price (Ruling 347). Never stock (decision 104).
 */

/** At most this many cards in each product rail of a store. */
export const BRAND_STORE_RAIL_MAX = 20;
/** At most this many item groups (chips) in a store. */
export const BRAND_STORE_GROUPS_MAX = 60;
/** The store shows the latest this many letters, then "See all". */
export const BRAND_STORE_LETTERS = 3;

const PhotoRef = z.object({ id: z.uuid() });

export const BrandStore = z.object({
  brand: z.object({
    slug: CatalogueSlug,
    name: z.string(),
    /** The SAP brand code: the Letters list's brand filter. */
    code: z.string().min(1).max(64),
  }),
  /** The categories the brand's products are in, in rail order (IT, CE, SDA; OTHER never). */
  categories: z.array(CategoryCode),
  /** The brand's listed products, all of them. */
  total: z.number().int().nonnegative(),
  /** The brand's item groups with its product count in each, most products first. */
  groups: z
    .array(
      z.object({
        slug: CatalogueSlug,
        name: z.string(),
        count: z.number().int().positive(),
        photo: PhotoRef.nullable(),
      }),
    )
    .max(BRAND_STORE_GROUPS_MAX),
  /** The banner's picture: the brand's top product photo (a bestseller first), or none. */
  banner: z.object({ photo: PhotoRef.nullable() }),
  /** The brand's live offers, ending soonest first (decision 125). Never a price. */
  offers: z.array(OfferCard).max(OFFER_LIMITS.rail),
  bestsellers: z.array(ProductCard).max(BRAND_STORE_RAIL_MAX),
  newLaunches: z.array(ProductCard).max(BRAND_STORE_RAIL_MAX),
  /** Ruling 445: absent while bundles are off. */
  bundles: z.array(ProductCard).max(BRAND_STORE_RAIL_MAX).optional(),
  /** Ruling 423: the logo, hero slides, colour banners and line strips (an older API: none). */
  showcase: StoreShowcase.default(EMPTY_SHOWCASE),
});
export type BrandStore = z.infer<typeof BrandStore>;
export const BrandStoreResponse = withAsOf(BrandStore);
export type BrandStoreResponse = z.infer<typeof BrandStoreResponse>;

/** The API path of a brand's store. */
export const brandStorePath = (slug: string): string => `/catalogue/brands/${slug}`;
/** The web address of a brand's store. */
export const brandHash = (slug: string): string => `#brand/${slug}`;

/** The brand slug in a `#brand/<slug>` address, or null. */
export function brandFromHash(hash: string): string | null {
  const m = /^#?brand\/([^/?#]+)$/.exec(hash);
  if (!m?.[1]) return null;
  return CatalogueSlug.safeParse(m[1]).success ? m[1] : null;
}

/** "Visit the HP store", the product page's link (Amazon's words). */
export const visitStoreLabel = (brand: string): string => `Visit the ${brand} store`;

/** Owner 10-12-2026: the product page's brand row, "Visit the GroNext HP store" (brand as stored). */
export const productStoreLabel = (brand: string): string => `Visit the GroNext ${brand} store`;

/** A product rail shows at least this many cards; a shorter one folds into All products. */
export const BRAND_STORE_RAIL_MIN = 3;
/** "Shop by category" shows at most this many tiles. */
export const BRAND_STORE_TILES_MAX = 12;

/** "1 product", "34 products". */
export const productsText = (n: number): string => `${n} ${n === 1 ? 'product' : 'products'}`;

/**
 * Ruling 421: the line under the brand's name, real counts only (it replaces the tagline):
 * "34 products · Laptop, AIO, Tablet", the top 3 groups by count, then "+2 more".
 */
export function brandCountLine(d: Pick<BrandStore, 'groups'>): string {
  const total = d.groups.reduce((n, g) => n + g.count, 0);
  const names = d.groups.slice(0, 3).map((g) => g.name);
  const more = d.groups.length - names.length;
  if (names.length === 0) return productsText(total);
  return `${productsText(total)} · ${names.join(', ')}${more > 0 ? ` +${more} more` : ''}`;
}

/** The store's search field: "Search HP products" (the brand's list with `q`). */
export const brandSearchLabel = (brand: string): string => `Search ${brand} products`;

/** The browser tab's title on a store: "HP | myGroNext". */
export const brandPageTitle = (brand: string): string => `${brand} | ${BRAND.name}`;

/** A tab of the store's nav bar: All, a group (narrows the grid) or Customer offers. */
export type BrandTab =
  | { key: 'all'; label: string }
  | { key: string; label: string; group: string }
  | { key: 'offers'; label: string };

/**
 * Review P1 point 33: a store with fewer than this many products shows its header and the
 * grid, nothing else (no category tabs, no showcase).
 */
export const BRAND_STORE_SMALL = 8;
/** Review P1 point 33: a showcase band only for a group of at least this many models. */
export const BRAND_BAND_MIN_MODELS = 4;

/**
 * A store under BRAND_STORE_SMALL products, the whole brand's (the sum of its groups: `total`
 * is the picked group's when the read is narrowed to one).
 */
export const smallStore = (d: Pick<BrandStore, 'total' | 'groups'>): boolean =>
  (d.groups.length > 0 ? d.groups.reduce((n, g) => n + g.count, 0) : d.total) < BRAND_STORE_SMALL;

/**
 * Ruling 421, review P1 points 33-35: the store's nav bar (its one slim category row), like
 * Amazon's store tabs in sentence case: All, the groups (most products first), then "Customer
 * offers" while the brand has a live offer (the store's only place for them). No group tabs for
 * a brand of one group or a small store, but the bar is always there (Fable 24-11: a small store
 * has the big store's header, its "All" tab and the search in the bar).
 */
export function brandTabs(d: Pick<BrandStore, 'groups' | 'offers' | 'total'>): BrandTab[] {
  // v3 (owner 27-11, "like amazon"): every store with 2+ groups has its group tabs
  const groups: BrandTab[] =
    d.groups.length < 2 ? [] : d.groups.map((g) => ({ key: g.slug, label: g.name, group: g.slug }));
  const offers: BrandTab[] =
    d.offers.length > 0 ? [{ key: 'offers', label: BRAND_STORE_TITLE.offers }] : [];
  return [{ key: 'all', label: 'Home' }, ...groups, ...offers];
}

/**
 * Review P1 points 32-34: the showcase bands a view shows, behind "About <brand>'s range": the
 * ones that hold the picked group (all with none), each of BRAND_BAND_MIN_MODELS models or more;
 * none in a small store.
 */
export function storeBands(
  d: Pick<BrandStore, 'total' | 'groups' | 'showcase'>,
  group?: string,
): BrandStore['showcase']['sections'] {
  if (smallStore(d)) return [];
  return d.showcase.sections.filter(
    (x) => x.total >= BRAND_BAND_MIN_MODELS && sectionInGroup(x, group),
  );
}

/** Ruling 441: "Shop by range" shows at most this many ranges, each with this many products. */
export const STORE_RANGES_MAX = 3;
export const STORE_RANGE_PRODUCTS = 4;

/** A range as the store draws it: never the brand's art (`image` is left behind). */
export interface StoreRange {
  key: string;
  kind: ShowcaseSection['kind'];
  title: string;
  /** Real counts and spec ranges only ("5 models · 12 to 24 GB RAM"). */
  tagline: string | null;
  /** The range's colour block: the line's or the brand's own colour. */
  color: string;
  products: FeaturedCard[];
  /** Catalogue photo ids, for a range without a product of its own to show. */
  photos: string[];
  total: number;
  /** The list its button opens. */
  query: ListQuery;
}

/**
 * Ruling 441: "Shop by range", the showcase's ranges without any art (Ruling 440 stays: no
 * lifestyle picture). Sub-brand lines and Gaming first (Amazon's "shop by series"), then the
 * categories; each of BRAND_BAND_MIN_MODELS models or more; a product already in a rail
 * (`shown`) is not repeated, and a range left with no product and no photo is dropped. A picked
 * group keeps the lines and Gaming that hold it (its own category range is the grid). None in a
 * small store.
 */
export function storeRanges(
  d: Pick<BrandStore, 'brand' | 'total' | 'groups' | 'showcase'>,
  group?: string,
  shown: ReadonlySet<string> = new Set(),
): StoreRange[] {
  if (smallStore(d)) return [];
  const rank = (s: ShowcaseSection) => (s.kind === 'category' ? 1 : 0);
  return d.showcase.sections
    .filter((s) => s.total >= BRAND_BAND_MIN_MODELS && sectionInGroup(s, group))
    .filter((s) => group === undefined || s.kind !== 'category')
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map(({ s }) => ({
      key: s.key,
      kind: s.kind,
      title: s.title,
      tagline: s.tagline,
      color: s.color,
      products: rangeProducts(s.products, shown),
      photos: s.photos.map((p) => p.id),
      total: s.total,
      query: showcaseQuery(d.brand.slug, s.target),
    }))
    .filter((r) => r.products.length > 0 || r.photos.length > 0)
    .slice(0, STORE_RANGES_MAX);
}

/** Owner 27-11-2026 ("right side lets add 2"): a range shows at least STORE_RANGE_MIN products
 * beside its picture; the ones not already in a rail first, topped up from the rail ones when
 * that leaves fewer (as Amazon's banners repeat a product). */
export const STORE_RANGE_MIN = 2;
export function rangeProducts<T extends { id: string }>(
  products: readonly T[],
  shown: ReadonlySet<string>,
): T[] {
  const fresh = products.filter((p) => !shown.has(p.id));
  const out =
    fresh.length >= STORE_RANGE_MIN
      ? fresh
      : [
          ...fresh,
          ...products.filter((p) => shown.has(p.id)).slice(0, STORE_RANGE_MIN - fresh.length),
        ];
  return out.slice(0, STORE_RANGE_PRODUCTS);
}

/** Amazon-v2: how many category banners a store shows, and product rows under each. */
export const STORE_BANNERS_MAX = 8;
export const STORE_BANNER_ROWS = 3;

/**
 * Amazon-v2 (owner 27-11, "for other brand???": every brand store as amazon.in/stores/HP): the
 * store's category banners, for every brand whatever its size: each showcase range that has a
 * product or a photo, lines and Gaming first, then the categories, a product may repeat a rail
 * (as Amazon's do). A picked group keeps the ranges that hold it. Real names, lines and counts
 * only.
 */
export function storeBanners(
  d: Pick<BrandStore, 'brand' | 'total' | 'groups' | 'showcase'>,
  group?: string,
): StoreRange[] {
  const rank = (s: ShowcaseSection) => (s.kind === 'category' ? 1 : 0);
  return d.showcase.sections
    .filter((s) => s.total > 0 && sectionInGroup(s, group))
    .filter((s) => group === undefined || s.kind !== 'category')
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map(({ s }) => ({
      key: s.key,
      kind: s.kind,
      title: s.title,
      tagline: s.tagline,
      color: s.color,
      products: s.products.slice(0, STORE_BANNER_ROWS),
      photos: s.photos.map((p) => p.id),
      total: s.total,
      query: showcaseQuery(d.brand.slug, s.target),
    }))
    .filter((r) => r.products.length > 0 || r.photos.length > 0)
    .slice(0, STORE_BANNERS_MAX);
}

/** The ids of the products the store's rails show (a range never repeats them). */
export function railIds(
  d: Pick<BrandStore, 'bestsellers' | 'newLaunches' | 'bundles'>,
): Set<string> {
  const r = brandRails(d);
  return new Set([...r.bestsellers, ...r.newLaunches].map((p) => p.id));
}

/** Review P1 point 34: the link that opens the carousel and the bands. */
export const aboutRangeLabel = (brand: string): string => `About ${brand}'s range`;

/**
 * Ruling 421: the product rails as shown. A product shows in one rail only (Bestsellers, then
 * New launches, then Bundles), and a rail of fewer than BRAND_STORE_RAIL_MIN folds into All
 * products (Amazon: no nearly empty rail).
 */
export function brandRails(
  d: Pick<BrandStore, 'bestsellers' | 'newLaunches' | 'bundles'>,
): Pick<BrandStore, 'bestsellers' | 'newLaunches' | 'bundles'> {
  const seen = new Set<string>();
  const take = (items: readonly ProductCard[]) => {
    const own = items.filter((p) => !seen.has(p.id));
    if (own.length < BRAND_STORE_RAIL_MIN) return [];
    own.forEach((p) => seen.add(p.id));
    return own;
  };
  const bestsellers = take(d.bestsellers);
  const newLaunches = take(d.newLaunches);
  const bundles = take(d.bundles ?? []);
  return { bestsellers, newLaunches, bundles };
}

/**
 * The store's sections (also the `brand_view` usage sections, so the list itself never loses a
 * name). Review P1 points 33-35 changed what shows; the names stay for the usage contract.
 */
export const BRAND_STORE_SECTIONS = [
  'offers',
  'groups',
  'showcase',
  'bestsellers',
  'new',
  'bundles',
  'all',
  'letters',
] as const;
export type BrandStoreSection = (typeof BRAND_STORE_SECTIONS)[number];

export const BRAND_STORE_TITLE: Readonly<Record<BrandStoreSection, string>> = {
  groups: 'Shop by category',
  offers: 'Customer offers',
  showcase: 'Shop by range',
  bestsellers: 'Bestsellers',
  new: 'New launches',
  bundles: 'Bundles',
  all: 'All products',
  letters: 'Letters',
};

/**
 * What a store shows under its header and tabs, in order. Ruling 440 (as amazon.in/stores/HP):
 * `groups` ("Shop by category": a tile per group with its real catalogue photo; 2+ groups, no
 * group picked), `bestsellers` (a row of product cards, a product in one row only, a row under
 * BRAND_STORE_RAIL_MIN folded into the grid; `brandRails`), Ruling 441's `showcase` ("Shop by
 * range": `storeRanges`, colour blocks with real products and counts, never the brand's art),
 * `new`, `all` (the grid, with sort and filters; narrowed to `group` when one is picked) and
 * `letters`. A store under BRAND_STORE_SMALL products is the grid only. `view: 'offers'` (the
 * Customer offers tab): the brand's customer offers only. `letters`: how many letters the brand
 * has (null while unknown or for a role without `letters.view`: hidden).
 */
export function brandStoreSections(
  d: BrandStore,
  letters: number | null = null,
  group?: string,
  view: 'grid' | 'offers' = 'grid',
): BrandStoreSection[] {
  if (view === 'offers') return d.offers.length > 0 ? ['offers'] : [];
  const big = !smallStore(d) && d.total > 0;
  const rails = big ? brandRails(d) : null;
  const has: Partial<Record<BrandStoreSection, boolean>> = {
    // v3 (owner 27-11): Amazon's category tiles in every store with 2+ groups, small or large
    groups: d.total > 0 && group === undefined && d.groups.length >= 2,
    bestsellers: (rails?.bestsellers.length ?? 0) > 0,
    showcase: big && storeRanges(d, group, railIds(d)).length > 0,
    new: (rails?.newLaunches.length ?? 0) > 0,
    all: d.total > 0,
    letters: letters !== null && letters > 0,
  };
  return (['groups', 'bestsellers', 'showcase', 'new', 'all', 'letters'] as const).filter(
    (s) => has[s],
  );
}

/** The list query behind a section's "See all" (one list per section; none for offers/letters). */
export function brandSectionQuery(
  slug: string,
  s: BrandStoreSection,
  group?: string,
): { brand: string; group?: string; best?: '1'; new?: '1'; has?: 'bundle' } | null {
  switch (s) {
    case 'bestsellers':
      return { brand: slug, best: '1' };
    case 'new':
      return { brand: slug, new: '1' };
    case 'bundles':
      return { brand: slug, has: 'bundle' };
    case 'groups':
      return group === undefined ? { brand: slug } : { brand: slug, group };
    case 'all':
      return { brand: slug };
    default:
      return null;
  }
}

/**
 * Ruling 421: the brand's wordmark tile (logos stay text until a brand confirms one, decision
 * 105), a wide box like Amazon's logo slot (`w` x `h` px). The name on one line when it fits at
 * 14px or more; else a two-word name on two lines; else its initials. `size` is the font size.
 */
export function wordmark(name: string, w: number, h: number): { lines: string[]; size: number } {
  const clean = name.trim().replace(/\s+/g, ' ');
  const words = clean.split(' ');
  const inner = w * 0.84;
  // a bold sans letter is about 0.62 em wide
  const fit = (lines: string[], cap: number) =>
    Math.min(Math.floor(inner / (Math.max(...lines.map((l) => l.length), 1) * 0.62)), cap);
  const one = fit([clean], Math.floor(h * 0.42));
  if (one >= 14 || (words.length === 1 && one >= 12)) return { lines: [clean], size: one };
  if (words.length >= 2) {
    const two = [words[0]!, words.slice(1).join(' ')];
    const size = fit(two, Math.floor(h * 0.3));
    if (size >= 12 && words.length <= 3) return { lines: two, size };
  }
  const initials = words
    .slice(0, 4)
    .map((x) => x.charAt(0).toUpperCase())
    .join('');
  return { lines: [initials], size: fit([initials], Math.floor(h * 0.42)) };
}

/** On a phone, the count line in one line: "35 products · 4 categories". */
export function brandCountLineShort(d: Pick<BrandStore, 'groups'>): string {
  if (d.groups.length < 2) return brandCountLine(d);
  const total = d.groups.reduce((n, g) => n + g.count, 0);
  return `${productsText(total)} · ${d.groups.length} categories`;
}

/** The store search's placeholder, short enough for the field: "Search HP", else "Search this brand". */
export const brandSearchHint = (brand: string): string =>
  brand.length <= 8 ? `Search ${brand}` : 'Search this brand';

const RAIL_BADGE: Partial<Record<BrandStoreSection, ProductBadge>> = {
  bestsellers: 'bestseller',
  new: 'new',
  bundles: 'bundle',
};

/** A store card's badge: one, the first by priority, never the rail's own (Ruling 421). */
export const storeCardBadges = (p: BadgeFacts, section: BrandStoreSection): ProductBadge[] =>
  productBadges(p)
    .filter((b) => b !== RAIL_BADGE[section] && b !== 'offer')
    .slice(0, 1);
