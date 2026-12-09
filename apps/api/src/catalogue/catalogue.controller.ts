import {
  heroSlides,
  managedSlide,
  mergeSlides,
  slideBanner,
  type HomeBanner,
  BRAND_STORE_RAIL_MAX,
  BrandStoreResponse,
  can,
  CatalogueHome,
  CatalogueSlug,
  HomeHero,
  HomeRecentResponse,
  OFFER_LIMITS,
  autoBanners,
  istToday,
  normaliseSearchQuery,
  ProductResponse,
  type ProductCard,
  GST_RATE_IDS_MAX,
  GstRatesResponse,
  ProductsQuery,
  ProductsResponse,
  ProductSort,
  parseSpecs,
  rankSimilar,
  readHp,
  readSpecs,
  fillComputerSpecs,
  type HpContent,
  type ProductHp,
  SimilarResponse,
  specChips,
  specLine,
  specValue,
  groupLabel,
  groupLabels,
  BRAND_ART,
  brandArtProblem,
  brandKit,
  buildShowcase,
  type ShowcaseOverride,
  matchStore,
  storesOf,
} from '@mygronext/shared';
import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { budgetKey, bucketHit } from '../auth/session-rate.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from '../infra.js';
import { DealerDb, type DealerTx } from '../scope/dealer-db.service.js';
import { Prefetchable, RequirePermission } from '../scope/permission.decorator.js';
import { BrandView, brandScopeOf, inScope, isBrandSession } from '../scope/brand-view.js';
import {
  boughtBefore,
  type BoughtRow,
  itemGstRates,
  cardColumns,
  type CardRow,
  catalogueAsOf,
  categoryTiles,
  companionCards,
  newLaunches,
  product,
  productsPage,
  type SearchPlan,
  type SearchTerms,
  correctedTokens,
  relaxedTokens,
  searchNames,
  searchPlan,
  searchTerms,
  similarPool,
} from './catalogue.repo.js';
import {
  bundleCards,
  type CardExtra,
  cardExtras,
  OFFERS_STALE_AFTER_MS,
  offersAsOf,
  offersList,
  offersRail,
  productOffers,
} from './offers.repo.js';
import { boughtTogether } from './bought-together.repo.js';
import { DemoFirms } from '../scope/demo-firms.js';
import { PriceLog } from './price-log.js';
import {
  brandArtOverride,
  storeBrand,
  storeBrands,
  storeCategories,
  storeGroups,
  storeNewestPhoto,
  storeShowcaseRows,
} from './brand-store.repo.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import { keepShopping, recentlyViewed, recordSearch } from './home-polish.repo.js';
import {
  bundleSummary,
  heroArt,
  heroFacts,
  managedBanners,
  newLaunchSummary,
  offerBrands,
  offerPick,
} from './hero.repo.js';
/** Finding M3: the fewest letters a search may hold in all (one letter scans the whole catalogue; "a c" still means A.C.). */
const MIN_SEARCH_CHARS = 2;

/** The page cursor: the sort it belongs to and the previous page's last item. Opaque to clients. */
const Cursor = z.strictObject({
  s: ProductSort,
  id: z.uuid(),
});

const encodeCursor = (sort: ProductSort, id: string): string =>
  Buffer.from(JSON.stringify({ s: sort, id }), 'utf8').toString('base64url');

function decodeCursor(raw: string, sort: ProductSort): string {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('not base64url');
    const c = Cursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    if (c.s !== sort) throw new Error('cursor of another sort');
    return c.id;
  } catch {
    throw new BadRequestException({ code: 'bad_cursor', message: 'Invalid page cursor' });
  }
}

const PRICE_SORTS: ReadonlySet<ProductSort> = new Set(['price_asc', 'price_desc']);

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Product not found' });

const priceSortUnavailable = () =>
  new BadRequestException({
    code: 'price_sort_unavailable',
    message: 'Price order cannot be shown right now',
  });

/** Ruling 342: a price range while prices are withheld (stale) is refused like a price order. */
const priceFilterUnavailable = () =>
  new BadRequestException({
    code: 'price_filter_unavailable',
    message: 'Price filter cannot be used right now',
  });

/** A comma list of slugs, without repeats (the query schema has checked each one). */
const slugs = (s: string | undefined): string[] | undefined =>
  s === undefined ? undefined : [...new Set(s.split(','))];

/**
 * Ruling 415: an item's specs as the sync stored them; an item not synced since migration 054
 * (null) is read from its name here, with the same shared readers.
 */
const specsOf = (stored: unknown, groupName: string, name: string) =>
  readSpecs(stored) ?? (stored === null ? parseSpecs(groupName, name) : null);

/**
 * HP content as the product page gets it: what HP says, never HP's warranty wording, with HP's
 * picture first among its pictures, and our own companion cards.
 */
