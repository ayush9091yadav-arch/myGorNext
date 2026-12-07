import { z } from 'zod';
import { BrandStoreHit } from './brand-search.js';
import { Money, isoDate } from './account.js';
import { withAsOf } from './asof.js';
import { SIMILAR_MAX, SpecChip } from './specs.js';
import { HP_LIMITS } from './hp-content.js';
import { OFFER_LIMITS, OfferBenefit, OfferCard, ProductBundle } from './offers.js';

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
  SDA: 'Small domestic appliances',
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

/**
 * Why a price role got no price: a stale catalogue (decision 110). There is no price-view limit
 * (owner 21-11-2026, Ruling 114 supersedes 103), so nothing else withholds a price.
 */
export const PriceWithheld = z.enum(['stale']);
export type PriceWithheld = z.infer<typeof PriceWithheld>;

export const PhotoRef = z.object({
  id: z.uuid(),
  /**
   * Ruling 433 (point 79): the photo fails the size and white-edge test (or is not measured yet).
   * It still shows on its own product's card and page, never in a Home card's grid. Optional:
   * an older app drops it.
   */
  weak: z.literal(true).optional(),
  /**
   * Owner 28-11: the product has no photo of its own; this is a similar product's (the same type,
   * the same brand first). Every screen labels it "Similar product photo". Optional.
   */
  similar: z.literal(true).optional(),
});

/**
 * `price` and `priceWithheld` are absent (not null) for roles without `catalogue.price`.
 * `bundle` is the item's live bundle (decision 122: shown as the bundle; its price IS `price`,
 * the main item's NLC); `offerCount` counts the live brand offers covering it (decision 121).
 * Ruling 445: `bundle` is absent while bundles are off (BUNDLES_ENABLED, off in production).
 */
export const ProductCard = z.object({
  id: z.uuid(),
  name: z.string(),
  brand: z.string(),
  model: z.string().nullable(),
  photo: PhotoRef.nullable(),
  price: ProductPrice.optional(),
  priceWithheld: PriceWithheld.optional(),
  isNew: z.boolean(),
  bundle: ProductBundle.nullable().optional(),
  offerCount: z.number().int().nonnegative(),
  /**
   * Ruling 408: a bestseller in its item group, and back in the catalogue in the last 7 days
   * ("Back in stock"). Never a rank, a count or a date. An older API sends neither: false.
   */
  isBestseller: z.boolean().default(false),
  isBack: z.boolean().default(false),
  /**
   * Amazon parity (Ruling 424): the item's key specs as one short line under the title ("Core 3 ·
   * 8 GB · 512 GB · 15.6\"", "190 L · DC · 3 Star · Single door"), from the stored specs (Ruling 415);
   * null when none were read. An older API sends none: null.
   */
  specLine: z.string().max(120).nullable().default(null),
  /**
   * Ruling 433 (review point 30): the item's category (its own, else its group's), so a "Price on
   * request" card can call that category's team line. An older API sends none: absent.
   */
  category: CategoryCode.optional(),
  /**
   * Review P1 point 25: on a Bought before card only, the firm's last invoice of this item (its
   * date) and the units invoiced that day, from the firm's own synced invoices; `units` null when
   * the invoice's lines are not synced. Absent everywhere else and from an older API.
   */
  lastBought: z
    .object({ on: isoDate, units: z.number().int().positive().nullable() })
    .nullable()
    .optional(),
});
export type ProductCard = z.infer<typeof ProductCard>;

/**
 * A live brand offer on a product page (Ruling 344): the card and the benefit lines that cover
 * this product, brand-stated fields only. An older API sent no lines (empty).
 */
export const ProductOffer = OfferCard.extend({
  lines: z.array(OfferBenefit).max(OFFER_LIMITS.lines).default([]),
});
export type ProductOffer = z.infer<typeof ProductOffer>;

/**
 * Specs are the listed fields (decision 105) plus, since Ruling 415, the key specs read from the
 * SAP item name (`specs`, chips under the title; absent or empty when nothing was read or from an older
 * API).
 */
