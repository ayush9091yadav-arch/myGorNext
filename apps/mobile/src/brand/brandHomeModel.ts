import {
  CATEGORY_NAMES,
  OFFER_LIMITS,
  dayMonth,
  productsText,
  tileName,
  type BrandStore,
  type CatalogueHome,
  type CategoryCode,
  type HeroStageKey,
  type HomeBanner,
  type OfferCard,
  type ProductCard,
  type SearchHistory,
} from '@mygronext/shared';
import type { ShopRoute } from '../shop/model';

/**
 * What a brand login feeds the store app's own screens (owner 09-12-2026: its Home is the store
 * Home, its Shop the store Shop), hook-free and tested: the Home banners, the Shop menu's data
 * and the search panel, each worked out from the brand-scoped catalogue reads the server already
 * limits to the login's brands. Nothing here hides or widens data.
 */
export interface BrandName {
  slug: string;
  name: string;
}

/** "Midea", "Midea and Toshiba", "Midea, Toshiba and Bosch". */
export function brandNames(brands: readonly BrandName[]): string {
  const n = brands.map((b) => b.name);
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

/** One slide of the banner slider and the screen it opens. */
export interface BrandSlide {
  banner: HomeBanner;
  route: ShopRoute;
}

/** At most this many slides (the store Home's own cap is 8; five keeps the dots readable). */
export const BRAND_SLIDES_MAX = 5;

const STAGE: Record<string, HeroStageKey> = { IT: 'it', CE: 'home', SDA: 'sda' };

const slide = (
  id: string,
  d: BrandStore,
  o: {
    stage: HeroStageKey;
    headline: string;
    sub: string;
    cta: string;
    photo: { id: string } | null;
    target: HomeBanner['target'];
  },
  route: ShopRoute,
): BrandSlide => ({
  banner: {
    id,
    source: 'auto',
    headline: o.headline.slice(0, 60),
    sub: o.sub.slice(0, 90),
    brand: d.brand.name.slice(0, 40),
    photo: o.photo,
    image: null,
    kit: d.brand.slug,
    stage: o.stage,
    cta: o.cta.slice(0, 30),
    target: o.target,
  },
  route,
});

/** The brand's best live customer offer as a slide (the offers come soonest-ending first). */
function offerSlide(d: BrandStore, live: number, named: boolean): BrandSlide | null {
  const o = d.offers[0];
  if (!o) return null;
  const n = Math.max(live, d.offers.length);
  return slide(
    `offer-${d.brand.slug}`,
    d,
    {
      stage: 'offers',
      headline: o.headline,
      // several brands on the slider: the words say whose offer it is
      sub: `${named ? `${d.brand.name}: ` : ''}${
        n > 1
          ? `${n} offers${named ? '' : ' live'}, to ${dayMonth(o.validTo)}`
          : `Valid to ${dayMonth(o.validTo)}`
      }`,
      cta: n > 1 ? 'See offers' : 'See offer',
      photo: d.banner.photo,
      target: n > 1 ? { type: 'offers', brand: d.brand.slug } : { type: 'offer', id: o.id },
    },
    n > 1 ? { name: 'offers', filter: { brand: d.brand.slug } } : { name: 'offer', id: o.id },
  );
}

/** The brand's new launches as a slide; none without a new launch. */
function newSlide(d: BrandStore): BrandSlide | null {
  const first = d.newLaunches.find((p) => p.photo !== null) ?? d.newLaunches[0];
  if (!first) return null;
  const n = d.newLaunches.length;
  return slide(
    `type-new-${d.brand.slug}`.slice(0, 63),
    d,
    {
      stage: 'new',
      headline: `New from ${d.brand.name}`,
      sub: n === 1 ? (first.model ?? tileName(first.name)) : `${n} models added`,
      cta: n === 1 ? 'See it' : 'Visit the store',
      photo: first.photo ? { id: first.photo.id } : null,
      target: n === 1 ? { type: 'product', id: first.id } : { type: 'brand', slug: d.brand.slug },
    },
    n === 1 ? { name: 'product', id: first.id } : { name: 'brand', slug: d.brand.slug },
  );
}

/** The brand's store as a slide: always there, so a brand without offers still has a banner. */
function storeSlide(d: BrandStore): BrandSlide {
  const groups = d.groups.length;
  return slide(
    `type-${d.brand.slug}`,
    d,
    {
      stage: STAGE[d.categories[0] ?? ''] ?? 'again',
      headline: `The ${d.brand.name} store`,
      sub: groups > 1 ? `${productsText(d.total)} in ${groups} categories` : productsText(d.total),
      cta: 'Visit the store',
      photo: d.banner.photo,
      target: { type: 'brand', slug: d.brand.slug },
    },
    { name: 'brand', slug: d.brand.slug, title: d.brand.name },
  );
}

/**
 * The slider's slides. One brand: its offer, its new launches, its store. Several: every brand's
 * lead slide first (its offer, else its store), then the new launches, then the stores not shown
 * yet, so no brand waits behind all of another's. `live`: live offers per brand slug.
 */
export function brandSlides(
  stores: readonly BrandStore[],
  live: Readonly<Record<string, number>> = {},
): BrandSlide[] {
  const lead: BrandSlide[] = [];
  const fresh: BrandSlide[] = [];
  const rest: BrandSlide[] = [];
  for (const d of stores) {
    const offer = offerSlide(d, live[d.brand.slug] ?? 0, stores.length > 1);
    lead.push(offer ?? storeSlide(d));
    const n = newSlide(d);
    if (n) fresh.push(n);
    if (offer) rest.push(storeSlide(d));
  }
  return [...lead, ...fresh, ...rest].slice(0, BRAND_SLIDES_MAX);
}

/**
 * The search screen's panel for a brand login, made from what it may already read: its brands
 * as stores and its categories. No history and no trending words: the server keeps no search
 * history for a brand login (owner 08-12-2026) and trending is every store's searches.
 */
export function brandSearchPanel(
  brands: readonly BrandName[],
  stores: readonly BrandStore[],
): SearchHistory {
  const groups = new Map<string, { slug: string; name: string; n: number }>();
  for (const d of stores)
    for (const g of d.groups) {
      const had = groups.get(g.slug);
      if (had) had.n += g.count;
      else groups.set(g.slug, { slug: g.slug, name: tileName(g.name), n: g.count });
    }
  return {
    recent: [],
    trending: [],
    brands: brands.map(({ slug, name }) => ({ slug, name })),
    phrases: [],
    groups: [...groups.values()].sort((a, b) => b.n - a.n),
  };
}

/** What "Your login" and the foot of Home say this login is, in plain words. */
export function loginNote(brands: readonly BrandName[], prices: boolean): string[] {
  const names = brandNames(brands);
  return [
    `You see what GroNext shows its stores for ${names}: the products${
      prices ? ', the prices stores see' : ''
    } and the customer offers.`,
    'Store accounts, orders and schemes are not part of a brand login.',
  ];
}

/** The categories the Shop menu may show, in its rail order. */
export const SHOP_CATEGORIES: readonly CategoryCode[] = ['IT', 'CE', 'SDA'];

/** The login's categories: every category any of its brands is in, in rail order. */
export const brandCategories = (stores: readonly BrandStore[]): CategoryCode[] =>
  SHOP_CATEGORIES.filter((c) => stores.some((d) => d.categories.includes(c)));

/**
 * The Shop menu's data for a brand login, in the shape the store's menu reads: each category
 * with the types the server's own category list (already limited to the login's brands) counts
 * in it, a type's photo from the brands' stores, the new launches and the live offers. "Bought
 * before" is a store's and is always empty here.
 */
export function brandCatalogueHome(d: {
  stores: readonly BrandStore[];
  /** Each category's type counts: the `groups` facet of its brand-scoped list read. */
  byCategory: Readonly<
    Partial<Record<CategoryCode, readonly { slug: string; name: string; count: number }[]>>
  >;
  fresh: readonly ProductCard[];
  offers: readonly OfferCard[];
}): CatalogueHome['data'] {
  const photo = new Map<string, { id: string } | null>();
  for (const s of d.stores)
    for (const g of s.groups) if (!photo.get(g.slug)) photo.set(g.slug, g.photo ?? null);
  return {
    categories: SHOP_CATEGORIES.flatMap((code) => {
      const groups = (d.byCategory[code] ?? [])
        .filter((g) => g.count > 0)
        .map((g) => ({
          slug: g.slug,
          name: g.name,
          count: g.count,
          photo: photo.get(g.slug) ?? null,
        }))
        .sort((a, b) => b.count - a.count);
      return groups.length === 0 ? [] : [{ code, name: CATEGORY_NAMES[code], groups }];
    }),
    newLaunches: d.fresh.slice(0, 20),
    boughtBefore: [],
    offers: d.offers.slice(0, OFFER_LIMITS.rail),
  } as CatalogueHome['data'];
}