function hpView(hp: HpContent, companions: ProductCard[]): ProductHp {
  const seen = new Set<string>();
  const pictures = [
    ...(hp.image === undefined ? [] : [{ url: hp.image }]),
    ...(hp.gallery ?? []),
  ].filter((p) => !seen.has(p.url) && seen.add(p.url));
  return {
    sku: hp.sku,
    name: hp.name,
    ...(hp.overview === undefined ? {} : { overview: hp.overview }),
    ksps: hp.ksps ?? [],
    keySpecs: hp.keySpecs ?? [],
    specGroups: (hp.specs ?? []).filter((g) => g.items.length > 0),
    ...(hp.inTheBox === undefined ? {} : { inTheBox: hp.inTheBox }),
    pictures: pictures.slice(0, 9),
    documents: hp.documents ?? [],
    videos: hp.videos ?? [],
    companions,
  };
}

/** "Showing results for ..." (Ruling 395). */
type SearchFix = NonNullable<ProductsResponse['data']['searchFix']>;

/** Distinct zero-result queries stored per IST day (catalogue.search_miss). */
export const SEARCH_MISS_DAY_CAP = 5000;
/** Security review 30-11: new zero-result queries one person may add to that log per IST day. */
export const SEARCH_MISS_PERSON_DAY_CAP = 50;
const SEARCH_MISS_PERSON_TTL_S = 2 * 24 * 60 * 60;

/** Card extras by item id; an item without an entry has no bundle and no live offer. */
type Extras = ReadonlyMap<string, CardExtra>;
const NO_EXTRAS: Extras = new Map();

/** The card's marks after its price (Ruling 408 adds bestseller and back in stock). */
const tail = (row: CardRow) => ({
  isNew: row.is_new,
  isBestseller: row.is_bestseller,
  isBack: row.is_back,
});

/** Ruling 445: `bundles` false (BUNDLES_ENABLED off) leaves the card's `bundle` key out. */
const cardHead = (row: CardRow, extras: Extras, bundles: boolean) => ({
  id: row.id,
  name: row.name,
  brand: row.brand,
  // Ruling 387: SAP's "#" (and "-", "NA", "0", "") is no value.
  model: specValue(row.model),
  // Ruling 433 (point 79): a weak photo is marked, so Home never picks it for a card's grid
  photo:
    row.photo_id === null
      ? row.similar_photo_id
        ? // owner 28-11: a similar product's photo, marked so every screen says so
          { id: row.similar_photo_id, weak: true as const, similar: true as const }
        : null
      : row.photo_good === false
        ? { id: row.photo_id, weak: true as const }
        : { id: row.photo_id },
  ...(bundles ? { bundle: extras.get(row.id)?.bundle ?? null } : {}),
  offerCount: extras.get(row.id)?.offerCount ?? 0,
  // Ruling 424: the key specs under the title (the stored specs only; null when none read)
  specLine: specLine(readSpecs(row.card_specs)),
  // Ruling 433 (review point 30): which team line "Ask the price" calls (absent when unknown)
  ...(row.card_category ? { category: row.card_category } : {}),
});

/**
 * Review P1 point 25: "Last bought 12-11-2026 · 5 units" from the firm's own synced invoices; the
 * units only when that day's invoice lines are synced and add up to a whole number.
 */
function lastBoughtOf(b: BoughtRow): { on: string; units: number | null } {
  const n = b.last_units === null ? NaN : Number(b.last_units);
  return { on: b.last_on, units: Number.isInteger(n) && n > 0 ? n : null };
}

interface CatalogueRead {
  asOf: Date;
  today: string;
  /** Offers and bundles may be shown: an offers run within 24 hours (decision 123). */
  offersLive: boolean;
  /** Ruling 445: BUNDLES_ENABLED. Off: no bundle key, rail, filter or banner in any answer. */
  bundles: boolean;
  /** Bundles are on AND the offers run is fresh: a live bundle may be shown. */
  bundlesLive: boolean;
}

/**
 * Catalogue routes (decisions 102-115): every role browses; only `catalogue.price` roles (Owner,
 * Purchaser) get a price, on the list and product pages and the Home rails (115), with no
 * price-view limit (owner 21-11-2026, Ruling 114). For other roles the card has NO `price` /
 * `priceWithheld` key at all (decision 102). Reads run in one REPEATABLE READ READ ONLY
 * snapshot; the price-view log (audit only) is a second, short read-write transaction.
 */