/** A GST rate in per cent as SAP bills it (18, 12, 5, 28; 0 is never sent). */
export const GstPct = z.number().positive().max(100);

/**
 * HP product content on a product page (detail only, never the list): what HP says about the
 * item, shown beside our own name, price, stock and warranty, never instead of them. Pictures and
 * documents are links on HP's own hosts (the worker's HP_CONTENT_HOSTS allow-list). HP's warranty
 * wording is not sent. `companions` are our own catalogue products ("Goes well with"), recommended
 * ones first, priced as every card.
 */
export const ProductHp = z.object({
  sku: z.string().max(20),
  name: z.string().max(200),
  overview: z.string().max(1000).optional(),
  ksps: z
    .array(z.object({ headline: z.string().max(80), description: z.string().max(240).optional() }))
    .max(HP_LIMITS.ksps)
    .default([]),
  keySpecs: z
    .array(z.object({ name: z.string().max(140), value: z.string().max(140) }))
    .max(HP_LIMITS.keySpecs)
    .default([]),
  specGroups: z
    .array(
      z.object({
        group: z.string().max(140),
        items: z
          .array(z.object({ name: z.string().max(140), value: z.string().max(500) }))
          .max(HP_LIMITS.specItems),
      }),
    )
    .max(HP_LIMITS.specGroups)
    .default([]),
  inTheBox: z.string().max(400).optional(),
  /** HP's extra pictures (https links on HP hosts), after our own photo. */
  pictures: z
    .array(z.object({ url: z.string().max(2000), view: z.string().max(60).optional() }))
    .max(HP_LIMITS.gallery + 1)
    .default([]),
  documents: z
    .array(
      z.object({ type: z.string().max(60), title: z.string().max(200), url: z.string().max(2000) }),
    )
    .max(HP_LIMITS.documents)
    .default([]),
  videos: z
    .array(z.object({ category: z.string().max(60), url: z.string().max(2000) }))
    .max(HP_LIMITS.videos)
    .default([]),
  companions: z.array(ProductCard).max(6).default([]),
});
export type ProductHp = z.infer<typeof ProductHp>;

export const Product = ProductCard.extend({
  partNo: z.string().nullable(),
  warranty: z.string().nullable(),
  category: CategoryCode,
  group: z.object({ slug: CatalogueSlug, name: z.string() }),
  photos: z.array(PhotoRef).max(6),
  /** The live brand offers covering this product, ending soonest first (decision 124). */
  offers: z.array(ProductOffer).max(OFFER_LIMITS.product),
  /**
   * "Frequently bought together" (owner 23-11-2026): 2 or 3 products dealers usually buy with this
   * one, from real GroNext invoices (affinity.ts), or none. The same cards as every rail, so a
   * price only for price roles. An older API sends none (absent: no section).
   */
  boughtTogether: z.array(ProductCard).max(3).optional(),
  /** Ruling 415: key specs read from the item name, as labelled chips. */
  specs: z.array(SpecChip).max(8).optional(),
  /** Ruling 418: the brand's slug, for "Visit the HP store" (absent from an older API). */
  brandSlug: CatalogueSlug.optional(),
  /**
   * Review P1 point 39: the GST rate (per cent) on the firm's latest invoice of this item, the
   * rate SAP billed; price roles only. Null (or absent from an older API) when the firm was never
   * invoiced for it: the page then says only "incl. GST".
   */
  gstPct: GstPct.nullable().optional(),
  /** HP product content; absent when the item has none (and from an older API). */
  hp: ProductHp.optional(),
});
export type Product = z.infer<typeof Product>;

/**
 * `GET /v1/catalogue/gst-rates?ids=…` (review P1 point 39): for up to 50 products, the GST rate on
 * the firm's latest invoice of each (price roles only). A product the firm was never invoiced for
 * is left out. The cart and the review split their totals with these, and only when every priced
 * line has one.
 */
