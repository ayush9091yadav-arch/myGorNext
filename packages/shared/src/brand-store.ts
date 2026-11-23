import { z } from 'zod';
import { withAsOf } from './asof.js';
import { CatalogueSlug, CategoryCode, ProductCard } from './catalogue.js';
import { OFFER_LIMITS, OfferCard } from './offers.js';

/**
 * Brand stores (Ruling 417), like Amazon's "Visit the HP Store": one page per brand on the web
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
  bundles: z.array(ProductCard).max(BRAND_STORE_RAIL_MAX),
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

/** The line under the brand's name: "Authorised GroNext partner brand · IT / CE". */
export function brandTagline(categories: readonly CategoryCode[]): string {
  const shown = categories.filter((c) => c !== 'OTHER');
  const base = 'Authorised GroNext partner brand';
  return shown.length === 0 ? base : `${base} · ${shown.join(' / ')}`;
}

/** The store's sections, top to bottom. */
export const BRAND_STORE_SECTIONS = [
  'groups',
  'offers',
  'bestsellers',
  'new',
  'bundles',
  'all',
  'letters',
] as const;
export type BrandStoreSection = (typeof BRAND_STORE_SECTIONS)[number];

export const BRAND_STORE_TITLE: Readonly<Record<BrandStoreSection, string>> = {
  groups: 'Shop by type',
  offers: 'Brand offers',
  bestsellers: 'Bestsellers',
  new: 'New launches',
  bundles: 'Bundles',
  all: 'All products',
  letters: 'Letters',
};

/**
 * The sections a store shows, in order; each hides when empty (owner 23-11-2026). `letters`:
 * how many letters the brand has for this session (null while unknown or for a role without
 * `letters.view`: hidden).
 */
export function brandStoreSections(
  d: BrandStore,
  letters: number | null = null,
): BrandStoreSection[] {
  const has: Record<BrandStoreSection, boolean> = {
    groups: d.groups.length > 1,
    offers: d.offers.length > 0,
    bestsellers: d.bestsellers.length > 0,
    new: d.newLaunches.length > 0,
    bundles: d.bundles.length > 0,
    all: d.total > 0,
    letters: letters !== null && letters > 0,
  };
  return BRAND_STORE_SECTIONS.filter((s) => has[s]);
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