@Controller('catalogue')
export class CatalogueController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(PriceLog) private readonly priceLog: PriceLog,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(DemoFirms) private readonly demo: DemoFirms,
  ) {}

  /** Home rails carry the price for price roles (Ruling 115, amends 112); tiles carry none. */
  @Get('home')
  @RequirePermission('catalogue.view')
  async home(@CurrentSession() s: SessionData): Promise<CatalogueHome> {
    const { r, categories, launches, bought, offers, bundles, extras } = await this.read(
      s,
      async (tx, r) => {
        const launches = await newLaunches(tx, r.today);
        const bought = await boughtBefore(tx, s.firmId, r.today);
        const bundles = r.bundlesLive ? await bundleCards(tx, r.today, cardColumns) : [];
        return {
          r,
          categories: await categoryTiles(tx, r.today),
          launches,
          bought,
          offers: r.offersLive ? await offersRail(tx, r.today) : [],
          bundles,
          extras: await this.extras(tx, r, [...launches, ...bought, ...bundles]),
        };
      },
    );
    const { card } = await this.pricer(s, [...launches, ...bought, ...bundles], r, extras);
    return CatalogueHome.parse({
      data: {
        categories,
        newLaunches: launches.map(card),
        boughtBefore: bought.map((b) => ({ ...card(b), lastBought: lastBoughtOf(b) })),
        offers,
        ...(r.bundles ? { bundles: bundles.map(card) } : {}),
      },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * A brand's store (Ruling 418): the brand, its categories, its item groups with counts, a
   * banner photo, its live offers (ending soonest first, never a price), its bestsellers, new
   * launches and bundles, in one snapshot. `group` (one of the brand's item group slugs) narrows
   * the product rails and the count to that group; the chips and offers stay the brand's. Prices
   * follow the card rules (102): only price roles' cards carry one. An unknown brand, or one with
   * no listed product, is 404. Bestsellers come only from a fresh run (Ruling 408); offers and
   * bundles only while the offers feed is fresh (decision 123).
   */
  @Get('brands/:slug')
  @RequirePermission('catalogue.view')
  @BrandView()
  async brandStore(
    @CurrentSession() s: SessionData,
    @Param('slug') slug: string,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<BrandStoreResponse> {
    const notStore = () => new NotFoundException({ code: 'not_found', message: 'Brand not found' });
    if (!CatalogueSlug.safeParse(slug).success) throw notStore();
    const keys = Object.keys(raw ?? {});
    const group = raw?.group;
    if (
      keys.some((k) => k !== 'group') ||
      (group !== undefined && !CatalogueSlug.safeParse(group).success)
    )
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid store filter' });
    const g = group as string | undefined;
    const got = await this.read(s, async (tx, r) => {
      const brand = await storeBrand(tx, slug);
      // Owner 08-12-2026: another brand's store is unknown to a brand login.
      if (brand === null || !inScope(brandScopeOf(s), brand.code)) throw notStore();
      const groups = await storeGroups(tx, brand.id);
      if (g !== undefined && !groups.some((x) => x.slug === g)) throw notStore();
      const rail = async (f: {
        bestOnly?: boolean;
        newOnly?: boolean;
        bundle?: boolean;
        sort: ProductSort;
      }) =>
        (
          await productsPage(
            tx,
            {
              plan: null,
              brands: [slug],
              groups: g === undefined ? undefined : [g],
              bestOnly: f.bestOnly,
              newOnly: f.newOnly,
              sort: f.sort,
              offers: {
                live: r.offersLive,
                has: f.bundle ? 'bundle' : undefined,
                bundles: r.bundles,
              },
            },
            r.today,
          )
        ).rows.slice(0, BRAND_STORE_RAIL_MAX);
      const all = await productsPage(
        tx,
        {
          plan: null,
          brands: [slug],
          groups: g === undefined ? undefined : [g],
          sort: 'newest',
          offers: { live: r.offersLive },
        },
        r.today,
      );
      const best = await rail({ bestOnly: true, sort: 'bestseller' });
      const launches = await rail({ newOnly: true, sort: 'newest' });
      const bundles = r.bundlesLive ? await rail({ bundle: true, sort: 'newest' }) : [];
      const offers = r.offersLive
        ? (await offersList(tx, r.today, { brand: slug })).offers.slice(0, OFFER_LIMITS.rail)
        : [];
      const banner =
        best.find((x) => x.photo_id !== null)?.photo_id ??
        (await storeNewestPhoto(tx, brand.id, g));
      // Ruling 423: the showcase is the brand's whole store (a picked group only filters it)
      const kit = brandKit(brand.slug);
      const showRows = await storeShowcaseRows(tx, brand.id, r.today);
      const override = kit === null ? null : await this.brandOverride(tx, kit.key);
      const showcase = buildShowcase({
        kit,
        brandName: brand.name,
        items: showRows.map((x) => ({
          id: x.id,
          name: x.name,
          groupSlug: x.group_slug,
          groupName: x.group_name,
          specs: readSpecs(x.specs),
          photo: x.photo_id,
        })),
        art: BRAND_ART,
        override,
      });
      const featuredIds = new Set(showcase.sections.flatMap((x) => x.products.map((p) => p.id)));
      const featured = showRows.filter((x) => featuredIds.has(x.id));
      return {
        r,
        brand,
        groups,
        total: all.total,
        categories: await storeCategories(tx, brand.id),
        best,
        launches,
        bundles,
        offers,
        banner,
        showcase,
        featured,
        extras: await this.extras(tx, r, [...best, ...launches, ...bundles, ...featured]),
      };
    });
    const { r, best, launches, bundles, featured } = got;
    const { card } = await this.pricer(
      s,
      [...best, ...launches, ...bundles, ...featured],
      r,
      got.extras,
    );
    const byId = new Map(featured.map((x) => [x.id, x]));
    // Ruling 421: the chips and tiles show the groups' tidied names ("AIO", "LED TV").
    const names = groupLabels(got.groups.map((x) => x.name));
    return BrandStoreResponse.parse({
      data: {
        brand: { slug: got.brand.slug, name: got.brand.name, code: got.brand.code },
        categories: got.categories,
        total: got.total,
        groups: got.groups.map((x, i) => ({
          slug: x.slug,
          name: names[i] ?? x.name,
          count: x.count,
          photo: x.photo_id === null ? null : { id: x.photo_id },
        })),
        banner: { photo: got.banner === null ? null : { id: got.banner } },
        offers: got.offers,
        bestsellers: best.map(card),
        newLaunches: launches.map(card),
        ...(r.bundles ? { bundles: bundles.map(card) } : {}),
        showcase: {
          ...got.showcase,
          sections: got.showcase.sections.map((x) => ({
            ...x,
            products: x.products.flatMap((p) => {
              const row = byId.get(p.id);
              return row === undefined
                ? []
                : [{ ...card(row), title: p.title, specLine: p.specLine }];
            }),
          })),
        },
      },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * Ruling 423: GroNext's override of a kit's logo and slides, checked again as it is read
   * (the CLI checked it on write); a bad row is left out whole and logged, never shown.
   */
  private async brandOverride(tx: DealerTx, kit: string): Promise<ShowcaseOverride | null> {
    const row = await brandArtOverride(tx, kit);
    if (row === null) return null;
    const slides = Array.isArray(row.slides) ? (row.slides as ShowcaseOverride['slides']) : [];
    const problem = brandArtProblem({ kit, logoUrl: row.logo_url, slides }, this.cfg.slides);
    if (problem !== null) {
      this.log.warn({ kit, problem }, 'brand art override left out');
      return null;
    }
    return { logo: row.logo_url, slides };
  }

  @Get('products')
  @RequirePermission('catalogue.view')
  @BrandView()
  async products(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
    @Req() req: FastifyRequest,
  ): Promise<ProductsResponse> {
    // Strict: an unknown key (a firm id, a stock sort) or a repeated one is 400.
    const parsed = ProductsQuery.safeParse({ ...raw });
    if (!parsed.success)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid product filter' });
    const qy = parsed.data;
    const sort = qy.sort ?? 'relevance';
    const priceSort = PRICE_SORTS.has(sort);
    if (priceSort && !this.seesPrices(s))
      throw new BadRequestException({ code: 'bad_sort', message: 'Sort not allowed' });
    // Ruling 342: a price range is price information, for price roles only.
    const min = qy.minPrice === undefined ? undefined : Number(qy.minPrice);
    const max = qy.maxPrice === undefined ? undefined : Number(qy.maxPrice);
    const priceFilter = min !== undefined || max !== undefined;
    if (priceFilter && !this.seesPrices(s))
      throw new BadRequestException({ code: 'bad_filter', message: 'Filter not allowed' });
    if (min !== undefined && max !== undefined && min > max)
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid product filter' });
    const after = qy.cursor === undefined ? undefined : decodeCursor(qy.cursor, sort);
    const terms = searchTerms(qy.q);

    const exact = qy.exact === '1';

    if (terms !== null) {
      // Finding M3: a search spends its own per-session bucket as well as the default one
      // (deep review L1: keyed by person and device, as every budget).
      // Review 09-12 L11: `suggest=1` runs the same full search, so it spends the search bucket
      // too (its own bucket only caps it further); it can no longer lift the 30 a minute.
      let hit = await bucketHit(this.infra.redis, budgetKey(s), 'search');
      if (hit.ok && qy.suggest === '1')
        hit = await bucketHit(this.infra.redis, budgetKey(s), 'suggest');
      if (!hit.ok)
        throw new HttpException(
          {
            code: 'rate_limited',
            message: 'Too many requests',
            details: { retryAfterSeconds: hit.retryAfterSeconds },
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      // Finding M3: a one-letter search cannot use the trigram index (a full scan), and is not a
      // search anyone means: it answers an empty list, not an error.
      if (terms.tokens.join('').length < MIN_SEARCH_CHARS)
        return this.read(s, async (_tx, r) =>
          ProductsResponse.parse({
            data: {
              items: [],
              nextCursor: null,
              total: 0,
              facets: { brands: [], categories: [], groups: [] },
            },
            asOf: r.asOf.toISOString(),
          }),
        );
    }

    const { r, page, extras, searchFix, store, relaxed } = await this.read(s, async (tx, r) => {
      // A price order is price information too: with the prices withheld as stale (decision
      // 110), a price sort is refused before any item is read.
      // Ruling 525: a demo firm sees no prices, so no order or range by them either.
      const noPrices = this.isStale(r) || (await this.isDemo(s));
      if (priceSort && noPrices) throw priceSortUnavailable();
      if (priceFilter && noPrices) throw priceFilterUnavailable();
      const names = terms === null || exact ? null : await searchNames(tx);
      const planOf = (tokens: string[]) =>
        searchPlan(tokens, names ?? { groups: [], brands: [] }, exact);
      const pageOf = (plan: SearchPlan | null) =>
        productsPage(
          tx,
          {
            plan,
            category: qy.category,
            groups: slugs(qy.group),
            brands: slugs(qy.brand),
            price: priceFilter ? { min, max } : undefined,
            newOnly: qy.new === '1',
            bestOnly: qy.best === '1',
            sort,
            after,
            offers: { live: r.offersLive, offer: qy.offer, has: qy.has, bundles: r.bundles },
            // Owner 08-12-2026: a brand login's list, search and facets stay within its brands.
            scope: brandScopeOf(s),
          },
          r.today,
        );
      const plan = terms === null ? null : planOf(terms.tokens);
      let page = await pageOf(plan);
      let searchFix: SearchFix | null =
        plan?.expandedTo == null || terms === null
          ? null
          : { kind: 'expanded', showing: plan.expandedTo, original: terms.text };
      // Ruling 395 (c): nothing found as typed -> try the corrected words (deterministic, so a
      // later page with the same query takes the same path).
      if (plan !== null && terms !== null && names !== null && page.total === 0) {
        const fixed = await correctedTokens(tx, plan, names);
        if (fixed !== null) {
          const second = await pageOf(planOf(fixed));
          if (second.total > 0) {
            page = second;
            searchFix = { kind: 'corrected', showing: fixed.join(' '), original: terms.text };
          }
        }
      }
      // Ruling 438: still nothing -> the words that find something ("bosch dishwasher" ->
      // "dishwasher"), said as "Showing results for" (older apps read it as a correction).
      let relaxed = false;
      if (plan !== null && terms !== null && names !== null && page.total === 0) {
        const fewer = await relaxedTokens(tx, plan, names);
        if (fewer !== null) {
          const third = await pageOf(planOf(fewer));
          if (third.total > 0) {
            page = third;
            relaxed = true;
            searchFix = { kind: 'corrected', showing: fewer.join(' '), original: terms.text };
          }
        }
      }
      // Ruling 424: a search naming a brand carries its store (first page, no brand filter).
      const store =
        terms !== null && after === undefined && qy.brand === undefined
          ? matchStore(
              qy.q ?? '',
              storesOf((await storeBrands(tx)).filter((b) => inScope(brandScopeOf(s), b.code))),
            )
          : null;
      return { r, page, searchFix, store, relaxed, extras: await this.extras(tx, r, page.rows) };
    });
    // Review P1 point 18: words still being typed are not a search the person made.
    const suggest = qy.suggest === '1';
    if (
      !suggest &&
      terms !== null &&
      // Ruling 438: the words as typed found nothing, also when fewer words were shown
      (page.total === 0 || relaxed) &&
      after === undefined &&
      !priceFilter &&
      !qy.new &&
      !qy.best
    )
      await this.searchMiss(s, r.today, terms);
    // Ruling 398: the search as a usage event (first page only; extends the miss counter above
    // with who searched, the result count and whether the words were widened or corrected).
    const words = terms === null ? '' : normaliseSearchQuery(qy.q ?? '');
    if (words !== '' && after === undefined && !suggest) {
      this.usage.record(s, String(req.id), {
        kind: 'search',
        props: { q: words, results: page.total, fix: searchFix?.kind ?? 'none', exact },
        onceKey: `${exact ? 'x' : 's'}:${words}`,
      });
      // Ruling 406: the person's own search history, written alongside the event.
      await this.rememberSearch(s, words);
    }
    const { card } = await this.pricer(s, page.rows, r, extras);
    return ProductsResponse.parse({
      data: {
        items: page.rows.map(card),
        nextCursor: page.lastId === null ? null : encodeCursor(sort, page.lastId),
        total: page.total,
        facets: { brands: page.brands, categories: page.categories, groups: page.groups },
        // Only when the search was widened or corrected (Ruling 395): the plain body is unchanged.
        ...(searchFix === null ? {} : { searchFix }),
        ...(store === null ? {} : { store }),
      },
      asOf: r.asOf.toISOString(),
    });
  }

  @Get('products/:id')
  @RequirePermission('catalogue.view')
  @Prefetchable()
  @BrandView()
  async product(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
  ): Promise<ProductResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const { r, row, hp, companions, offers, together, extras, gst } = await this.read(
      s,
      async (tx, r) => {
        const row = await product(tx, id, r.today);
        // Owner 08-12-2026: another brand's product is unknown to a brand login (404), and so
        // are its companions and "bought together" cards.
        const scope = brandScopeOf(s);
        if (!inScope(scope, row.brand_code ?? '')) throw notFound();
        const mine = <T extends CardRow>(rows: T[]): T[] =>
          rows.filter((x) => inScope(scope, x.brand_code ?? ''));
        const together = mine(await boughtTogether(tx, row.id, r.today, r.bundles));
        // HP content: its companions that are in our catalogue now, recommended ones first.
        const hp = readHp(row.hp);
        const companions =
          hp === null
            ? []
            : await companionCards(
                tx,
                [
                  ...new Set(
                    [...(hp.companions ?? [])]
                      .sort((a, b) => Number(b.recommended) - Number(a.recommended))
                      .map((x) => x.itemCode),
                  ),
                ],
                row.id,
                r.today,
              ).then((rows) => mine(rows).slice(0, 6));
        return {
          r,
          row,
          hp,
          companions,
          // review P1 point 39: the rate the firm was last billed at (price roles only)
          gst:
            can(s.role, 'catalogue.price') && !isBrandSession(s) && !(await this.isDemo(s))
              ? ((await itemGstRates(tx, s.firmId, [row.id])).get(row.id) ?? null)
              : undefined,
          offers: r.offersLive ? await productOffers(tx, row.id, r.today) : [],
          together,
          extras: await this.extras(tx, r, [row, ...together, ...companions]),
        };
      },
    );
    const { card } = await this.pricer(s, [row, ...together, ...companions], r, extras);
    return ProductResponse.parse({
      data: {
        ...card(row),
        partNo: specValue(row.part_no),
        warranty: specValue(row.warranty),
        category: row.category,
        group: { slug: row.group_slug, name: groupLabel(row.group_name) },
        brandSlug: row.brand_slug,
        photos:
          row.photos.length === 0 && row.similar_photo_id
            ? [{ id: row.similar_photo_id, similar: true as const }]
            : row.photos.map((p) => ({ id: p })),
        offers,
        // "Frequently bought together": 2 or 3 cards, or none (the section is hidden).
        boughtTogether: together.map(card),
        // Ruling 415: key specs read from the item name, as chips.
        // Ruling 415: key specs read from the item name; HP's facets only fill what it could not read.
        specs: specChips(
          fillComputerSpecs(
            specsOf(row.specs, row.group_name, row.name),
            row.group_name,
            hp?.facets,
          ),
        ),
        ...(hp === null ? {} : { hp: hpView(hp, companions.map(card)) }),
        ...(gst === undefined ? {} : { gstPct: gst }),
      },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * Review P1 point 39: the GST rate on the firm's latest invoice of each product asked for (up
   * to GST_RATE_IDS_MAX), for the cart's and the review's taxable value and GST rows. Price roles
   * only (a rate next to a price); a product never invoiced to the firm is left out.
   */
  @Get('gst-rates')
  @RequirePermission('catalogue.price')
  async gstRates(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<GstRatesResponse> {
    const parsed = z
      .strictObject({ ids: z.string().max(GST_RATE_IDS_MAX * 37) })
      .safeParse({ ...raw });
    const ids = parsed.success ? [...new Set(parsed.data.ids.split(','))] : [];
    if (
      !parsed.success ||
      ids.length === 0 ||
      ids.length > GST_RATE_IDS_MAX ||
      !ids.every((x) => z.uuid().safeParse(x).success)
    )
      throw new BadRequestException({ code: 'bad_query', message: 'Invalid product ids' });
    const { r, rates } = await this.read(s, async (tx, r) => ({
      r,
      rates: await itemGstRates(tx, s.firmId, ids),
    }));
    return GstRatesResponse.parse({
      data: {
        items: ids.flatMap((id) => {
          const gstPct = rates.get(id);
          return gstPct === undefined ? [] : [{ productId: id, gstPct }];
        }),
      },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * Ruling 419: the Home hero. The managed banners live today for this firm (content.home_banner,
   * each checked again and its references resolved; a bad one is left out and logged); with none,
   * banners made from live data (a brand's live customer offers, New launches, Bundles; offers
   * and bundles only while the offers run is fresh, decision 123). Never a price on a banner.
   * `offerPick` ("Offers for you") is a card priced as every card: for price roles only.
   */
  @Get('home/hero')
  @RequirePermission('catalogue.view')
  async hero(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown> | undefined,
  ): Promise<HomeHero> {
    // Ruling 433: `look=a` is the option-A slider; anything else answers as before (older apps)
    const lookA = raw?.['look'] === 'a';
    const { r, banners, left, pick, extras } = await this.read(s, async (tx, r) => {
      const managed = await managedBanners(
        tx,
        s.firmId,
        r.today,
        this.cfg.slides,
        this.cfg.features.bundles,
      );
      let banners: HomeBanner[];
      const left = [...managed.left];
      if (lookA) {
        const art = await heroArt(tx, s.firmId, r.today, r.offersLive, r.bundlesLive);
        const facts = await heroFacts(tx, s.firmId, r.today, r.offersLive, r.bundlesLive, [
          ...new Set(art.map((a) => a.group.slug)),
        ]);
        const byCode = new Map(art.map((a) => [a.code, a]));
        const kept = managed.banners.flatMap((b) => {
          const row = managed.rows[b.id];
          if (row === undefined) return [];
          const m = managedSlide(b, row.slot, row.photoItem, byCode);
          if (m === null) {
            left.push({ slot: row.slot, problem: 'its photo item is not in the hero art set' });
            return [];
          }
          return [{ slot: row.slot, banner: m }];
        });
        banners = mergeSlides(kept, heroSlides(art, facts, r.today).map(slideBanner));
      } else
        banners =
          managed.banners.length > 0
            ? managed.banners
            : autoBanners(
                {
                  brands: r.offersLive ? await offerBrands(tx, r.today) : [],
                  newLaunches: await newLaunchSummary(tx, r.today),
                  bundles: r.bundlesLive
                    ? await bundleSummary(tx, r.today)
                    : { count: 0, photoId: null },
                },
                r.today,
              );
      const pick = r.offersLive ? await offerPick(tx, s.firmId, r.today) : null;
      return {
        r,
        banners,
        left,
        pick,
        extras: await this.extras(tx, r, pick === null ? [] : [pick]),
      };
    });
    for (const x of left) this.log.warn(x, 'home banner left out');
    const { card } = await this.pricer(s, pick === null ? [] : [pick], r, extras);
    return HomeHero.parse({
      data: { banners, offerPick: pick === null ? null : card(pick) },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * Ruling 406: "Your recently viewed items" (the person's last 20 product views, newest first,
   * still in the catalogue; priced as every card, decision 102) and "Keep shopping for" (item
   * groups browsed in the last 30 days and not ordered since, 4 thumbnails each, no price).
   * Per person: a colleague in the same firm never sees them.
   */
  @Get('home/recent')
  @RequirePermission('catalogue.view')
  async recent(@CurrentSession() s: SessionData): Promise<HomeRecentResponse> {
    const { r, viewed, keep, extras } = await this.read(s, async (tx, r) => {
      const viewed = await recentlyViewed(tx, s, r.today);
      return {
        r,
        viewed,
        keep: await keepShopping(tx, s),
        extras: await this.extras(tx, r, viewed),
      };
    });
    const { card } = await this.pricer(s, viewed, r, extras);
    return HomeRecentResponse.parse({
      data: { recentlyViewed: viewed.map(card), keepShopping: keep },
      asOf: r.asOf.toISOString(),
    });
  }

  /**
   * Ruling 415: "Similar products" by specs. Same item group always; the must-match specs and
   * the ranking are `rankSimilar` (shared). The NLC only ranks (within ±20% first), and only for
   * price roles: a card carries a price for price roles only (decision 102), exactly as every
   * other card.
   */
  @Get('products/:id/similar')
  @RequirePermission('catalogue.view')
  @BrandView()
  async similar(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
  ): Promise<SimilarResponse> {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const { r, picked, basis, extras } = await this.read(s, async (tx, r) => {
      const anchor = await product(tx, id, r.today);
      // Owner 08-12-2026: a brand login sees only its brands, the product and the pool alike.
      const scope = brandScopeOf(s);
      if (!inScope(scope, anchor.brand_code ?? '')) throw notFound();
      const pool = (await similarPool(tx, id, r.today)).filter((c) =>
        inScope(scope, c.brand_code ?? ''),
      );
      // Security review 30-11: a role without prices ranks without them too, so the order
      // and the ±20% band cannot hint at relative prices.
      const priced = this.seesPrices(s) && !(await this.isDemo(s));
      const price = (nlc: string) => (priced && Number(nlc) > 0 ? Number(nlc) : null);
      const ranked = rankSimilar(
        {
          id: anchor.id,
          name: anchor.name,
          brand: anchor.brand,
          price: price(anchor.nlc),
          specs: specsOf(anchor.specs, anchor.group_name, anchor.name),
        },
        pool.map((c) => ({
          id: c.id,
          name: c.name,
          brand: c.brand,
          price: price(c.nlc),
          specs: specsOf(c.specs, c.group_name, c.name),
        })),
      );
      const byId = new Map(pool.map((c) => [c.id, c]));
      const picked = ranked.items.flatMap((x) => {
        const row = byId.get(x.id);
        return row ? [{ row, why: x.why }] : [];
      });
      return {
        r,
        picked,
        basis: ranked.basis,
        extras: await this.extras(
          tx,
          r,
          picked.map((x) => x.row),
        ),
      };
    });
    const { card } = await this.pricer(
      s,
      picked.map((x) => x.row),
      r,
      extras,
    );
    return SimilarResponse.parse({
      data: { basis, items: picked.map((x) => ({ ...card(x.row), why: x.why })) },
      asOf: r.asOf.toISOString(),
    });
  }

  /** Ruling 406: a failure is logged and never fails the search. */
  private async rememberSearch(s: SessionData, words: string): Promise<void> {
    // Owner 08-12-2026: search history is per store; a brand login keeps none.
    if (isBrandSession(s)) return;
    try {
      await this.db.run(s, (tx) => recordSearch(tx, s, words));
    } catch (err) {
      this.log.error({ err }, 'could not record search history');
    }
  }

  /** One snapshot read (REPEATABLE READ READ ONLY); 404 not_synced before the first sync. */
  private read<T>(s: SessionData, fn: (tx: DealerTx, r: CatalogueRead) => Promise<T>): Promise<T> {
    return this.db.run(
      s,
      async (tx) => {
        const asOf = await catalogueAsOf(tx);
        const offersAt = await offersAsOf(tx);
        const now = this.clock.now();
        const offersLive = offersAt !== null && now - offersAt.getTime() <= OFFERS_STALE_AFTER_MS;
        const bundles = this.cfg.features.bundles;
        return fn(tx, {
          asOf,
          today: istToday(new Date(now)),
          offersLive,
          bundles,
          bundlesLive: bundles && offersLive,
        });
      },
      { snapshot: true },
    );
  }

  /** Bundles and offer counts for these cards; none when offers are stale (decision 123). */
  private extras(tx: DealerTx, r: CatalogueRead, rows: readonly CardRow[]): Promise<Extras> {
    if (!r.offersLive) return Promise.resolve(NO_EXTRAS);
    return cardExtras(
      tx,
      rows.map((row) => row.id),
      r.today,
      r.bundlesLive,
    );
  }

  /**
   * Owner 08-12-2026: who gets a price on a card. A store: the price roles (decision 102). A brand
   * login: the same catalogue price an ordinary store's Owner sees (NLC, the same for every
   * store; no store's own rate), unless BRAND_VIEW_PRICES is false.
   */
  private seesPrices(s: SessionData): boolean {
    return isBrandSession(s) ? this.cfg.features.brandPrices : can(s.role, 'catalogue.price');
  }

  /** Ruling 525: the demo store; a brand login is never one (and asks no store row). */
  private isDemo(s: SessionData): Promise<boolean> {
    return isBrandSession(s) ? Promise.resolve(false) : this.demo.isDemo(s.firmId);
  }

  private isStale(r: CatalogueRead): boolean {
    return this.clock.now() - r.asOf.getTime() > STALE_AFTER_MS;
  }

  /**
   * The card builder for this request. Non-price roles: no price keys. Price roles: 'stale'
   * when the catalogue is over 24 hours old (decision 110, nothing logged); else every card
   * gets its price, with no limit (Ruling 114), and the priced items are logged for audit.
   * Price on request (NLC 0) reveals no figure and is not logged.
   */
  private async pricer(
    s: SessionData,
    rows: readonly CardRow[],
    r: CatalogueRead,
    extras: Extras,
  ): Promise<{ card: (row: CardRow) => ProductCard }> {
    const head = (row: CardRow) => cardHead(row, extras, r.bundles);
    // A card without any price key (roles without `catalogue.price`).
    if (!this.seesPrices(s)) return { card: (row) => ({ ...head(row), ...tail(row) }) };
    if (this.isStale(r))
      return { card: (row) => ({ ...head(row), priceWithheld: 'stale', ...tail(row) }) };
    // Ruling 525: the store-review demo firm sees every product as "price on request".
    if (await this.isDemo(s))
      return {
        card: (row) => ({ ...head(row), price: { amountInclGst: null, from: null }, ...tail(row) }),
      };

    const onRequest = (row: CardRow) => Number(row.nlc) === 0;
    await this.logPrices(
      s,
      rows.filter((row) => !onRequest(row)).map((row) => row.id),
      r.today,
    );
    return {
      card: (row) => ({
        ...head(row),
        price: onRequest(row)
          ? { amountInclGst: null, from: null }
          : { amountInclGst: row.nlc, from: row.nlc_from },
        ...tail(row),
      }),
    };
  }

  /** The price-view log (audit only): a failure is logged and never changes the response. */
  private async logPrices(s: SessionData, ids: string[], today: string): Promise<void> {
    // Owner 08-12-2026: the price-view log is per store (dealer.price_view); a brand login's
    // views are in its usage events instead.
    if (ids.length === 0 || isBrandSession(s)) return;
    try {
      await this.db.run(s, (tx) => this.priceLog.record(tx, s.firmId, ids, today));
    } catch (err) {
      this.log.error({ err }, 'could not log price views');
    }
  }

  /**
   * A zero-result search, as normalised text only (no person, no firm; decision 108), counted
   * per IST day for plan 17. At most SEARCH_MISS_DAY_CAP distinct queries a day are stored (a
   * script cannot fill the table); a query already stored today still counts. A failed write
   * never fails the search. Security review 30-11: one person adds at most
   * SEARCH_MISS_PERSON_DAY_CAP new queries a day (a Redis counter; over it, or Redis down, the
   * new query is silently not stored), so one session cannot fill the day for everyone.
   */
  private async searchMiss(s: SessionData, today: string, terms: SearchTerms): Promise<void> {
    const query = terms.text.slice(0, 60).trim();
    try {
      const known = await this.infra.apiPool.query(
        `UPDATE catalogue.search_miss SET count = count + 1 WHERE day = $1 AND query = $2`,
        [today, query],
      );
      if (known.rowCount !== 0) return;
      const key = `searchmiss:${s.personId}:${today}`;
      const res = await this.infra.redis
        .multi()
        .incr(key)
        .expire(key, SEARCH_MISS_PERSON_TTL_S)
        .exec();
      const n = Number(res?.[0]?.[1]);
      if (!Number.isFinite(n) || n > SEARCH_MISS_PERSON_DAY_CAP) return;
      await this.infra.apiPool.query(
        `INSERT INTO catalogue.search_miss (day, query)
         SELECT $1, $2
          WHERE (SELECT count(day) FROM catalogue.search_miss WHERE day = $1) < $3
         ON CONFLICT (day, query) DO UPDATE SET count = catalogue.search_miss.count + 1`,
        [today, query, SEARCH_MISS_DAY_CAP],
      );
    } catch (err) {
      this.log.error({ err }, 'could not record search miss');
    }
  }
}
