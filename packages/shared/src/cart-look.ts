/**
 * The cart as Amazon's "Shopping Cart" (owner 27-11-2026, after Orders and Shop: the cart "stands
 * out" as empty) and Amazon's "Added to cart" sheet. Pure helpers shared by the web and the app.
 * Every figure comes from the cart and the catalogue the partner already sees: final prices incl.
 * GST only, never stock, NLC, credit, MRP or "% off".
 */
import type { Cart, CartLine } from './orders.js';
import type { ProductCard } from './catalogue.js';
import { mergePicks } from './orders-list.js';

/** "1 item" / "3 items": Amazon counts units ("Subtotal (2 items)"). */
export const itemsText = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`;

/** "Subtotal (3 items):" for a cart's units. */
export const subtotalLabel = (units: number): string => `Subtotal (${itemsText(units)}):`;

/** The most a carousel under the cart holds, and the side card / sheet's rows. */
export const CART_RAIL_MAX = 24;
export const CART_SIDE_MAX = 4;
export const ADDED_RECS_MAX = 6;

/** A line whose product is still offered (it has a product page, similar products …). */
export const listedLine = (l: CartLine): boolean => l.problem !== 'not_listed';

/** The products of the cart's listed lines, in cart order, each once (seeds for "related"). */
export function cartProductIds(cart: Pick<Cart, 'lines'> | null, max = 3): string[] {
  const out: string[] = [];
  for (const l of cart?.lines ?? []) {
    if (!listedLine(l) || out.includes(l.product.id)) continue;
    out.push(l.product.id);
    if (out.length >= max) break;
  }
  return out;
}

/** Every product in the cart or Saved for later: never suggested again under it. */
export function cartExclude(cart: Pick<Cart, 'lines' | 'saved'> | null): string[] {
  return [...(cart?.lines ?? []), ...(cart?.saved ?? [])].map((l) => l.product.id);
}

/**
 * "Customers who bought these also bought": the cart products' Frequently bought together cards
 * (from real GroNext invoices), merged in turn, none already in the cart.
 */
export function alsoBought(
  lists: readonly (readonly ProductCard[] | undefined)[],
  exclude: Iterable<string>,
  max = CART_SIDE_MAX,
): ProductCard[] {
  return mergePicks(
    lists.map((l) => l ?? []),
    exclude,
    max,
    false,
  );
}

/**
 * The words for "Recommended products with this laptop": an item group's name, lower case and
 * singular ("Laptops" -> "laptop", "Batteries" -> "battery", "Watches" -> "watch"). Null for a
 * blank name, so the title stays "Recommended products".
 */
export function groupSingular(name: string | null | undefined): string | null {
  const n = (name ?? '').trim().toLowerCase();
  if (n === '') return null;
  const words = n.split(/\s+/);
  const last = words[words.length - 1] ?? '';
  let one = last;
  if (/[^aeiou]ies$/.test(last)) one = `${last.slice(0, -3)}y`;
  else if (/(ches|shes|sses|xes|zes)$/.test(last)) one = last.slice(0, -2);
  else if (/[^s]s$/.test(last) && !/(us|is)$/.test(last)) one = last.slice(0, -1);
  words[words.length - 1] = one;
  return words.join(' ');
}

/** "Recommended products with this laptop", or "Recommended products". */
export function addedRecsTitle(groupName: string | null | undefined): string {
  const one = groupSingular(groupName);
  return one ? `Recommended products with this ${one}` : 'Recommended products';
}

/**
 * The added sheet's suggestions: what dealers buy with the product (Frequently bought together,
 * real invoices) first, then similar products; never the product itself or one already in the
 * cart.
 */
export function addedRecs(
  productId: string,
  boughtTogether: readonly ProductCard[] | undefined,
  similar: readonly ProductCard[] | undefined,
  inCart: Iterable<string> = [],
  max = ADDED_RECS_MAX,
): ProductCard[] {
  const exclude = new Set(inCart);
  exclude.add(productId);
  const firstAll = (boughtTogether ?? []).filter((p) => !exclude.has(p.id));
  const picked = firstAll.slice(0, max);
  return [
    ...picked,
    ...mergePicks(
      [similar ?? []],
      [...exclude, ...picked.map((p) => p.id)],
      max - picked.length,
      false,
    ),
  ];
}

/** The GST-inclusive figure a card shows, or null (no price role, withheld, on request). */
export const cardFigure = (c: ProductCard): string | null =>
  c.priceWithheld === undefined ? (c.price?.amountInclGst ?? null) : null;

// ------------------------------------------------ "Recommended products with this laptop", grouped

/** The most accessory groups the added sheet reads, and the rows each group shows. */
export const ADDED_GROUPS_MAX = 4;
export const ADDED_GROUP_ROWS = 2;

/**
 * Which item groups go with which (owner 27-11, Amazon's "Mouse (1)", "Bag (2)" …): for a product
 * whose group name matches `of`, the catalogue groups whose name or slug matches one of `with`, in
 * that order. Only groups the catalogue really holds are used (the facets), so a pattern for a
 * group GroNext does not sell is simply never shown. Never a protection plan or warranty pack.
 */
export const ACCESSORY_RULES: readonly { of: RegExp; with: readonly RegExp[] }[] = [
  {
    of: /laptop|notebook|chromebook|\baio\b|all.in.one|desktop|tablet/,
    with: [
      /mouse|mice/,
      /keyboard/,
      /\bbag|backpack|sleeve/,
      /monitor/,
      /head ?phone|head ?set|ear ?phone|earbud/,
      /speaker/,
      /web ?cam/,
      /pen ?drive|flash drive/,
      /hard ?dis[kc]|\bssd\b|external/,
      /adapter|charger/,
    ],
  },
  {
    of: /monitor/,
    with: [/keyboard/, /mouse|mice/, /speaker/, /web ?cam/, /hdmi|cable/],
  },
  { of: /printer/, with: [/toner|cartridge|\bink\b/, /paper/] },
  { of: /server/, with: [/\bups\b/, /rack/, /hard ?dis[kc]|\bssd\b/] },
  {
    of: /\btv\b|television/,
    with: [/wall ?mount|tv ?stand|bracket/, /sound ?bar|home theat|speaker/, /stabili[sz]er/],
  },
  { of: /\bac\b|a-c|air ?condition/, with: [/stabili[sz]er/, /stand|bracket/] },
  { of: /refrigerator|fridge|freezer/, with: [/stabili[sz]er/] },
  { of: /washing|washer|dryer/, with: [/stand|trolley/, /stabili[sz]er/] },
  { of: /dishwasher|microwave|oven/, with: [/stabili[sz]er/] },
];

/** A group never suggested as an accessory: plans and packs, not products. */
const NOT_ACCESSORY = /protect|warranty|extended|care ?pack|\bamc\b|insurance|install/;

export interface FacetGroup {
  slug: string;
  name: string;
  count: number;
}

/**
 * The catalogue groups that go with a product's group, in the rule's order, each once, never the
 * product's own group, only groups holding products; at most `max`.
 */
export function accessoryGroups(
  group: { slug: string; name: string } | null | undefined,
  facets: readonly FacetGroup[],
  max = ADDED_GROUPS_MAX,
): FacetGroup[] {
  if (!group) return [];
  const own = `${group.name} ${group.slug}`.toLowerCase();
  const rule = ACCESSORY_RULES.find((r) => r.of.test(own));
  if (!rule) return [];
  const out: FacetGroup[] = [];
  for (const re of rule.with) {
    for (const f of facets) {
      const text = `${f.name} ${f.slug}`.toLowerCase();
      if (f.slug === group.slug || f.count <= 0 || NOT_ACCESSORY.test(text)) continue;
      if (!re.test(text) || out.some((x) => x.slug === f.slug)) continue;
      out.push(f);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/** One heading and its rows in the added sheet. */
export interface RecGroup {
  key: string;
  title: string;
  /** How many the group holds (the heading's "(N)"). */
  count: number;
  items: ProductCard[];
  /** The list a "See more" opens (a group's slug), or null for the product page. */
  group: string | null;
}

/**
 * The added sheet's groups: the accessory groups that have products (at most 2 rows each, the
 * product and cart left out); when none has any, what dealers buy with it ("Often bought
 * together") and similar products under the product's own group name.
 */
export function addedRecGroups(input: {
  productId: string;
  group: { slug: string; name: string } | null | undefined;
  accessories: readonly { group: FacetGroup; items: readonly ProductCard[] }[];
  boughtTogether?: readonly ProductCard[];
  similar?: readonly ProductCard[];
  inCart?: Iterable<string>;
  rows?: number;
}): RecGroup[] {
  const rows = input.rows ?? ADDED_GROUP_ROWS;
  const seen = new Set(input.inCart ?? []);
  seen.add(input.productId);
  const take = (items: readonly ProductCard[]) => {
    const out: ProductCard[] = [];
    for (const p of items) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
      if (out.length >= rows) break;
    }
    return out;
  };
  const acc = input.accessories
    .map(({ group, items }) => ({
      key: group.slug,
      title: groupLabelOf(group.name),
      count: group.count,
      items: take(items),
      group: group.slug,
    }))
    .filter((g) => g.items.length > 0);
  if (acc.length > 0) return acc;
  const out: RecGroup[] = [];
  const bt = take(input.boughtTogether ?? []);
  if (bt.length > 0)
    out.push({
      key: 'together',
      title: 'Often bought together',
      count: bt.length,
      items: bt,
      group: null,
    });
  const simAll = (input.similar ?? []).filter((p) => !seen.has(p.id));
  const sim = take(simAll);
  if (sim.length > 0)
    out.push({
      key: 'similar',
      title: input.group ? groupLabelOf(input.group.name) : 'Similar products',
      count: simAll.length,
      items: sim,
      group: input.group?.slug ?? null,
    });
  return out;
}

/** "LED TV Smart (18%)" -> "LED TV Smart": the GST tag is not a name. */
const groupLabelOf = (name: string): string => name.replace(/\s*\(\d+%\)\s*$/, '').trim() || name;
