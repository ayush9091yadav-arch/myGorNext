import { z } from 'zod';
import { Money, isoDate } from './account.js';
import { withAsOf } from './asof.js';

/**
 * Catalogue contracts (plan 6, decisions 101-111). Two halves: the SC-2 feed that Sales
 * Connect sends to the sync worker (strict everywhere, so an unexpected key fails the whole
 * run), and the partner-facing API shapes. Partners never see stock or availability, so no
 * shape here has such a key and no query sorts or filters by one (decision 104).
 */

/** Item-group category (decision 106); anything not IT / CE / SDA is OTHER, listed last. */
export const CategoryCode = z.enum(['IT', 'CE', 'SDA', 'OTHER']);
export type CategoryCode = z.infer<typeof CategoryCode>;

/** Display names of the categories (decision 106): the API, the web and the search text. */
export const CATEGORY_NAMES: Readonly<Record<CategoryCode, string>> = {
  IT: 'IT',
  CE: 'Consumer electronics',
  SDA: 'Home appliances',
  OTHER: 'Other',
};

/** URL-safe name for a brand or item group, as used in query strings. */
export const CatalogueSlug = z.string().regex(/^[a-z0-9-]{1,60}$/);

/**
 * One GST-inclusive indicative figure (decision 102): the item's current partner NLC.
 * `amountInclGst` null = price on request (NLC 0, decision 7); `from` = the NLC History
 * effective date. Never negative.
 */
export const ProductPrice = z.object({
  amountInclGst: Money.regex(/^\d/).nullable(),
  from: isoDate.nullable(),
});
export type ProductPrice = z.infer<typeof ProductPrice>;

/** Why a price role got no price: the firm's budget (decision 103) or a stale catalogue (110). */
export const PriceWithheld = z.enum(['limit', 'stale']);
export type PriceWithheld = z.infer<typeof PriceWithheld>;

const PhotoRef = z.object({ id: z.uuid() });

/** `price` and `priceWithheld` are absent (not null) for roles without `catalogue.price`. */
export const ProductCard = z.object({
  id: z.uuid(),
  name: z.string(),
  brand: z.string(),
  model: z.string().nullable(),
  photo: PhotoRef.nullable(),
  price: ProductPrice.optional(),
  priceWithheld: PriceWithheld.optional(),
  isNew: z.boolean(),
});
export type ProductCard = z.infer<typeof ProductCard>;

/** Specs are the listed fields only (decision 105): nothing parsed from names. */
export const Product = ProductCard.extend({
  partNo: z.string().nullable(),
  warranty: z.string().nullable(),
  category: CategoryCode,
  group: z.object({ slug: CatalogueSlug, name: z.string() }),
  photos: z.array(PhotoRef).max(6),
});
export type Product = z.infer<typeof Product>;
export const ProductResponse = withAsOf(Product);
export type ProductResponse = z.infer<typeof ProductResponse>;

export const CategoryTile = z.object({
  code: CategoryCode,
  name: z.string(),
  groups: z.array(
    z.object({
      slug: CatalogueSlug,
      name: z.string(),
      count: z.number().int().nonnegative(),
      photo: PhotoRef.nullable(),
    }),
  ),
});
export type CategoryTile = z.infer<typeof CategoryTile>;

export const CatalogueHome = withAsOf(
  z.object({
    categories: z.array(CategoryTile),
    newLaunches: z.array(ProductCard).max(20),
    boughtBefore: z.array(ProductCard).max(20),
  }),
);
export type CatalogueHome = z.infer<typeof CatalogueHome>;

/**
 * Sort allow-list (decision 108). `price_asc` / `price_desc` are for price roles only (the API
 * refuses them otherwise). There is no sort by popularity, sales or availability.
 */
export const ProductSort = z.enum(['relevance', 'newest', 'name', 'price_asc', 'price_desc']);
export type ProductSort = z.infer<typeof ProductSort>;

