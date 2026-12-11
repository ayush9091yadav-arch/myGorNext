import type { CatalogueHome, CategoryCode, ProductCard } from './catalogue.js';
import type { ListQuery } from './catalogue-view.js';
import { brandLogo } from './brand-kit.js';
import { tileName } from './home-look.js';
import { boughtName } from './home-hero.js';
import { modelText } from './product-page.js';

/**
 * Ruling 394 (owner 23-11-2026: "what about 3 in a row for items? Ours is 2 and looks big"):
 * the Shop menu as Amazon's app menu, worked out without a UI. A left rail of sections (Top
 * picks, each category, Brands, Customer offers), each with a real product photo, and beside it
 * the section's tiles three to a row. Real data only: the Home read, the list of all products
 * and the list of products with customer offers. No stock, no figure on a tile.
 */

type HomeData = CatalogueHome['data'];

/** The menu's sections: Top picks, a category, Brands, Customer offers. */
export type MenuSection = 'top' | 'brands' | 'offers' | CategoryCode;

export interface MenuEntry {
  id: MenuSection;
  label: string;
  /** A real product photo for the rail; null shows the section's glyph. */
  photo: string | null;
}

export interface Count {
  slug: string;
  name: string;
  count: number;
}

/** One 3-per-row tile: a photo (or a name in the square) and a 2-line label; opens a list. */
export interface MenuTile {
  key: string;
  label: string;
  photo: string | null;
  /** The list it opens, `product` for a product tile, `brand` for a brand's store (Ruling 418). */
  open: { list: ListQuery } | { product: string } | { bought: true } | { brand: string };
  /** Spoken with the label: "42 products". */
  a11y?: string;
  /** Ruling 423: a brand tile's logo (its kit's key) in place of a product photo. */
  logo?: string;
  /** M10 (UX review 09-12-2026): a product tile's model code, under its name. */
  model?: string;
}

export interface MenuBlock {
  id: string;
  title: string;
  tiles: MenuTile[];
  /** "See all" under the heading. */
  more?: { list: ListQuery } | { bought: true } | { offers: true };
}

const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/** Tiles of a 3-per-row block: whole rows where there are more than three (Amazon's look). */
export const TOP_TILES = 9;
/** Product tiles in a Top picks block. */
export const TOP_PRODUCTS = 6;
/** Brand tiles in the Brands section. */
export const BRAND_TILES = 30;

const byCount = <T extends Count>(xs: readonly T[]): T[] =>
  [...xs]
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

/** The photo of a category: its biggest item group's that has one. */
const categoryPhoto = (c: HomeData['categories'][number]): string | null =>
  byCount(c.groups).find((g) => g.photo)?.photo?.id ?? null;

/** Every item group of the Home read by slug, with its category and photo. */
function groupIndex(home: HomeData) {
  const out = new Map<string, { category: CategoryCode; photo: string | null }>();
  for (const c of home.categories)
    for (const g of c.groups) out.set(g.slug, { category: c.code, photo: g.photo?.id ?? null });
  return out;
}

/**
 * The rail, in Amazon's order: Top picks (while the Home read has groups or products), every
 * category, Brands (while the list of all products has brands), Customer offers (while some
 * product has one, or there is a live brand offer: brand offers are always shown). A category
 * shows its biggest group's photo; Top picks, Brands and Customer offers show their own icon
 * (owner 24-11: one product never stands for every brand or every offer, e.g. a geyser for
 * Brands).
 */
export function menuEntries(
  home: HomeData,
  extra: { all?: readonly ProductCard[]; brands: number; offered?: readonly ProductCard[] },
): MenuEntry[] {
  const top = topPicks(home);
  const entries: MenuEntry[] = [];
  if (top.length > 0)
    entries.push({
      id: 'top',
      label: 'Top picks',
      photo: null,
    });
  for (const c of home.categories)
    entries.push({ id: c.code, label: c.name, photo: categoryPhoto(c) });
  if (extra.brands > 0) entries.push({ id: 'brands', label: 'Brands', photo: null });
  if ((extra.offered && extra.offered.length > 0) || home.offers.length > 0)
    entries.push({
      id: 'offers',
      label: 'Customer offers',
      photo: null,
    });
  return entries;
}

