import {
  BRAND_STORE_RAIL_MIN,
  PRICE_BANDS,
  dayMonth,
  priceRangeLabel,
  productsText,
  tileName,
  type BrandStore,
  type HeroStageKey,
  type HomeBanner,
  type LandingPriceBand,
  type LandingQuad,
  type LandingRail,
  type ListQuery,
  type OfferCard,
  type ProductCard,
  type SearchHistory,
} from '@mygronext/shared';
import type { Group, ShopRoute } from '../shop/model';

/**
 * The brand Home's model (owner 09-12-2026), hook-free and tested. Everything is worked out from
 * the brand-scoped catalogue reads the server already limits to the login's brands; nothing here
 * hides or widens data. `scope` is the brand picked on the switch (its slug), or null for all.
 */
export type BrandScope = string | null;

export interface BrandName {
  slug: string;
  name: string;
}

/** The brands Home shows now: the picked one, else all. A slug that is not the login's is "all". */
export function scopeBrands<T extends BrandName>(brands: readonly T[], scope: BrandScope): T[] {
  const one = brands.filter((b) => b.slug === scope);
  return one.length === 1 ? one : [...brands];
}

/** The picked brand as the switch holds it: null when it is not (or no longer) one of the login's. */
export const validScope = (brands: readonly BrandName[], scope: BrandScope): BrandScope =>
  brands.length > 1 && brands.some((b) => b.slug === scope) ? scope : null;

/** The switch's chips: "All brands", then each brand; `on` is the picked slug (null: all). */
export function brandSwitch(
  v: { brands: readonly BrandName[] },
  scope: BrandScope,
): { key: string; label: string; scope: BrandScope; on: boolean }[] {
  if (v.brands.length < 2) return [];
  const at = validScope(v.brands, scope);
  return [
    { key: 'all', label: 'All brands', scope: null, on: at === null },
    ...v.brands.map((b) => ({ key: b.slug, label: b.name, scope: b.slug, on: at === b.slug })),
  ];
}

/** A list filter inside the scope: the brand added when one is picked. */
export const scoped = (q: ListQuery, scope: BrandScope): ListQuery =>
  scope === null ? q : { ...q, brand: scope };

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
      target: { type: 'offers', brand: d.brand.slug },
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
      cta: n === 1 ? 'See it' : 'See new launches',
      photo: first.photo ? { id: first.photo.id } : null,
      target: { type: 'new' },
    },
    n === 1
      ? { name: 'product', id: first.id }
      : { name: 'products', query: { brand: d.brand.slug, new: '1' } },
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

/** One figure of the range summary: a real count that opens its list. */
export interface RangeCard {
  key: 'products' | 'offers' | 'new';
  title: string;
  /**
   * The count as shown; null while its read has not answered (a grey bar, never a guess), a
   * dash when the read failed.
   */
  big: string | null;
  note: string;
  /** Where the figure goes; none for a zero (nothing to open) or while it loads. */
  route: ShopRoute | null;
}

/** The summary's heading: whose range it is. "Midea on myGroNext", "Midea and Toshiba on myGroNext". */
export const rangeTitle = (brands: readonly BrandName[]): string =>
  `${brandNames(brands)} on myGroNext`;

/**
 * The range summary, the first thing the page answers: how many products, customer offers and
 * new launches GroNext shows for the scope. Counts are the server's own totals (a number is never
 * worked out on the phone); a read still on its way is `null`, a real zero is "0" and says so.
 */
/** A count as Home holds it: the server's total, null while it loads, 'failed' when its read did. */
export type RangeCount = number | null | 'failed';

/** A read's total as a RangeCount. */
export const countOf = (state: string, total: number | undefined): RangeCount =>
  state === 'ok' && total !== undefined ? total : state === 'loading' ? null : 'failed';

const NOT_NOW = 'Not available now';

export function rangeCards(d: {
  scope: BrandScope;
  products: RangeCount;
  categories: number;
  offers: RangeCount;
  offersTo: string | null;
  fresh: RangeCount;
}): RangeCard[] {
  const fig = (n: RangeCount) => (n === null ? null : n === 'failed' ? '–' : String(n));
  const go = (n: RangeCount, r: ShopRoute) => (typeof n === 'number' && n > 0 ? r : null);
  return [
    {
      key: 'products',
      title: 'Products',
      big: fig(d.products),
      note:
        d.products === 'failed'
          ? NOT_NOW
          : d.products === 0
            ? 'None listed now'
            : d.categories > 1
              ? `In ${d.categories} categories`
              : 'On myGroNext',
      route: go(d.products, { name: 'products', query: scoped({}, d.scope) }),
    },
    {
      key: 'offers',
      title: 'Offers live',
      big: fig(d.offers),
      note:
        d.offers === 'failed'
          ? NOT_NOW
          : d.offers === 0
            ? 'None live now'
            : d.offersTo
              ? `To ${dayMonth(d.offersTo)}`
              : 'For customers',
      route: go(d.offers, {
        name: 'offers',
        filter: d.scope === null ? {} : { brand: d.scope },
      }),
    },
    {
      key: 'new',
      title: 'New launches',
      big: fig(d.fresh),
      note: d.fresh === 'failed' ? NOT_NOW : d.fresh === 0 ? 'None right now' : 'Newly listed',
      route: go(d.fresh, { name: 'products', query: scoped({ new: '1' }, d.scope) }),
    },
  ];
}

