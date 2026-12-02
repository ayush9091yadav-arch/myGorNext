import { z } from 'zod';
import { withAsOf } from './asof.js';
import { ProductBadge } from './badges.js';
import { CategoryCode, PriceWithheld, ProductPrice } from './catalogue.js';

/**
 * The Wish List (Ruling 400, owner 23-11-2026; Amazon's "Add to Wish List"). Kept on the server,
 * so the web and the phone show the same list. Each person has their own list in each firm,
 * exactly as the cart (Ruling 242): under the firm's RLS, and only ever the session person's
 * rows. Every role that browses the catalogue may keep one; only the roles that may order see
 * "Add to cart" on it, and only the price roles see a price (decision 102: no price key at all
 * for the others).
 *
 * A product that is no longer shown (hidden, or left out of the catalogue feed) stays on the
 * list as "Currently unavailable", with its name as it was when it was added and no price, photo
 * or product page. No stock figure or word is ever sent: `listed` says only whether the product
 * is in the catalogue now.
 */

/** Products on one person's Wish List in one firm. */
export const WISHLIST_MAX = 200;
/** Lines in one person's "Saved for later" (under the cart) in one firm. */
export const SAVED_MAX = 200;

/** The owner's words for a product no longer in the catalogue (Ruling 400). */
export const WISHLIST_UNLISTED_TEXT = 'Currently unavailable';

export const WishProduct = z.strictObject({
  /** The catalogue product; null when it is no longer listed (no product page to open). */
  id: z.uuid().nullable(),
  name: z.string().min(1).max(200),
  brand: z.string().max(100),
  model: z.string().nullable(),
  category: CategoryCode,
  photo: z.strictObject({ id: z.uuid() }).nullable(),
  /** Ruling 424: the key-spec line, as on a product card; null when none was read or unlisted. */
  specLine: z.string().max(120).nullable().default(null),
});
export type WishProduct = z.infer<typeof WishProduct>;

export const WishItem = z.strictObject({
  /** The list row (what "Remove" names). */
  id: z.uuid(),
  product: WishProduct,
  /** True while the product is in the catalogue; false: "Currently unavailable". */
  listed: z.boolean(),
  /** Price roles only, and only while listed (as a product card's `price`). */
  price: ProductPrice.optional(),
  priceWithheld: PriceWithheld.optional(),
  /**
   * Ruling 408: the product's badges, highest first (a card shows two), while listed; none
   * when not listed. An older API sends none.
   */
  badges: z.array(ProductBadge).max(5).default([]),
  addedAt: z.iso.datetime(),
});
export type WishItem = z.infer<typeof WishItem>;

export const Wishlist = z.strictObject({
  /** Newest first. */
  items: z.array(WishItem).max(WISHLIST_MAX),
});
export type Wishlist = z.infer<typeof Wishlist>;
export const WishlistResponse = withAsOf(Wishlist);
export type WishlistResponse = z.infer<typeof WishlistResponse>;

/** `POST /v1/wishlist`: adds the product (again: no change). */
export const WishlistAdd = z.strictObject({ productId: z.uuid() });
export type WishlistAdd = z.infer<typeof WishlistAdd>;

/** The words of a Wish List refusal (the web and the app show them). */
export function wishlistErrorText(code: string | undefined): string {
  switch (code) {
    case 'wishlist_full':
      return `Your Wish List holds at most ${WISHLIST_MAX} products. Remove some to add more.`;
    case 'not_found':
      return 'This product is no longer in the Shop.';
    default:
      return 'That did not go through. Try again.';
  }
}

/** The product ids on a list (for the hearts), listed products only. */
export function wishedIds(list: Wishlist | null | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  for (const i of list?.items ?? []) if (i.product.id !== null) out.add(i.product.id);
  return out;
}

/** The list row of a product, if it is on the list. */
export function wishRowOf(list: Wishlist | null | undefined, productId: string): WishItem | null {
  return list?.items.find((i) => i.product.id === productId) ?? null;
}