export const GST_RATE_IDS_MAX = 50;
export const GstRates = z.object({
  items: z.array(z.object({ productId: z.uuid(), gstPct: GstPct })).max(GST_RATE_IDS_MAX),
});
export type GstRates = z.infer<typeof GstRates>;
export const GstRatesResponse = withAsOf(GstRates);
export type GstRatesResponse = z.infer<typeof GstRatesResponse>;
export const ProductResponse = withAsOf(Product);
export type ProductResponse = z.infer<typeof ProductResponse>;

/**
 * `GET /v1/catalogue/products/:id/similar` (Ruling 415): up to SIMILAR_MAX cards of the same
 * item group that match the product on its must-match specs (`basis: 'specs'`), or, when its
 * specs cannot be read, of a similar price (`basis: 'group'`, lower confidence). `why` is the
 * card's own key specs ("Core i5 · 16 GB · 512 GB · 15.6\""). Prices follow the card rules (102):
 * the price only ranks, and only price roles' cards carry one. Fewer than SIMILAR_MIN: no items.
 */
export const SimilarProduct = ProductCard.extend({
  why: z.string().max(120).nullable().default(null),
});
export type SimilarProduct = z.infer<typeof SimilarProduct>;
export const SimilarResponse = withAsOf(
  z.object({
    basis: z.enum(['specs', 'group']),
    items: z.array(SimilarProduct).max(SIMILAR_MAX),
  }),
);
export type SimilarResponse = z.infer<typeof SimilarResponse>;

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
    /** Live brand offers, ending soonest first (decision 124); empty = no rail. */
    offers: z.array(OfferCard).max(OFFER_LIMITS.rail),
    /**
     * Products with a live bundle (decision 122); empty = no rail. Ruling 445: absent while
     * bundles are off.
     */
    bundles: z.array(ProductCard).max(20).optional(),
  }),
);
export type CatalogueHome = z.infer<typeof CatalogueHome>;

/**
 * Sort allow-list (decision 108). `price_asc` / `price_desc` are for price roles only (the API
 * refuses them otherwise). Ruling 413: `bestseller` (Ruling 408's bestsellers first, by their rank
 * in their item group; never a quantity) and `offers` (products a live brand offer covers first),
 * for every role. No sort by stock or availability.
 */
export const ProductSort = z.enum([
  'relevance',
  'newest',
  'name',
  'price_asc',
  'price_desc',
  'bestseller',
  'offers',
]);
export type ProductSort = z.infer<typeof ProductSort>;

/** Ruling 342: one slug or up to 10, comma separated ("hp,asus"); any of them matches. */
export const SlugList = z.string().regex(/^[a-z0-9-]{1,60}(,[a-z0-9-]{1,60}){0,9}$/);

/** A price bound in whole rupees as a query string carries it: 1 to 99,99,99,999. */
export const PriceBound = z.string().regex(/^[1-9]\d{0,8}$/);

export const ProductsQuery = z.strictObject({
  q: z.string().max(120).optional(),
  category: CategoryCode.optional(),
  /** Item groups (Ruling 342: one or several). */
  group: SlugList.optional(),
  /** Brands (Ruling 342: one or several). */
  brand: SlugList.optional(),
  sort: ProductSort.optional(),
  cursor: z.string().max(200).optional(),
  /** Products a live brand offer covers (decision 124). */
  offer: z.uuid().optional(),
  /** Only products with a live bundle, or covered by any live offer. */
  has: z.enum(['bundle', 'offer']).optional(),
  /**
   * Ruling 342: the list filters. Price range in whole rupees, GST-inclusive, for
   * `catalogue.price` roles only (the API refuses it otherwise, and while prices are withheld);
   * a price filter leaves out price-on-request items. `new=1`: new launches only (decision 109).
   */
  minPrice: PriceBound.optional(),
  maxPrice: PriceBound.optional(),
  new: z.literal('1').optional(),
  /** Ruling 408: `best=1`: bestsellers only. */
  best: z.literal('1').optional(),
  /**
   * Ruling 395: `exact=1` searches the words as typed, without plurals, synonyms or a typo
   * correction ("Search instead for ...").
   */
  exact: z.literal('1').optional(),
  /**
   * Review P1 point 18: `suggest=1` is the search box's products while typing ("hp lap"): the
   * same read, but the words are not a search the person made, so no search event, no search
   * history line and no missed-search count. Older apps never send it.
   */
  suggest: z.literal('1').optional(),
});
export type ProductsQuery = z.infer<typeof ProductsQuery>;

