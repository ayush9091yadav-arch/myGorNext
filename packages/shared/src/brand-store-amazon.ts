import type { BrandStore } from './brand-store.js';
import { brandCountLineShort, productsText } from './brand-store.js';
import {
  sectionInGroup,
  showcaseQuery,
  type ArtImage,
  type ShowcaseSlide,
} from './brand-showcase.js';
import type { ListQuery } from './catalogue-view.js';
import type { LetterCard } from './letters.js';

/**
 * Brand store v3 (owner 27-11-2026, "brand page can you make like amazon????"): the parts of
 * amazon.in/stores/HP the web and the phone draw the same way, from real data only:
 * - the hero's big words (Amazon's "Collaborate without limits"): the showcase slide's own
 *   headline and its real count line, never a slogan we made up;
 * - the store tabs' drop-down lists (Amazon's "Laptops ▾"): the group's whole list, then the
 *   lines and Gaming inside it, each with its real count;
 * - the picture mosaic: the brand's bundled art slides (Ruling 423), big and small tiles;
 * - the GroNext scheme spot: GroNext's own scheme letters (never a brand's consumer offer) take
 *   the place right under the hero.
 */

/** Model words for a count: "1 model", "27 models". */
const models = (n: number): string => `${n} ${n === 1 ? 'model' : 'models'}`;

/** The slide the hero uses when the store has no picture of its own: "Shop <Brand>" first. */
export function storeHeroSlide(d: Pick<BrandStore, 'showcase'>): ShowcaseSlide | null {
  const withArt = d.showcase.slides.filter((s) => s.image !== null);
  return withArt.find((s) => s.target.type === 'all') ?? withArt[0] ?? null;
}

/**
 * The hero's big words and the line under them: the "Shop <Brand>" slide's (its sub is the real
 * count line), else "Shop <Brand>" and the short count line ("34 products · 3 categories").
 */
export function storeHeroText(d: Pick<BrandStore, 'brand' | 'groups' | 'showcase'>): {
  headline: string;
  sub: string;
} {
  const all = d.showcase.slides.find((s) => s.target.type === 'all');
  return {
    headline: all?.headline ?? `Shop ${d.brand.name}`,
    sub: all?.sub ?? brandCountLineShort(d),
  };
}

/** A link in a store tab's drop-down list. */
export interface StoreMenuLink {
  key: string;
  label: string;
  /** "27 models". */
  count: string;
  query: ListQuery;
}

/**
 * A group tab's drop-down list (a computer): "All laptops" with its count, then each line and
 * Gaming that holds the group (HP OMEN, HP Victus, Gaming), most models first. Empty when the
 * group has nothing but its own list (no drop-down then).
 */
export function storeTabMenu(
  d: Pick<BrandStore, 'brand' | 'groups' | 'showcase'>,
  group: string,
): StoreMenuLink[] {
  const g = d.groups.find((x) => x.slug === group);
  if (!g) return [];
  const inside = d.showcase.sections
    .filter((s) => s.kind !== 'category' && s.total > 0 && sectionInGroup(s, group))
    .sort((a, b) => b.total - a.total)
    .map((s) => ({
      key: s.key,
      label: s.title,
      count: models(s.total),
      query: showcaseQuery(d.brand.slug, s.target),
    }));
  if (inside.length === 0) return [];
  // the category range's plural title ("Laptops") where there is one, else the group's name
  const own = d.showcase.sections.find(
    (s) => s.kind === 'category' && s.groups.length === 1 && s.groups[0] === group,
  );
  return [
    {
      key: `all-${g.slug}`,
      label: `All ${(own?.title ?? g.name).toLowerCase()}`,
      count: productsText(g.count),
      query: { brand: d.brand.slug, group: g.slug },
    },
    ...inside,
  ];
}

/** A picture tile of the store's mosaic. */
export interface MosaicTile {
  key: string;
  headline: string;
  sub: string | null;
  image: ArtImage;
  query: ListQuery;
}

/** The mosaic shows at most this many pictures. */
export const STORE_MOSAIC_MAX = 4;

/**
 * Amazon's mixed-size picture mosaic ("Enhance your gaming life", "Go Beyond"): the brand's art
 * slides with a picture, each opening its own list. `skip` leaves out the slide the hero already
 * shows.
 */
export function storeMosaic(
  d: Pick<BrandStore, 'brand' | 'showcase'>,
  skip: string | null = null,
): MosaicTile[] {
  return d.showcase.slides
    .filter((s): s is ShowcaseSlide & { image: ArtImage } => s.image !== null && s.id !== skip)
    .slice(0, STORE_MOSAIC_MAX)
    .map((s) => ({
      key: s.id,
      headline: s.headline,
      sub: s.sub,
      image: s.image,
      query: showcaseQuery(d.brand.slug, s.target),
    }));
}

/**
 * The GroNext scheme spot (owner: GroNext schemes, not brand consumer offers, take the prominent
 * places): GroNext's own current scheme letters for every brand or for this one, newest first.
 */
export function storeSchemes(
  letters: readonly LetterCard[] | null,
  brandCode: string,
): LetterCard[] {
  return (letters ?? [])
    .filter(
      (l) =>
        l.kind === 'gronext_scheme' &&
        !l.older &&
        (l.brandCode === null || l.brandCode === brandCode),
    )
    .sort((a, b) => b.letterDate.localeCompare(a.letterDate));
}

/** The words on the scheme spot's tag. */
export const SCHEME_TAG = 'GroNext scheme';
