import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  ProductsResponse,
  SORT_LABEL,
  can,
  filterCount,
  forRole,
  freshFirst,
  listValues,
  moreRails,
  toggleValue,
  withPriceRange,
  type CatalogueHome,
  type Offer,
  type ProductCard as Card,
  type ProductSort,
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
import { RailFetch, RailView } from './CategoryLanding';
import './catalogue.css';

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

/** A 2-column grid on a phone, 4-5 columns on a computer (study 1.7). */
export function ProductGrid({ items, label }: { items: readonly Card[]; label: string }) {
  return (
    <ul className="pgrid" aria-label={label}>
      {items.map((p, i) => (
        <ProductCard key={p.id} p={p} eager={i < 4} />
      ))}
    </ul>
  );
}

/**
 * Ruling 373: under a short list of one category, "More in <category>" and its customer offers
 * (shared `moreRails`), without the cards listed above; nothing when there is nothing more.
 */
function MoreUnder({
  query,
  total,
  hasMore,
  items,
}: {
  query: ListQuery;
  total: number;
  hasMore: boolean;
  items: readonly Card[];
}) {
  const rails = moreRails(
    query,
    total,
    hasMore,
    query.category ? CATEGORY_NAME[query.category] : '',
  );
  const [seen, setSeen] = useState<Readonly<Record<string, readonly Card[]>>>({});
  const report = useCallback((id: string, got: readonly Card[]) => {
    setSeen((x) => (x[id] === got ? x : { ...x, [id]: got }));
  }, []);
  if (rails.length === 0) return null;
  // The listed cards count as shown: each rail opens on others, and one that would only repeat
  // is left out (shared `freshFirst`).
  const ordered = freshFirst([
    { id: 'list', items },
    ...rails.map((r) => ({ id: r.id, items: seen[r.id] ?? [] })),
  ]);
  return (
    <div className="lp lp-more">
      {rails.map((r) => (
        <RailFetch key={`f-${r.id}`} rail={r} report={report} />
      ))}
      {rails.map((r) => {
        const got = (ordered[r.id] ?? []).filter((p) => !items.some((x) => x.id === p.id));
        return got.length > 0 ? <RailView key={r.id} rail={r} items={got} /> : null;
      })}
    </div>
  );
}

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
  const priced = can(role, 'catalogue.price');
  const query = useMemo(() => parseListQuery(qs, role), [qs, role]);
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
            ? 'Products with brand offers'
            : query.new
              ? 'New launches'
              : query.sort === 'newest'
                ? 'Newest products'
                : 'All products'));

  const items = data ? [...data.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (data?.nextCursor ?? null);

  const showMore = async () => {
    if (!next || moreBusy) return;
    setMoreBusy(true);
    setMoreError('');
    try {
      const r = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({ items: [...(m?.items ?? []), ...r.data.items], next: r.data.nextCursor }));
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'price_sort_unavailable' || err.code === 'price_filter_unavailable')
      )
        return fallBack();
      // The list changed under the cursor (a sync): start again from page 1.
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return;
      }
      setMoreError('More products could not be loaded. Try again.');
    } finally {
      setMoreBusy(false);
    }
  };

  const sorts = (
    query.q
      ? (['relevance', 'newest', 'name', 'price_asc', 'price_desc'] as const)
      : (['newest', 'name', 'price_asc', 'price_desc'] as const)
  ).filter((s) => sortAllowed(role, s));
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
  const facets = data?.facets ?? last?.facets;
  const filtered = filterCount(query) > 0;
  const docLike = query.q !== undefined && DOC_NUMBER_RE.test(query.q) && onFindDocument;

  return (
    <section className="page plist" aria-labelledby="t-plist">
      <div className="page-head plist-head">
        <div className="plist-title">
          {query.offer && (
            <a className="crumb" href={offerHash(query.offer)}>
              <Icon name="chevron" size={16} className="crumb-ic" />
              Brand offer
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
        </div>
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
        <FilterBar query={query} facets={facets} onFilters={() => setSheet(true)} onChange={goTo} />
      )}

      {refusedNote && (
        <p className="cat-note" role="status">
          {PRICE_ORDER_OFF}
        </p>
      )}

      <div className="plist-layout">
        {facets && (
          <section className="plist-aside" aria-labelledby="h-filters">
            <h2 id="h-filters">Filters</h2>
            <FilterPanel
              role={role}
              query={query}
              facets={facets}
              priceOff={priceOrderHidden}
              onChange={goTo}
            />
          </section>
        )}
        <div className="plist-main">
          {q.state === 'loading' || refused ? (
            <div className="mod">
              <Skeleton rows={4} className="skel-cards" />
            </div>
          ) : (
            <CatalogueNotice q={q} />
          )}

          {data && (
            <div className="mod plist-body">
              {!priced && <p className="cat-note">{NO_PRICE_ROLE}</p>}
              {items.length === 0 ? (
                <p className="empty">
                  {filtered
                    ? 'No products match these filters. Take a filter off, or clear them all.'
                    : query.q
                      ? `No products match “${query.q}”. Try fewer words, or a model or part number.`
                      : 'No products in this list.'}
                </p>
              ) : (
                <>
                  <ProductGrid items={items} label="Products" />
                  <div className="plist-foot">
                    <p className="plist-count" aria-live="polite">
                      Showing {items.length} of {data.total}
                    </p>
                    {next && (
                      <button
                        type="button"
                        className="btn more"
                        aria-busy={moreBusy ? 'true' : undefined}
                        disabled={moreBusy}
                        onClick={() => void showMore()}
                      >
                        {moreBusy ? 'Loading…' : 'Show more'}
                      </button>
                    )}
                    {moreError && (
                      <p className="msg bad" role="alert">
                        {moreError}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {data && more === null && (
            <MoreUnder query={query} total={data.total} hasMore={next !== null} items={items} />
          )}
        </div>
      </div>

      {sheet && facets && (
        <FilterSheet
          role={role}
          query={query}
          facets={facets}
          priceOff={priceOrderHidden}
          onClose={() => setSheet(false)}
          onShow={(next) => {
            setSheet(false);
            goTo(forRole(next, role));
          }}
        />
      )}

      {data && <HelpCard lead="Need details?" text="Call your GroNext team" />}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}

/**
 * `#bought`: every item from the firm's own invoices still in the catalogue (decision 109), with
 * the price for price roles (Ruling 115).
 */
export function BoughtBefore() {
  const me = useMe();
  const q = useCatalogueHome();
  const items = q.state === 'ok' && q.data ? q.data.boughtBefore : [];
  return (
    <section className="page plist" aria-labelledby="t-bought">
      <div className="page-head">
        <h1 id="t-bought" className="page-title" tabIndex={-1}>
          Bought before
        </h1>
      </div>
      <CatalogueNotice q={q} />
      {q.state === 'ok' && (
        <div className="mod plist-body">
          {!can(me.role, 'catalogue.price') && <p className="cat-note">{NO_PRICE_ROLE}</p>}
          {items.length === 0 ? (
            <p className="empty">None of the products on your invoices is in the catalogue now.</p>
          ) : (
            <ProductGrid items={items} label="Bought before" />
          )}
        </div>
      )}
      <CatalogueAsOf asOf={q.asOf} />
    </section>
  );
}
