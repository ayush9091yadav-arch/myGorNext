import { z } from 'zod';
import { fromPaise, toPaise } from './money.js';

/**
 * "Frequently bought together" (owner 23-11-2026; docs/affinity-contract.md). Two halves, as the
 * catalogue: the SC-2 affinity feed Sales Connect sends to the sync worker (strict everywhere, so
 * an unexpected key fails the whole run) and the pure pick the API makes for one product page.
 *
 * Sales Connect computes the pairs nightly from real SAP invoices (same invoice, or the same
 * customer within a few days; internal transfers, Replacement documents, cancelled documents and
 * zero-price lines left out) with lift and confidence above minimum support. The feed carries item
 * codes, group codes and the two ratios only: never a customer, a basket count or a stock figure.
 */

const FeedCode = z.string().min(1).max(64);
/** A ratio rounded to at most 4 decimals by Sales Connect. */
const Confidence = z.number().min(0).max(1);
const Lift = z.number().min(0).max(1_000_000);

const Partner = z.strictObject({ code: FeedCode, confidence: Confidence, lift: Lift });

export const AFFINITY_LIMITS = {
  items: 20_000,
  itemWith: 8,
  groups: 2_000,
  groupWith: 5,
  groupTop: 2_000,
  groupTopItems: 10,
} as const;

export const AffinityFeed = z.strictObject({
  v: z.literal(1),
  kind: z.literal('affinity'),
  generatedAt: z.iso.datetime(),
  /** When the nightly job last computed the pairs; null = never (all arrays empty). */
  computedAt: z.iso.datetime().nullable(),
  items: z
    .array(
      z.strictObject({
        code: FeedCode,
        with: z.array(Partner).min(1).max(AFFINITY_LIMITS.itemWith),
      }),
    )
    .max(AFFINITY_LIMITS.items),
  groups: z
    .array(
      z.strictObject({
        code: FeedCode,
        with: z.array(Partner).min(1).max(AFFINITY_LIMITS.groupWith),
      }),
    )
    .max(AFFINITY_LIMITS.groups),
  groupTop: z
    .array(
      z.strictObject({
        code: FeedCode,
        items: z.array(FeedCode).min(1).max(AFFINITY_LIMITS.groupTopItems),
      }),
    )
    .max(AFFINITY_LIMITS.groupTop),
});
export type AffinityFeed = z.infer<typeof AffinityFeed>;

// ---------------------------------------------------------------- the pick for one product

/** The section shows 2 or 3 products besides the one on the page, or nothing. */
export const BOUGHT_TOGETHER_MAX = 3;
export const BOUGHT_TOGETHER_MIN = 2;

/** A product shown in the catalogue (so listed, visible and, per Ruling 340, in stock). */
export interface FbtCatalogueItem {
  /** Its item group code (the feed's group code). */
  group: string;
  /** False for price on request (NLC 0): it cannot be added to the cart, so is never suggested. */
  priced: boolean;
}

export interface BoughtTogetherInput {
  product: { code: string; group: string };
  /** The product's item-level partners, best first (the feed's order). */
  itemPairs: readonly string[];
  /** The product's group's partner groups, best first. */
  groupPairs: readonly string[];
  /** Per group, its most bought items, best first. */
  groupTop: ReadonlyMap<string, readonly string[]>;
  /** The catalogue items the candidates may come from, by code. */
  catalogue: ReadonlyMap<string, FbtCatalogueItem>;
  /** The add-on codes of the product's live bundle (they come with it already). */
  addOns: ReadonlySet<string>;
}

/**
 * Up to 3 item codes to show with the product, or [] when fewer than 2 qualify. Item-level
 * partners first, then the group fallback (the partner groups in order, each group's most bought
 * catalogue items). A candidate must be in the catalogue with a price, not the product itself,
 * not one of its bundle's add-ons, and not of the product's own group (another laptop is not
 * "bought with" a laptop). At most one per item group, unless a second of a group is the only way
 * to reach 2.
 */
export function pickBoughtTogether(input: BoughtTogetherInput): string[] {
  const { product, catalogue, addOns } = input;
  const ok = (code: string): boolean => {
    const item = catalogue.get(code);
    return (
      item !== undefined &&
      item.priced &&
      code !== product.code &&
      !addOns.has(code) &&
      item.group !== product.group
    );
  };
  const ordered: string[] = [...input.itemPairs];
  for (const g of input.groupPairs) {
    if (g === product.group) continue;
    ordered.push(...(input.groupTop.get(g) ?? []));
  }
  const picked: string[] = [];
  const groups = new Set<string>();
  for (const code of ordered) {
    if (picked.length >= BOUGHT_TOGETHER_MAX) break;
    if (!ok(code) || picked.includes(code)) continue;
    const g = catalogue.get(code)!.group;
    if (groups.has(g)) continue;
    groups.add(g);
    picked.push(code);
  }
  if (picked.length < BOUGHT_TOGETHER_MIN)
    for (const code of ordered) {
      if (picked.length >= BOUGHT_TOGETHER_MIN) break;
      if (ok(code) && !picked.includes(code)) picked.push(code);
    }
  return picked.length >= BOUGHT_TOGETHER_MIN ? picked : [];
}

// ---------------------------------------------------------------- the section's footer

/** One product in the section: its id and its GST-inclusive figure, null when none is shown. */
export interface BoughtTogetherEntry {
  id: string;
  amount: string | null;
}

/**
 * What the "Add ... to cart" button adds (the ticked products that show a figure, in order), its
 * words and the total of those figures (null when nothing is ticked). A product with no figure
 * (price on request, or a role that sees no price) is never added.
 */
export function boughtTogetherSelection(
  entries: readonly BoughtTogetherEntry[],
  ticked: ReadonlySet<string>,
): { ids: string[]; label: string; total: string | null } {
  const addable = entries.filter((x) => x.amount !== null);
  const picked = addable.filter((x) => ticked.has(x.id));
  const ids = picked.map((x) => x.id);
  const total =
    picked.length === 0 ? null : fromPaise(picked.reduce((s, x) => s + toPaise(x.amount!), 0n));
  let label = 'Add to cart';
  if (picked.length >= 2)
    label =
      picked.length < addable.length
        ? 'Add selected to cart'
        : picked.length === 2
          ? 'Add both to cart'
          : `Add all ${picked.length} to cart`;
  return { ids, label, total };
}