/** The section open first: the asked one when the rail has it, else the rail's first. */
export function pickSection(
  entries: readonly MenuEntry[],
  asked: MenuSection | undefined,
): MenuSection | undefined {
  return entries.find((e) => e.id === asked)?.id ?? entries[0]?.id;
}

const productTile = (p: ProductCard): MenuTile => {
  // M10: dealers order by model; the code tells apart tiles whose names read the same
  const model = modelText(p.model);
  return {
    key: `p-${p.id}`,
    label: p.name,
    photo: p.photo?.id ?? null,
    open: { product: p.id },
    ...(model !== null && { model, a11y: `model ${model}` }),
  };
};

/**
 * Top picks from what the data holds (there is no order count in the catalogue): the biggest
 * item groups across the categories ("Popular types"), the newest launches, the firm's own
 * "Bought before" (from its invoices) and bundles. A block with nothing is left out.
 */
export function topPicks(home: HomeData, mayOrder = true): MenuBlock[] {
  // owner 02-12-2026: a type whose products sit in two categories (Cooler: CE and SDA) is one
  // tile, not two of the same name; its count is the sum, its photo the bigger part's, and it
  // opens the whole type. The SAP GST-rate suffix is dropped ("LED TV Smart (18%)", Ruling 428).
  type Part = CatalogueHome['data']['categories'][number]['groups'][number] & {
    category?: CategoryCode;
  };
  const bySlug = new Map<string, Part>();
  for (const c of home.categories)
    for (const g of c.groups) {
      if (g.count <= 0) continue;
      const had = bySlug.get(g.slug);
      if (!had) bySlug.set(g.slug, { ...g, category: c.code });
      else
        bySlug.set(g.slug, {
          ...(g.count > had.count ? g : had),
          count: had.count + g.count,
          category: undefined,
        });
    }
  const groups = [...bySlug.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, TOP_TILES);
  const blocks: MenuBlock[] = [
    {
      id: 'popular',
      title: 'Popular types',
      tiles: groups.map((g) => ({
        key: `g-${g.category ?? 'all'}-${g.slug}`,
        label: tileName(g.name),
        photo: g.photo?.id ?? null,
        open: { list: g.category ? { category: g.category, group: g.slug } : { group: g.slug } },
        a11y: productsText(g.count),
      })),
    },
    {
      id: 'new',
      title: 'New arrivals',
      tiles: home.newLaunches.slice(0, TOP_PRODUCTS).map(productTile),
      more: { list: { new: '1' } },
    },
    {
      id: 'bought',
      // M5, L2 (UX review 09-12-2026): "Buy again" for a person who may order
      title: boughtName(mayOrder),
      tiles: home.boughtBefore.slice(0, TOP_PRODUCTS).map(productTile),
      more: { bought: true },
    },
    {
      id: 'bundles',
      title: 'Bundles',
      tiles: (home.bundles ?? []).slice(0, TOP_PRODUCTS).map(productTile),
      more: { list: { has: 'bundle' } },
    },
  ];
  return blocks.filter((b) => b.tiles.length > 0);
}

/**
 * A brand's tile photo: a real product photo of the brand from the products already read (the
 * brand's newest, as the reads come newest first). Never a logo (decision 105); none, the name.
 */
export function brandPhotos(
  brands: readonly Count[],
  cards: readonly ProductCard[],
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const b of brands) {
    const name = b.name.toLowerCase();
    out[b.slug] = cards.find((p) => p.photo && p.brand.toLowerCase() === name)?.photo?.id ?? null;
  }
  return out;
}

/** Brands A to Z (review P0 points 21, 27: a generic list never ranks brands). */
const aToZ = <T extends Count>(xs: readonly T[]): T[] =>
  [...xs]
    .filter((x) => x.count > 0)
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.slug.localeCompare(b.slug),
    );

/**
 * Brand tiles, A to Z (review P0 points 21, 27; was most products first). Ruling 418: Shop's own "Shop by brand" tile opens the brand's
 * store; inside a filter (a category landing, "Customer offers") it keeps opening that list
 * narrowed to the brand.
 */
export function brandTiles(
  brands: readonly Count[],
  cards: readonly ProductCard[],
  within: ListQuery = {},
  n = BRAND_TILES,
): MenuTile[] {
  const list = aToZ(brands).slice(0, n);
  const photos = brandPhotos(list, cards);
  return list.map((b) => ({
    key: `b-${b.slug}`,
    label: b.name,
    photo: photos[b.slug] ?? null,
    open:
      Object.keys(within).length === 0 ? { brand: b.slug } : { list: { ...within, brand: b.slug } },
    a11y: productsText(b.count),
    ...(brandLogo(b.slug) === null ? {} : { logo: brandLogo(b.slug)!.key }),
  }));
}

