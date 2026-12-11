import { useShowAll } from './useShowAll';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from 'react';
import {
  PREFETCH_MAX,
  FEW_RESULTS,
  ProductsResponse,
  SORT_LABEL,
  listSorts,
  byLastBought,
  can,
  filterCount,
  forRole,
  listValues,
  toggleValue,
  wideRows,
  withPriceRange,
  type CatalogueHome,
  type Offer,
  type ProductCard as Card,
  type ProductSort,
  hasBrandLogo,
  storeLabel,
  visitStoreLabel,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { Icon } from '../account/icons';
import { HelpCard, Skeleton } from '../account/ui';
import { onAccountCacheClear, peekAccountCache } from '../account/useAccountQuery';
import { useMe } from '../session';
import {
  CatalogueAsOf,
  CatalogueNotice,
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  ProductCard,
} from './ProductCard';
import {
  CATEGORY_NAME,
  DOC_NUMBER_RE,
  brandHash,
  listHash,
  offerHash,
  offerPath,
  parseListQuery,
  productsPath,
  sortAllowed,
  useCatalogueHome,
  useCatalogueQuery,
  type ListQuery,
} from './useCatalogue';
import { FilterBar, FilterPanel, FilterSheet } from './Filters';
import { useBandHeight } from './useBandHeight';
import { DenseRows, ViewToggle } from './DenseRows';
import { useListViewPref } from './viewPref';
import { NoResults, ResultRows, SearchFix, UnderRails } from './ResultRows';
import { BrandLogo } from './BrandLogo';
import './catalogue.css';
import './results-web.css';
import { useListView } from '../usage';

const PRICE_SORTS: ReadonlySet<ProductSort> = new Set(['price_asc', 'price_desc']);

/**
 * Firms (ids) whose prices were withheld in this tab (a stale catalogue): the price orders are
 * hidden for them from then on, since the API refuses a price order while prices are withheld. In memory only, dropped with the account cache (firm
 * switch, log out); a reload offers them again.
 */
const priceOrderOff = new Set<string>();
onAccountCacheClear(() => priceOrderOff.clear());
/** Set by a refused price order just before the list reloads in the default order. */
let priceOrderRefused = false;

/** "air-conditioners" -> "Air conditioners", when the group's own name is not at hand. */
const fromSlug = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');

/**
 * A list of rows on a phone (Ruling 424: photo left, words right, as Amazon's results), 3-5
 * columns of cards on a computer (study 1.7).
 */
export function ProductGrid({
  items,
  label,
  showLastBought,
  tiles = false,
}: {
  /** Owner 11-12-2026: Home's tile (photo on white, whole rupees), never the phone row. */
  tiles?: boolean;
  items: readonly Card[];
  label: string;
  /** Review P1 point 25: Bought before's "Last bought …" line on each card. */
  showLastBought?: boolean;
}) {
  return (
    <ul className={tiles ? 'pgrid pgrid-tiles' : 'pgrid pgrid-rows'} aria-label={label}>
      {items.map((p, i) => (
        <ProductCard
          key={p.id}
          p={p}
          eager={i < 4}
          prefetch={i < PREFETCH_MAX}
          row={!tiles}
          showLastBought={showLastBought}
        />
      ))}
    </ul>
  );
}

/** A brand's name from a list's brand facet. */
const facetsBrand = (
  d: { facets: { brands: readonly { slug: string; name: string }[] } } | undefined,
  slug: string | undefined,
) => d?.facets.brands.find((b) => b.slug === slug);

/** Go to another list (a brand, a sort): a new hash entry, so Back returns to this one. */
const goTo = (q: ListQuery) => {
  window.location.hash = listHash(q);
};

/**
 * The product list (`#products?…`): a search, a category, an item group, or all products.
 * Brand chips with counts, an allow-listed sort (price sorts only for price roles), product
 * cards, and "Showing 25 of N" with Show more. Never a stock filter or sort (decision 104).
 */
export function ProductList({
  qs,
  onFindDocument,
}: {
  qs: string;
  onFindDocument?: (n: string) => void;
}) {
  const me = useMe();
  const role = me.role;
  // Ruling 445: the Bundles filter only while the server shows bundles
  const bundles = me.features.bundles === true;
  const priced = can(role, 'catalogue.price');
  const query = useMemo(() => parseListQuery(qs, role), [qs, role]);
  // Ruling 398: the category, groups and brands this list is opened on (a search: the API).
  useListView(query);
  const path = productsPath(query);
  const q = useCatalogueQuery(path, ProductsResponse);
  const [more, setMore] = useState<{ items: Card[]; next: string | null } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState('');
  // Read (not consumed) here: StrictMode may run the initializer twice. Cleared in an effect.
  const [refusedNote] = useState(() => priceOrderRefused);
  useEffect(() => {
    priceOrderRefused = false;
  }, []);
  const firmId = me.firm.id;

  /**
   * A price order or a price range was refused (prices are being updated): the same list again
   * in the default order and without the range, with a note.
   */
  const fallBack = useCallback(() => {
    priceOrderOff.add(firmId);
    priceOrderRefused = true;
    const next = withPriceRange(query);
    if (next.sort && PRICE_SORTS.has(next.sort)) delete next.sort;
    window.location.replace(listHash(next));
  }, [firmId, query]);
  const refused =
    q.state === 'error' &&
    (q.code === 'price_sort_unavailable' || q.code === 'price_filter_unavailable');
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (refused) fallBack();
  }, [refused, fallBack]);

  const home = peekAccountCache<CatalogueHome['data']>('/catalogue/home', me.firm.id);
  const data = q.state === 'ok' ? q.data : undefined;
  // The last list that came back: the panel keeps its counts while the next one loads.
  const [last, setLast] = useState(data);
  useEffect(() => {
    if (data) setLast(data);
  }, [data]);
  const groups = listValues(query.group);
  const oneGroup = groups.length === 1 ? groups[0] : undefined;
  const groupName = oneGroup
    ? (home?.categories.flatMap((c) => c.groups).find((g) => g.slug === oneGroup)?.name ??
      last?.facets.groups.find((g) => g.slug === oneGroup)?.name ??
      fromSlug(oneGroup))
    : undefined;
  const offerTitle = query.offer
    ? peekAccountCache<Offer>(offerPath(query.offer), me.firm.id)?.title
    : undefined;
  // Ruling 342: a filter added to a group or a category keeps that heading (as the app).
  const title = query.q
    ? `Results for “${query.q}”`
    : query.offer
      ? (offerTitle ?? 'Products in this offer')
      : (groupName ??
        (query.category ? CATEGORY_NAME[query.category] : undefined) ??
        (query.has === 'bundle'
          ? 'Bundles'
          : query.has === 'offer'
            ? 'Products with customer offers'
            : query.new
              ? 'New launches'
              : query.sort === 'newest'
                ? 'Newest products'
                : 'All products'));

  const items = data ? [...data.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (data?.nextCursor ?? null);

  const showMore = async (): Promise<boolean> => {
    if (!next || moreBusy) return false;
    setMoreBusy(true);
    setMoreError('');
    try {
      const r = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({ items: [...(m?.items ?? []), ...r.data.items], next: r.data.nextCursor }));
      return true;
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'price_sort_unavailable' || err.code === 'price_filter_unavailable')
      ) {
        fallBack();
        return false;
      }
      // The list changed under the cursor (a sync): start again from page 1.
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return false;
      }
      setMoreError('More products could not be loaded. Try again.');
      return false;
    } finally {
      setMoreBusy(false);
    }
  };

  const showAll = useShowAll({
    next,
    remaining: (data?.total ?? 0) - items.length,
    busy: moreBusy,
    load: showMore,
    resetKey: productsPath(query),
  });

  // Ruling 413: Bestsellers, Newest and Offers first next to the default (unchanged).
  const sorts = listSorts(query.q !== undefined).filter((s) => sortAllowed(role, s));
  const sort = query.sort ?? (query.q ? 'relevance' : 'newest');
  const withheld = items.some((p) => p.priceWithheld !== undefined);
  useEffect(() => {
    if (withheld) priceOrderOff.add(firmId);
  }, [withheld, firmId]);
  const priceOrderHidden = withheld || priceOrderOff.has(firmId);
  const sortOptions = sorts.filter((s) => !priceOrderHidden || !PRICE_SORTS.has(s) || s === sort);
  const onSort = (e: ChangeEvent<HTMLSelectElement>) =>
    goTo({ ...query, sort: e.target.value as ProductSort });

  const brands = data?.facets.brands ?? [];
  const brandSlugs = listValues(query.brand);
  const oneBrand =
    brandSlugs.length === 1
      ? (facetsBrand(data ?? last, brandSlugs[0]) ?? {
          slug: brandSlugs[0]!,
          name: fromSlug(brandSlugs[0]!),
        })
      : undefined;
  const facets = data?.facets ?? last?.facets;
  const filtered = filterCount(query) > 0;
  const docLike = query.q !== undefined && DOC_NUMBER_RE.test(query.q) && onFindDocument;
  // Ruling 386: a few results (or none) need no side panel; the filters stay on top as chips.
  const few = (data ?? last) !== undefined && (data ?? last)!.total <= FEW_RESULTS;
  // owner 11-12-2026: a search's results are Home's tile (no wide rows, no phone row cards)
  const searched = query.q !== undefined && query.q !== '';
  const rows = wideRows(items.length) && !next && !searched;
  const bandTop = useBandHeight();
  // Ruling 433 (review point 23): Grid | List at 1024 px and up, remembered per viewer
  const view = useListViewPref();
  const dense = view.shown === 'list';

  return (
    <section className={few ? 'page plist plist-few' : 'page plist'} aria-labelledby="t-plist">
      <div className="page-head plist-head">
        <div className="plist-title">
          {query.offer && (
            <a className="crumb" href={offerHash(query.offer)}>
              <Icon name="chevron" size={16} className="crumb-ic" />
              Customer offer
            </a>
          )}
          {query.category && !query.q && (
            <a className="crumb" href={`#shop/${query.category}`}>
              <Icon name="chevron" size={16} className="crumb-ic" />
              {CATEGORY_NAME[query.category]}
            </a>
          )}
          <h1 id="t-plist" className="page-title" tabIndex={-1}>
            {title}
          </h1>
          {data && (
            <p className="sec-count">
              {data.total} {data.total === 1 ? 'item' : 'items'}
            </p>
          )}
          {data && <SearchFix query={query} fix={data.searchFix} />}
          {/* Ruling 418: a list of one brand (a brand chip, a search) links to its store. */}
          {oneBrand && (
            <a className="plist-store" href={brandHash(oneBrand.slug)}>
              {visitStoreLabel(oneBrand.name)}
              <Icon name="chevron" size={16} />
            </a>
          )}
        </div>
        {data && data.total > 0 && view.toggle && (
          <ViewToggle view={view.shown} onChange={view.set} />
        )}
        {data && data.total > 0 && (
          <label className="sort">
            <span>Sort by</span>
            <select value={sort} onChange={onSort}>
              {sortOptions.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Ruling 424: a search naming a brand opens with the brand's store, Amazon style */}
      {data?.store && !oneBrand && <StoreCard store={data.store} />}

      {docLike && (
        <div className="doc-offer">
          <p>Looking for a document with this number?</p>
          <button
            type="button"
            className="btn act"
            onClick={() => query.q && onFindDocument(query.q)}
          >
            Find document {query.q}
          </button>
        </div>
      )}

      {/* Ruling 424: on a phone, one sticky row: Filters, Sort, the quick filters, the brands */}
      <div className="plist-ctl" style={{ '--pl-top': `${bandTop}px` } as CSSProperties}>
        {/* Ruling 424: on a phone the sort is a pill in this row (the head's select is hidden) */}
        {data && data.total > 0 && (
          <label className="sort-pill">
            <span className="sr-only">Sort by</span>
            <select value={sort} onChange={onSort} aria-label="Sort by">
              {sortOptions.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        {brands.length > 0 && (
          <div className="chips" role="group" aria-label="Brands">
            <button
              type="button"
              className="chip"
              aria-pressed={!query.brand}
              onClick={() => goTo({ ...query, brand: undefined })}
            >
              All brands
            </button>
            {brands.map((b) => (
              <button
                key={b.slug}
                type="button"
                className="chip"
                aria-pressed={listValues(query.brand).includes(b.slug)}
                onClick={() => goTo({ ...query, brand: toggleValue(query.brand, b.slug) })}
              >
                {b.name} <span className="chip-n">{b.count}</span>
              </button>
            ))}
          </div>
        )}

        {facets && (data?.total !== 0 || filtered) && (
          <FilterBar
            query={query}
            facets={facets}
            bundles={bundles}
            onFilters={() => setSheet(true)}
            onChange={goTo}
          />
        )}
      </div>

      {refusedNote && (
        <p className="cat-note" role="status">
          {PRICE_ORDER_OFF}
        </p>
      )}

      <div className="plist-layout">
        {facets && !few && (
          <section className="plist-aside" aria-labelledby="h-filters">
            <h2 id="h-filters">Filters</h2>
            <FilterPanel
              role={role}
              query={query}
              facets={facets}
              priceOff={priceOrderHidden}
              bundles={bundles}
              onChange={goTo}
            />
          </section>
        )}
        <div className="plist-main">
          {q.state === 'loading' || refused ? (
            <div className="mod">
              <Skeleton shape="grid" />
            </div>
          ) : (
            <CatalogueNotice q={q} />
          )}

          {data && (
            <div className="mod plist-body">
              {!priced && <p className="cat-note">{NO_PRICE_ROLE}</p>}
              {items.length === 0 ? (
                query.q && !filtered ? (
                  <NoResults term={query.q} />
                ) : (
                  <p className="empty">
                    {filtered
                      ? 'No products match these filters. Take a filter off, or clear them all.'
                      : 'No products in this list.'}
                  </p>
                )
              ) : (
                <>
                  {dense ? (
                    <DenseRows items={items} label="Products" />
                  ) : rows ? (
                    <ResultRows items={items} />
                  ) : (
                    <ProductGrid items={items} label="Products" tiles={searched} />
                  )}
                  <div className="plist-foot">
                    {next && (
                      <button
                        type="button"
                        className="btn more"
                        aria-busy={moreBusy ? 'true' : undefined}
                        disabled={moreBusy}
                        onClick={showAll.start}
                      >
                        {moreBusy ? 'Loading…' : 'Show all'}
                      </button>
                    )}
                    {moreError && (
                      <p className="msg bad" role="alert">
                        {moreError}
                      </p>
                    )}
                    {showAll.sentinel && (
                      <div ref={showAll.sentinelRef} aria-hidden="true" style={{ height: 1 }} />
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {data && more === null && (
            <UnderRails
              query={query}
              total={data.total}
              hasMore={next !== null}
              items={items}
              facets={data.facets}
            />
          )}
        </div>
      </div>

      {sheet && facets && (
        <FilterSheet
          role={role}
          query={query}
          facets={facets}
          priceOff={priceOrderHidden}
          bundles={bundles}
          onClose={() => setSheet(false)}
          onShow={(next) => {
            setSheet(false);
            goTo(forRole(next, role));
          }}
        />
      )}

      {data && <HelpCard lead="Need details?" text="Call GroNext" />}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}

/**
 * `#bought`: every item from the firm's own invoices still in the catalogue (decision 109), with
 * the price for price roles (Ruling 115). Review P1 point 25: newest purchase first, each with
 * "Last bought 12-11-2026 · 5 units" from the firm's synced invoices (only what is known), and the
 * card's − n + stepper once in the cart (point 9).
 */
export function BoughtBefore() {
  const me = useMe();
  const q = useCatalogueHome();
  const items = byLastBought(q.state === 'ok' && q.data ? q.data.boughtBefore : []);
  const view = useListViewPref();
  return (
    <section className="page plist" aria-labelledby="t-bought">
      <div className="page-head">
        <h1 id="t-bought" className="page-title" tabIndex={-1}>
          Bought before
        </h1>
        {items.length > 0 && view.toggle && <ViewToggle view={view.shown} onChange={view.set} />}
      </div>
      <CatalogueNotice q={q} />
      {q.state === 'ok' && (
        <div className="mod plist-body">
          {!can(me.role, 'catalogue.price') && <p className="cat-note">{NO_PRICE_ROLE}</p>}
          {items.length === 0 ? (
            <p className="empty">None of the products on your invoices is in the catalogue now.</p>
          ) : view.shown === 'list' ? (
            <DenseRows items={items} label="Bought before" />
          ) : (
            <ProductGrid items={items} label="Bought before" showLastBought />
          )}
        </div>
      )}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}

/** Ruling 424: "Visit the HP Store" with the brand's real logo, over a brand search's results. */
export function StoreCard({ store }: { store: { slug: string; name: string } }) {
  return (
    <a className="store-card" href={brandHash(store.slug)}>
      <span className="store-card-logo" aria-hidden="true">
        {hasBrandLogo(store.slug) ? (
          <BrandLogo slug={store.slug} box={{ w: 76, h: 32 }} fill={0.45} decorative />
        ) : (
          <b className="store-card-name">{store.name}</b>
        )}
      </span>
      <span className="store-card-words">
        <span className="store-card-title">Visit the {storeLabel(store.name)}</span>
        <span className="store-card-sub">Shop all {store.name} products</span>
      </span>
      <Icon name="chevron" size={20} className="store-card-go" />
    </a>
  );
}