export const ProductsQuery = z.strictObject({
  q: z.string().max(120).optional(),
  category: CategoryCode.optional(),
  group: CatalogueSlug.optional(),
  brand: CatalogueSlug.optional(),
  sort: ProductSort.optional(),
  cursor: z.string().max(200).optional(),
});
export type ProductsQuery = z.infer<typeof ProductsQuery>;

/** Items per list page (decision 103: also bounds how many prices one request can cost). */
export const CATALOGUE_PAGE = 25;

export const ProductsResponse = withAsOf(
  z.object({
    items: z.array(ProductCard).max(CATALOGUE_PAGE),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    facets: z.object({
      brands: z.array(
        z.object({ slug: CatalogueSlug, name: z.string(), count: z.number().int().nonnegative() }),
      ),
    }),
  }),
);
export type ProductsResponse = z.infer<typeof ProductsResponse>;

/** Distinct priced items per firm (decision 103): per IST day, 7 days and 30 days. */
export const PRICE_BUDGET = { day: 150, week: 500, month: 1000 } as const;
/** "New launches" = items Sales Connect created in the last 60 days (decision 109). */
export const NEW_LAUNCH_DAYS = 60;

/**
 * Words the catalogue pages never show (decision 111): no ordering, stock, delivery, scheme,
 * MRP or discount wording, and no teaser for a module not built yet.
 */
export const BANNED_CATALOGUE_WORDS =
  /add to cart|buy now|order now|in stock|out of stock|available|delivery|scheme|mrp|% off|bought by|coming soon|launching soon|available soon|stay tuned/i;

// ---- SC-2 v1 catalogue feed (Sales Connect -> sync worker; docs/catalogue-contract.md) ----

/** A raw feed key that looks stock-related rejects the whole run (decision 104). */
export const STOCK_KEY = /qty|quantity|stock|warehouse|on_?hand|open_?box|available/i;

/**
 * Paths (`items.0.qty`) of every object key in raw JSON that matches STOCK_KEY. Run on the
 * parsed JSON before the schema, so the alert can say a stock key (not just "bad shape")
 * was refused. Values are never inspected.
 */
export function stockKeysIn(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => stockKeysIn(v, `${path}${i}.`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(STOCK_KEY.test(k) ? [`${path}${k}`] : []),
    ...stockKeysIn(v, `${path}${k}.`),
  ]);
}

const FeedCode = z.string().min(1).max(64);
const FeedName = z.string().min(1).max(200);

export const CatalogueFeedBrand = z.strictObject({
  code: FeedCode,
  name: FeedName,
  listed: z.boolean(),
});
export const CatalogueFeedGroup = z.strictObject({
  code: FeedCode,
  name: FeedName,
  listed: z.boolean(),
  /** The item group's brand category; anything but IT / CE / SDA becomes OTHER. */
  category: z.string().max(40).nullable(),
});
export const CatalogueFeedItem = z.strictObject({
  code: FeedCode,
  name: FeedName,
  model: z.string().max(140).nullable(),
  partNo: z.string().max(140).nullable(),
  warranty: z.string().max(140).nullable(),
  brand: FeedCode,
  group: FeedCode,
  displayStatus: z.string().max(40),
  createdOn: isoDate,
  /** Current partner NLC in whole rupees, GST-inclusive; 0 = price on request. */
  nlc: z.number().int().nonnegative(),
  nlcFrom: isoDate.nullable(),
  photos: z.array(z.string().max(2000)).max(6),
});

export const CatalogueFeed = z.strictObject({
  v: z.literal(1),
  generatedAt: z.iso.datetime(),
  photoHost: z.string().min(1).max(253),
  brands: z.array(CatalogueFeedBrand),
  groups: z.array(CatalogueFeedGroup),
  items: z.array(CatalogueFeedItem),
});
export type CatalogueFeed = z.infer<typeof CatalogueFeed>;