/** Filters a price role may use and others may not (Ruling 342). */
export const PRICE_FILTER_KEYS = ['minPrice', 'maxPrice'] as const;

/** Items per list page (decision 103; kept by Ruling 114). */
export const CATALOGUE_PAGE = 25;

export const ProductsResponse = withAsOf(
  z.object({
    items: z.array(ProductCard).max(CATALOGUE_PAGE),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    /**
     * Counts for the filter panel (Ruling 342). Each facet counts the current filter without its
     * own part (brands ignore the brand filter, groups the group filter, categories the
     * category and group filters), so picking one more value never empties the panel. There is
     * no stock or availability facet (decision 104) and no price facet.
     */
    facets: z.object({
      brands: z.array(
        z.object({ slug: CatalogueSlug, name: z.string(), count: z.number().int().nonnegative() }),
      ),
      categories: z
        .array(z.object({ code: CategoryCode, count: z.number().int().nonnegative() }))
        .default([]),
      groups: z
        .array(
          z.object({
            slug: CatalogueSlug,
            name: z.string(),
            count: z.number().int().nonnegative(),
          }),
        )
        .default([]),
    }),
    /**
     * Ruling 395: set when the search did more than match the words as typed: `corrected` (a
     * typo, nothing matched as typed) or `expanded` (a dealer word such as "fridge" also
     * searched its item group). The UI says "Showing results for <showing>" with "Search
     * instead for <original>" (that link sends `exact=1`).
     */
    searchFix: z
      .object({
        kind: z.enum(['corrected', 'expanded']),
        showing: z.string().max(200),
        original: z.string().max(200),
      })
      .nullable()
      .optional(),
    /**
     * Ruling 424: the search names a brand (first page, no brand filter): its store, shown as
     * "Visit the HP Store" over the results; `exact` when the search is the brand alone.
     */
    store: BrandStoreHit.nullable().optional(),
  }),
);
export type ProductsResponse = z.infer<typeof ProductsResponse>;

/** "New launches" = items Sales Connect created in the last 60 days (decision 109). */
export const NEW_LAUNCH_DAYS = 60;

/**
 * Words the catalogue pages never show (decision 111): no ordering, stock, delivery, scheme,
 * MRP or discount wording, and no teaser for a module not built yet.
 */
export const BANNED_CATALOGUE_WORDS =
  /add to cart|buy now|order now|in stock|out of stock|available|delivery|scheme|mrp|% off|bought by|coming soon|launching soon|available soon|stay tuned/i;

/**
 * Plan 13 (Ruling 263): while ordering is on, the catalogue may say "Add to cart" and "Buy
 * again"; every other word of decision 111 stays banned ("Buy now" and "Order now" too: an order
 * is a request the salesperson approves, never an instant buy).
 */
export const BANNED_CATALOGUE_WORDS_ORDERING =
  /buy now|order now|in stock|out of stock|available|delivery|scheme|mrp|% off|bought by|coming soon|launching soon|available soon|stay tuned/i;

/** The banned-words check for the catalogue pages, by the ordering flag. */
export const catalogueBannedWords = (ordering: boolean): RegExp =>
  ordering ? BANNED_CATALOGUE_WORDS_ORDERING : BANNED_CATALOGUE_WORDS;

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
  /**
   * Ruling 281: optional in v1. The item's own category as Sales Connect's order intake judges
   * an order line (the group's own category, else the item's brand's; OTHER when none). When
   * present it decides whether the item is shown; an older feed falls back to the group's.
   */
  category: CategoryCode.optional(),
  /**
   * Feed v1.1: optional HP product content. Kept `unknown` here on purpose: the sync parses it
   * with `parseHp` (hp-content.ts), so a bad object drops only the item's HP part, not the run.
   */
  hp: z.unknown().optional(),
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