/**
 * The offers Home shows (the rest are behind "See all"): one per brand in turn, in the list's
 * own order (soonest-ending first), so with several brands none fills the row alone.
 */
export function offerHighlights<T extends Pick<OfferCard, 'brand'>>(
  offers: readonly T[],
  max: number,
): T[] {
  const by = new Map<string, T[]>();
  for (const o of offers) by.set(o.brand.slug, [...(by.get(o.brand.slug) ?? []), o]);
  const out: T[] = [];
  for (let i = 0; out.length < max && [...by.values()].some((l) => l.length > i); i++)
    for (const l of by.values()) {
      const o = l[i];
      if (o !== undefined && out.length < max) out.push(o);
    }
  return out;
}

/** The latest day a live offer of the list runs to (the summary's "to 31 Dec"), or null. */
export const lastValidTo = (offers: readonly Pick<OfferCard, 'validTo'>[]): string | null =>
  offers.reduce<string | null>((a, o) => (a === null || o.validTo > a ? o.validTo : a), null);

/**
 * "Shop by category": the scope's item groups, one tile a group, biggest first. `max` is 6 on a
 * phone (three rows of two, as the store Home) and 8 on a wide window (two rows of four).
 */
export function groupsOf(stores: readonly BrandStore[], max = 6): Group[] {
  const by = new Map<string, Group>();
  for (const d of stores)
    for (const g of d.groups) {
      const had = by.get(g.slug);
      if (had) {
        had.count += g.count;
        had.photo ??= g.photo;
      } else
        by.set(g.slug, {
          slug: g.slug,
          name: g.name,
          count: g.count,
          photo: g.photo,
          // a group's own category is not in the store read: the brand's only one, else none
          category: d.categories.length === 1 ? (d.categories[0] ?? 'OTHER') : 'OTHER',
        });
    }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, max);
}

/** How many category rails the page carries at most. */
export const BRAND_RAILS_MAX = 4;

/**
 * One product rail per category that has enough to fill it (BRAND_STORE_RAIL_MIN), biggest
 * first: how a range is read ("Refrigerator", "Washing Machine"), instead of the same products
 * again under New, Best and "More from".
 */
export function categoryRails(groups: readonly Group[], scope: BrandScope): LandingRail[] {
  return groups
    .filter((g) => g.count >= BRAND_STORE_RAIL_MIN)
    .slice(0, BRAND_RAILS_MAX)
    .map((g) => ({
      id: `group-${g.slug}`,
      title: tileName(g.name),
      query: scoped({ group: g.slug }, scope),
      source: 'read' as const,
    }));
}

/**
 * Amazon's 2 x 2 cards under the summary: New launches, Bestsellers, With customer offers, each
 * from its own read, with 4, 2 or 1 real photos and never a product a card before it showed
 * (while it has others). A card without a photo to show is left out.
 */
export function brandQuads(d: {
  scope: BrandScope;
  fresh: readonly ProductCard[];
  best: readonly ProductCard[];
  offered: readonly ProductCard[];
}): LandingQuad[] {
  const used = new Set<string>();
  const out: LandingQuad[] = [];
  const add = (id: string, title: string, query: ListQuery, pool: readonly ProductCard[]) => {
    const photos = pool.filter((p, i) => p.photo && pool.findIndex((x) => x.id === p.id) === i);
    const ordered = [
      ...photos.filter((p) => !used.has(p.id)),
      ...photos.filter((p) => used.has(p.id)),
    ];
    if (ordered.length === 0) return;
    const n = ordered.length >= 4 ? 4 : ordered.length >= 2 ? 2 : 1;
    const items = ordered.slice(0, n);
    for (const p of items) used.add(p.id);
    out.push({ id, title, query: scoped(query, d.scope), items });
  };
  add('new', 'New launches', { new: '1' }, d.fresh);
  add('best', 'Bestsellers', { best: '1' }, d.best);
  add('offer', 'With customer offers', { has: 'offer' }, d.offered);
  return out;
}

/**
 * "Shop by price": the store's ready-made ranges that hold at least one product the page has
 * read, so a chip never opens an empty list. Only while the login sees prices.
 */
export function brandPriceBands(
  seen: readonly ProductCard[],
  scope: BrandScope,
  prices: boolean,
): LandingPriceBand[] {
  if (!prices) return [];
  const amounts = seen
    .map((p) => (p.price?.amountInclGst ? Number(p.price.amountInclGst) : 0))
    .filter((n) => n > 0);
  return PRICE_BANDS.filter((b) =>
    amounts.some((n) => (b.min === undefined || n >= b.min) && (b.max === undefined || n <= b.max)),
  ).map((b) => ({
    label: priceRangeLabel(b.min, b.max),
    query: scoped(
      {
        ...(b.min !== undefined ? { minPrice: String(b.min) } : {}),
        ...(b.max !== undefined ? { maxPrice: String(b.max) } : {}),
      },
      scope,
    ),
  }));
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
