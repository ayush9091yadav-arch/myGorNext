import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  BRAND_STORE_LETTERS,
  BRAND_STORE_TITLE,
  LettersResponse,
  NO_PRICE_ROLE as NO_PRICE,
  PREFETCH_MAX,
  ProductsResponse,
  SORT_LABEL,
  brandSectionQuery,
  brandStoreSections,
  brandTagline,
  can,
  listSorts,
  sortAllowed,
  type BrandStore as Store,
  type BrandStoreSection,
  type ProductCard as Card,
  type ProductSort,
} from '@mygronext/shared';
import { ApiError, apiGet } from '../api/client';
import { Icon } from '../account/icons';
import { LetterRow } from '../account/Letters';
import { SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';
import { useMe } from '../session';
import { recordUsage, useUsageView } from '../usage';
import { OfferCard } from './OfferCard';
import { CatalogueAsOf, CatalogueNotice, Photo, ProductCard } from './ProductCard';
import { listHash, productsPath, useBrandStore, useCatalogueQuery } from './useCatalogue';
import './brand-store.css';

const productsText = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

/**
 * Ruling 417: a section the person followed, once per section and visit (a usage event on
 * brand_view; never a scroll or a tap count).
 */
function useSectionMark(slug: string): (s: BrandStoreSection) => void {
  const [done] = useState(() => new Set<BrandStoreSection>());
  return (s) => {
    if (done.has(s)) return;
    done.add(s);
    recordUsage('brand_view', slug, s);
  };
}

/** A rail of product cards with "See all" (the brand's list with the section's filter). */
function Rail({
  id,
  title,
  items,
  href,
  mark,
}: {
  id: BrandStoreSection;
  title: string;
  items: readonly Card[];
  href: string;
  mark: () => void;
}) {
  return (
    <section className="mod bs-sec" aria-labelledby={`h-bs-${id}`} onClickCapture={mark}>
      <SectionHeader id={`h-bs-${id}`} title={title} href={href} />
      <ul className="prail" aria-label={title}>
        {items.map((p, i) => (
          <ProductCard key={p.id} p={p} prefetch={i < PREFETCH_MAX} />
        ))}
      </ul>
    </section>
  );
}

/**
 * "All products": the brand's list as on Shop (25 at a time, "Show more"), in place, with the
 * list's sorts (price orders for price roles only); "Filters" opens the full list with the
 * brand's filter already on.
 */
function AllProducts({
  slug,
  group,
  total,
  mark,
}: {
  slug: string;
  group?: string;
  total: number;
  mark: () => void;
}) {
  const role = useMe().role;
  const [sort, setSort] = useState<ProductSort>('newest');
  const query = useMemo(
    () => ({ brand: slug, ...(group === undefined ? {} : { group }), sort }),
    [slug, group, sort],
  );
  const q = useCatalogueQuery(productsPath(query), ProductsResponse);
  const [more, setMore] = useState<{ items: Card[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setMore(null), [query]);
  const data = q.state === 'ok' ? q.data : undefined;
  const items = data ? [...data.items, ...(more?.items ?? [])] : [];
  const next = more ? more.next : (data?.nextCursor ?? null);
  const withheld = items.some((p) => p.priceWithheld !== undefined);
  const sorts = listSorts(false).filter(
    (s) => sortAllowed(role, s) && !(withheld && s.startsWith('price')),
  );

  const showMore = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({ items: [...(m?.items ?? []), ...r.data.items], next: r.data.nextCursor }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return;
      }
      setError('More products could not be loaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mod bs-sec bs-all" aria-labelledby="h-bs-all" onClickCapture={mark}>
      <div className="bs-all-head">
        <h2 id="h-bs-all" className="sec-title">
          {BRAND_STORE_TITLE.all} <span className="sec-count">{productsText(total)}</span>
        </h2>
        <div className="bs-all-tools">
          <label className="sort">
            <span>Sort by</span>
            <select
              value={sort}
              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                setSort(e.target.value as ProductSort)
              }
            >
              {sorts.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <a className="btn act bs-filters" href={listHash(query)}>
            <Icon name="filter" size={18} />
            Filters
          </a>
        </div>
      </div>
      {q.state === 'loading' ? (
        <Skeleton rows={3} className="skel-cards" />
      ) : (
        <CatalogueNotice q={q} />
      )}
      {data && (
        <ul className="pgrid" aria-label={BRAND_STORE_TITLE.all}>
          {items.map((p, i) => (
            <ProductCard key={p.id} p={p} prefetch={i < PREFETCH_MAX} />
          ))}
        </ul>
      )}
      {data && (
        <div className="plist-foot">
          <p className="plist-count" aria-live="polite">
            Showing {items.length} of {data.total}
          </p>
          {next && (
            <button
              type="button"
              className="btn more"
              aria-busy={busy ? 'true' : undefined}
              disabled={busy}
              onClick={() => void showMore()}
            >
              {busy ? 'Loading…' : 'Show more'}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="msg bad" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** The latest letters of the brand, for a role that may read letters (Ruling 401). */
function useBrandLetters(code: string | undefined) {
  const may = can(useMe().role, 'letters.view');
  const q = useAccountQuery(may && code ? '/letters' : null, LettersResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  return d ? d.letters.filter((l) => l.brandCode === code && !l.older) : null;
}

/** The store's top: the brand's name on a soft band with its top product photo, then chips. */
function StoreHead({
  d,
  group,
  onGroup,
}: {
  d: Store;
  group: string | undefined;
  onGroup: (g: string | undefined) => void;
}) {
  const priced = can(useMe().role, 'catalogue.price');
  const total = d.groups.reduce((n, g) => n + g.count, 0);
  return (
    <header className="mod bs-head" aria-labelledby="t-brand">
      <div className="bs-banner">
        <div className="bs-banner-text">
          <p className="bs-kicker">Brand store</p>
          <h1 id="t-brand" className="bs-name" tabIndex={-1}>
            {d.brand.name}
          </h1>
          <p className="bs-tag">{brandTagline(d.categories)}</p>
          {!priced && <p className="bs-note">{NO_PRICE}</p>}
        </div>
        {d.banner.photo && (
          <div className="bs-banner-art" aria-hidden="true">
            <Photo id={d.banner.photo.id} alt="" size="full" eager />
          </div>
        )}
      </div>
      {d.groups.length > 1 && (
        <div className="bs-chips" role="group" aria-label={`Types from ${d.brand.name}`}>
          <button
            type="button"
            className="chip"
            aria-pressed={group === undefined}
            onClick={() => onGroup(undefined)}
          >
            All <span className="chip-n">{total}</span>
          </button>
          {d.groups.map((g) => (
            <button
              key={g.slug}
              type="button"
              className="chip"
              aria-pressed={group === g.slug}
              onClick={() => onGroup(group === g.slug ? undefined : g.slug)}
            >
              {g.name} <span className="chip-n">{g.count}</span>
            </button>
          ))}
        </div>
      )}
    </header>
  );
}

/**
 * Ruling 417 (`#brand/<slug>`): a brand's own store, like Amazon's "Visit the HP Store". Top to
 * bottom: the brand band and its type chips (a chip narrows the store), the brand's live offers
 * (ending soonest first, never a price), Bestsellers, New launches, Bundles, All products and its
 * latest letters. Each section hides when empty. Prices only for price roles; never stock.
 */
export function BrandStorePage({ slug }: { slug: string }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const q = useBrandStore(slug, group);
  // The last store shown stays while a chip's narrower read loads.
  const [last, setLast] = useState<{ d: Store; asOf: string } | null>(null);
  useEffect(() => {
    if (q.state === 'ok' && q.data && q.asOf) setLast({ d: q.data, asOf: q.asOf });
  }, [q.state, q.data, q.asOf]);
  const d = (q.state === 'ok' ? q.data : undefined) ?? last?.d;
  useUsageView('brand_view', d ? slug : null);
  const mark = useSectionMark(slug);
  const letters = useBrandLetters(d?.brand.code);
  if (!d)
    return (
      <section className="page bs" aria-label="Brand store">
        {q.state === 'loading' ? <Skeleton rows={6} /> : <CatalogueNotice q={q} />}
      </section>
    );

  const sections = brandStoreSections(d, letters?.length ?? null);
  const see = (s: BrandStoreSection) => listHash(brandSectionQuery(slug, s, group) ?? {});
  const onGroup = (g: string | undefined) => {
    mark('groups');
    setGroup(g);
  };

  return (
    <section
      className={cx('page bs', q.state === 'loading' && 'is-busy')}
      aria-labelledby="t-brand"
    >
      <StoreHead d={d} group={group} onGroup={onGroup} />
      {sections.includes('offers') && (
        <section
          className="mod bs-sec"
          aria-labelledby="h-bs-offers"
          onClickCapture={() => mark('offers')}
        >
          <SectionHeader
            id="h-bs-offers"
            title={BRAND_STORE_TITLE.offers}
            href={`#offers?brand=${slug}`}
          />
          <ul className="orail" aria-label={BRAND_STORE_TITLE.offers}>
            {d.offers.map((o) => (
              <OfferCard key={o.id} o={o} />
            ))}
          </ul>
        </section>
      )}
      {sections.includes('bestsellers') && (
        <Rail
          id="bestsellers"
          title={BRAND_STORE_TITLE.bestsellers}
          items={d.bestsellers}
          href={see('bestsellers')}
          mark={() => mark('bestsellers')}
        />
      )}
      {sections.includes('new') && (
        <Rail
          id="new"
          title={BRAND_STORE_TITLE.new}
          items={d.newLaunches}
          href={see('new')}
          mark={() => mark('new')}
        />
      )}
      {sections.includes('bundles') && (
        <Rail
          id="bundles"
          title={BRAND_STORE_TITLE.bundles}
          items={d.bundles}
          href={see('bundles')}
          mark={() => mark('bundles')}
        />
      )}
      {sections.includes('all') && (
        <AllProducts slug={slug} group={group} total={d.total} mark={() => mark('all')} />
      )}
      {sections.includes('letters') && letters && (
        <section
          className="mod bs-sec"
          aria-labelledby="h-bs-letters"
          onClickCapture={() => mark('letters')}
        >
          <SectionHeader
            id="h-bs-letters"
            title={BRAND_STORE_TITLE.letters}
            href={`#letters?brand=${encodeURIComponent(d.brand.code)}`}
          />
          <ul className="lt-list">
            {letters.slice(0, BRAND_STORE_LETTERS).map((l) => (
              <LetterRow key={l.id} l={l} />
            ))}
          </ul>
        </section>
      )}
      <CatalogueAsOf asOf={q.asOf ?? last?.asOf} />
    </section>
  );
}
