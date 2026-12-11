import { z } from 'zod';

/**
 * Product badges (Ruling 408, owner 23-11-2026; Amazon style): small labels at the top-left of a
 * product photo. Worked out here, without a UI, so the web, the app and the API say the same.
 *
 * - `offer`: a live brand offer covers the product (never a price or a saving).
 * - `bestseller`: in the top 10% of its item group by units invoiced in the last 30 days, bought
 *   by at least 3 different firms (the worker ranks; the API only reads the result).
 * - `new`: a new launch (decision 109: Sales Connect created it in the last 60 days).
 * - `back`: it came back into the catalogue (out of stock or hidden, then listed again) in the last
 *   7 days. Shown as "Back in stock"; never a figure, a range or any other stock word.
 * - `bundle`: GroNext sells it as a bundle (decision 122).
 */
export const ProductBadge = z.enum(['offer', 'bestseller', 'new', 'back', 'bundle']);
export type ProductBadge = z.infer<typeof ProductBadge>;

/**
 * Priority, highest first: a card shows the first CARD_BADGES_MAX of these (Ruling 408). Review
 * P0 point 5: a customer offer (the brand's, for the end customer) comes last; the first place is
 * kept for GroNext's own scheme later.
 */
export const BADGE_ORDER: readonly ProductBadge[] = [
  'bestseller',
  'new',
  'back',
  'bundle',
  'offer',
];

/**
 * Ruling 441 (owner 25-11-2026): one badge on a card (several stacked tags read as clutter); the
 * product page shows every one that applies.
 */
export const CARD_BADGES_MAX = 1;

/** The words on the badge. */
export const BADGE_LABEL: Readonly<Record<ProductBadge, string>> = {
  offer: 'Customer offer',
  bestseller: 'Bestseller',
  new: 'New',
  back: 'Back in stock',
  bundle: 'Bundle',
};

/** What a screen reader says for the badge (the badge list's accessible names). */
export const BADGE_A11Y: Readonly<Record<ProductBadge, string>> = {
  offer: 'Customer offer from the brand on this product',
  bestseller: 'Bestseller in its category',
  new: 'New launch',
  back: 'Back in stock',
  bundle: 'Sold as a bundle',
};

/** The card fields a badge is worked out from (a product card, a product or a list line). */
export interface BadgeFacts {
  offerCount: number;
  isBestseller?: boolean | undefined;
  isNew: boolean;
  isBack?: boolean | undefined;
  /** Absent while bundles are off (Ruling 445): no Bundle badge. */
  bundle?: unknown;
}

/** Every badge that applies, in priority order (the product page shows them all). */
export function productBadges(p: BadgeFacts): ProductBadge[] {
  const on: Record<ProductBadge, boolean> = {
    // Owner 11-12-2026: no "Customer offer" badge anywhere (cards, rows or the product page); the
    // offers show in the product page's open "Offers for your customer" section.
    offer: false,
    bestseller: p.isBestseller === true,
    new: p.isNew,
    back: p.isBack === true,
    bundle: p.bundle !== null && p.bundle !== undefined,
  };
  return BADGE_ORDER.filter((b) => on[b]);
}

/**
 * Owner 27-11-2026: no "Customer offer" badge on product cards (the product page still shows it).
 */
export const cardList = (list: readonly ProductBadge[]): ProductBadge[] =>
  list.filter((b) => b !== 'offer').slice(0, CARD_BADGES_MAX);

/** The badge on a card: the first by priority (Ruling 441), never the customer offer. */
export const cardBadges = (p: BadgeFacts): ProductBadge[] => cardList(productBadges(p));

/**
 * The bestseller rule (Ruling 408). Units invoiced over the last BESTSELLER.days days (SAP
 * invoices, live only, no internal transfer, no Replacement, no zero-price line); an item needs
 * BESTSELLER.minBuyers different firms so one big order cannot make a bestseller; then within
 * its item group the top BESTSELLER.share of the group's listed products (rounded up, at least 1)
 * by units, ties by firms then item code. Over BESTSELLER.staleDays days without a good run, no
 * product is a bestseller.
 */
export const BESTSELLER = { days: 30, share: 0.1, minBuyers: 3, staleDays: 2 } as const;

/** "Back in stock" lasts this many days after the product came back (Ruling 408). */
export const BACK_DAYS = 7;

/** One item's sales over the window, as the worker reads them from SAP. */
export interface ItemSales {
  code: string;
  units: number;
  buyers: number;
}

/**
 * The bestsellers among the listed products: item code -> rank within its group (1 = most
 * units). `groupOf` maps every listed product's code to its item group; sales of items not
 * listed are ignored, and so is any item under the buyer floor or with no units.
 */
export function rankBestsellers(
  sales: readonly ItemSales[],
  groupOf: ReadonlyMap<string, string>,
  rule: { share: number; minBuyers: number } = BESTSELLER,
): Map<string, number> {
  const size = new Map<string, number>();
  for (const g of groupOf.values()) size.set(g, (size.get(g) ?? 0) + 1);
  const byGroup = new Map<string, ItemSales[]>();
  for (const s of sales) {
    const g = groupOf.get(s.code);
    if (g === undefined || !(s.units > 0) || s.buyers < rule.minBuyers) continue;
    const list = byGroup.get(g) ?? [];
    list.push(s);
    byGroup.set(g, list);
  }
  const out = new Map<string, number>();
  for (const [g, list] of byGroup) {
    const slots = Math.max(1, Math.ceil((size.get(g) ?? 0) * rule.share - 1e-9));
    list
      .sort(
        (a, b) =>
          b.units - a.units ||
          b.buyers - a.buyers ||
          (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
      )
      .slice(0, slots)
      .forEach((s, i) => out.set(s.code, i + 1));
  }
  return out;
}