/** Item-group tiles from a list's group facet, with the Home read's group photos. */
export function groupTiles(
  home: HomeData,
  groups: readonly Count[],
  within: ListQuery = {},
): MenuTile[] {
  const idx = groupIndex(home);
  return byCount(groups).map((g) => ({
    key: `g-${g.slug}`,
    label: g.name,
    photo: idx.get(g.slug)?.photo ?? null,
    open: { list: { ...within, group: g.slug } },
    a11y: productsText(g.count),
  }));
}

/** A category's "Shop by type" tiles (every item group, as the Home read lists them). */
export function categoryTiles(c: HomeData['categories'][number]): MenuTile[] {
  return c.groups
    .filter((g) => g.count > 0)
    .map((g) => ({
      key: `g-${c.code}-${g.slug}`,
      label: g.name,
      photo: g.photo?.id ?? null,
      open: { list: { category: c.code, group: g.slug } },
      a11y: productsText(g.count),
    }));
}

/**
 * Customer offers: "By type" and "By brand" from the facets of the list of products with a
 * customer offer (`has=offer`), each tile opening that list narrowed to the group or brand.
 */
export function offerBlocks(
  home: HomeData,
  offered: {
    items: readonly ProductCard[];
    facets: { groups: readonly Count[]; brands: readonly Count[] };
  },
): MenuBlock[] {
  const blocks: MenuBlock[] = [
    {
      id: 'offer-types',
      title: 'By type',
      tiles: groupTiles(home, offered.facets.groups, { has: 'offer' }),
      more: { list: { has: 'offer' } },
    },
    {
      id: 'offer-brands',
      title: 'By brand',
      tiles: brandTiles(offered.facets.brands, offered.items, { has: 'offer' }),
    },
  ];
  return blocks.filter((b) => b.tiles.length > 0);
}

// ---- layout maths ----

/** Phone tiles: three to a row (Amazon's menu), photo in a light square of 72 to 84 px. */
export const PHONE_COLUMNS = 3;
export const TILE_GAP = 10;
export const TILE_PHOTO_MAX = 84;

/**
 * A row of `columns` tiles in `width` px with `gap` between them: each tile's width (whole px,
 * so the row never wraps early) and its photo's size (the tile's width, kept to 72–84 px; a
 * narrower tile takes its own width).
 */
export function tileGrid(
  width: number,
  columns = PHONE_COLUMNS,
  gap = TILE_GAP,
): { columns: number; tile: number; photo: number } {
  const cols = Math.max(1, Math.floor(columns));
  const tile = Math.max(0, Math.floor((width - gap * (cols - 1)) / cols));
  const photo = Math.min(tile, TILE_PHOTO_MAX);
  return { columns: cols, tile, photo };
}

/** The phone menu's left rail, Amazon's width. */
export const MENU_RAIL = 96;

/** The tile pane's inner width beside the rail: the screen less the rail and the pane's padding. */
export const paneWidth = (screen: number, padding = 12): number =>
  Math.max(0, screen - MENU_RAIL - padding * 2);

/**
 * A product rail's card width so about 2.5 cards show and the half card says it scrolls: the
 * screen less the sheet's side padding (left only: the rail runs to the edge) and the gaps.
 */
export function railCardWidth(screen: number, visible = 2.5, padding = 16, gap = 10): number {
  const w = (screen - padding - gap * Math.floor(visible)) / visible;
  return Math.max(112, Math.floor(w));
}

/**
 * Home rows (owner 11-12-2026, "the row is overflowing"): a sideways row runs inside its white
 * card, from the card's inner inset to its edge, with `full` whole cards and a clean `peek` of
 * the next one (never a half-cut word line). `row` is the card's own width.
 */
export function peekCardWidth(
  row: number,
  full: number,
  { inset = 10, gap = 10, peek = 24 }: { inset?: number; gap?: number; peek?: number } = {},
): number {
  const n = Math.max(1, Math.floor(full));
  return Math.max(112, Math.floor((row - inset - gap * n - peek) / n));
}
