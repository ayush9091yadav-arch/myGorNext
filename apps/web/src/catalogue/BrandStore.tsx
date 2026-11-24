import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  BRAND,
  BRAND_STORE_LETTERS,
  BRAND_STORE_TILES_MAX,
  BRAND_STORE_TITLE,
  LettersResponse,
  NO_PRICE_ROLE as NO_PRICE,
  PREFETCH_MAX,
  ProductsResponse,
  SORT_LABEL,
  brandCountLine,
  brandCountLineShort,
  brandPageTitle,
  brandRails,
  brandSearchHint,
  storeCardBadges,
  brandSearchLabel,
  brandSectionQuery,
  brandStoreSections,
  brandTabs,
  can,
  listSorts,
  productsText,
  sortAllowed,
  wordmark,
  kitByKey,
  welcomeTitle,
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
import { BrandLogo } from './BrandLogo';
import { HeroCarousel, ShowcaseBanners } from './BrandShowcase';
import { CATEGORY_GLYPH } from './CategoryGrid';
import { CatalogueAsOf, CatalogueNotice, Photo, ProductCard } from './ProductCard';
import { listHash, productsPath, useBrandStore, useCatalogueQuery } from './useCatalogue';
import './brand-store.css';

/**
 * Ruling 418: a section the person followed, once per section and visit (a usage event on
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
    <section
      className={`mod bs-sec bs-rail-${id}`}
      aria-labelledby={`h-bs-${id}`}
      onClickCapture={mark}
    >
      <SectionHeader id={`h-bs-${id}`} title={title} href={href} />
      <ul className="prail" aria-label={title}>
        {items.map((p, i) => (
          <ProductCard
            key={p.id}
            p={p}
            prefetch={i < PREFETCH_MAX}
            badges={storeCardBadges(p, id)}
          />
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
  title,
  total,
  mark,
}: {
  slug: string;
  group?: string;
  /** "All products", or the picked group's name (Ruling 421). */
  title: string;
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
          {title} <span className="sec-count">{productsText(total)}</span>
        </h2>
        {/* Ruling 421: no sort or filters for a handful of products */}
        {total >= 4 && (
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
        )}
      </div>
      {q.state === 'loading' ? (
        <Skeleton rows={3} className="skel-cards" />
      ) : (
        <CatalogueNotice q={q} />
      )}
      {data && (
        <ul className="pgrid" aria-label={title}>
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

/** The app's sticky band's height, so the store's bar sticks right under it. */
function useBandHeight(): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const band = document.querySelector('.band');
    if (!band) return;
    const read = () => setH(Math.round(band.getBoundingClientRect().height));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(band);
    return () => ro.disconnect();
  }, []);
  return h;
}

/** Ruling 421: the browser tab reads "HP | myGroNext" while the store is open. */
function usePageTitle(name: string | undefined) {
  useEffect(() => {
    if (!name) return;
    document.title = brandPageTitle(name);
    return () => {
      document.title = BRAND.name;
    };
  }, [name]);
}

/** The brand's wordmark tile (no logo until a brand confirms one, decision 105). */
function Wordmark({ name }: { name: string }) {
  // a wide box, like Amazon's logo slot: 96 x 56 on a phone, 128 x 72 from 768px
  const sizes = [
    ['bs-mark-s', wordmark(name, 96, 56)],
    ['bs-mark-l', wordmark(name, 128, 72)],
  ] as const;
  return (
    <span className="bs-mark" aria-hidden="true">
      {sizes.map(([cls, w]) => (
        <span key={cls} className={cls} style={{ fontSize: `${w.size}px` }}>
          {w.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </span>
      ))}
    </span>
  );
}

/** The brand's search: the field (in the bar, or in the panel when there are no tabs). */
function SearchForm({
  d,
  field,
  onClose,
}: {
  d: Store;
  field?: RefObject<HTMLInputElement | null>;
  onClose?: () => void;
}) {
  const [words, setWords] = useState('');
  const label = brandSearchLabel(d.brand.name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = words.trim();
    if (q) window.location.hash = listHash({ q, brand: d.brand.slug });
  };
  return (
    <form className="bs-search" role="search" onSubmit={submit}>
      <input
        ref={field}
        type="search"
        aria-label={label}
        placeholder={brandSearchHint(d.brand.name)}
        value={words}
        maxLength={120}
        enterKeyHint="search"
        onChange={(e) => setWords(e.target.value)}
      />
      <button type="submit" className="bs-search-go" aria-label="Search">
        <Icon name="search" size={20} />
      </button>
      {onClose && (
        <button
          type="button"
          className="bs-search-close"
          aria-label="Close search"
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
      )}
    </form>
  );
}

/**
 * Ruling 421: the brand panel (Amazon's store header without the lifestyle art): the wordmark
 * tile, the brand's name, the real count line and, on a wider screen, a real photo of each top
 * group (each narrows the store to its group).
 */
function StoreHero({
  d,
  group,
  onGroup,
}: {
  d: Store;
  group: string | undefined;
  onGroup: (g: string) => void;
}) {
  const priced = can(useMe().role, 'catalogue.price');
  // the photos repeat the category tiles, so they show only where the tiles do not (more than
  // 4 groups, or a group picked)
  const shots =
    d.groups.length > 4 || group !== undefined
      ? d.groups.filter((g) => g.photo !== null).slice(0, 4)
      : [];
  const tabs = brandTabs(d).length > 0;
  const kit = kitByKey(d.showcase.kit ?? '');
  if (kit !== null) return <WelcomeHeader d={d} tabs={tabs} priced={priced} />;
  return (
    <header
      className={cx('mod bs-hero', !tabs && 'has-search', shots.length > 0 && 'has-shots')}
      aria-labelledby="t-brand"
    >
      <Wordmark name={d.brand.name} />
      <div className="bs-id">
        <h1 id="t-brand" className="bs-name" tabIndex={-1}>
          {d.brand.name}
        </h1>
        <p className="bs-line">
          <span className="bs-line-l">{brandCountLine(d)}</span>
          <span className="bs-line-s" aria-hidden="true">
            {brandCountLineShort(d)}
          </span>
        </p>
        {!priced && <p className="bs-note">{NO_PRICE}</p>}
      </div>
      {shots.length > 0 && (
        <ul className="bs-shots" aria-label={`${d.brand.name} by type`}>
          {shots.map((g) => (
            <li key={g.slug}>
              <button
                type="button"
                aria-label={`${g.name}, ${productsText(g.count)}`}
                onClick={() => onGroup(g.slug)}
              >
                <Photo id={g.photo?.id} alt="" eager />
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* one group: no tabs, so no bar; the search sits in the panel */}
      {!tabs && <SearchForm d={d} />}
    </header>
  );
}

/**
 * Ruling 423: Amazon's "Welcome to HP": the brand's official logo on the left, the big bold title
 * and the real count line, and the brand's colours as a slanted accent shape on the right edge.
 * A brand without a logo keeps its wordmark tile.
 */
function WelcomeHeader({ d, tabs, priced }: { d: Store; tabs: boolean; priced: boolean }) {
  const kit = kitByKey(d.showcase.kit ?? '')!;
  // two sizes, as the wordmark tile: the phone's box and the wide screen's
  const logo = (
    <>
      <BrandLogo
        slug={d.brand.slug}
        box={{ w: 84, h: 48 }}
        fill={0.5}
        src={d.showcase.logo}
        className="blogo bsw-logo-s"
      />
      <BrandLogo
        slug={d.brand.slug}
        box={{ w: 140, h: 76 }}
        fill={0.42}
        src={d.showcase.logo}
        className="blogo bsw-logo-l"
      />
    </>
  );
  return (
    <header className={cx('mod bs-hero bsw', !tabs && 'has-search')} aria-labelledby="t-brand">
      <span className="bsw-logo">
        {d.showcase.logo || kit.logo !== null ? logo : <Wordmark name={kit.name} />}
      </span>
      <div className="bs-id">
        <h1 id="t-brand" className="bsw-title" tabIndex={-1}>
          {welcomeTitle(kit.name)}
        </h1>
        <p className="bs-line">
          <span className="bs-line-l">{brandCountLine(d)}</span>
          <span className="bs-line-s" aria-hidden="true">
            {brandCountLineShort(d)}
          </span>
        </p>
        {!priced && <p className="bs-note">{NO_PRICE}</p>}
      </div>
      <svg
        className="bsw-shape"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polygon points="58,0 100,0 100,100 18,100" fill={kit.color} />
        <polygon points="44,0 51,0 11,100 4,100" fill={kit.accent} />
      </svg>
      {!tabs && <SearchForm d={d} />}
    </header>
  );
}

/**
 * Ruling 421: the store's bar, sticky under the app's band: the tabs (All, the groups, Offers)
 * and the brand's search. On a phone the tabs scroll sideways and the search opens over them.
 */
function StoreBar({
  d,
  group,
  onGroup,
  onOffers,
}: {
  d: Store;
  group: string | undefined;
  onGroup: (g: string | undefined) => void;
  onOffers: () => void;
}) {
  const tabs = brandTabs(d);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  // the picked tab stays in view on a phone
  useEffect(() => {
    const on = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    on?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [group]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[(at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus();
  };
  const groupTabs = tabs.filter((t) => t.key !== 'offers');

  return (
    <nav className={cx('bs-bar', open && 'is-searching')} aria-label={`${d.brand.name} store menu`}>
      <div className="bs-tabs-wrap">
        {groupTabs.length > 0 && (
          <div
            ref={list}
            className="bs-tabs"
            role="tablist"
            aria-label={`${d.brand.name} store`}
            onKeyDown={keys}
          >
            {groupTabs.map((t) => {
              const g = 'group' in t ? t.group : undefined;
              const on = group === g;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  className="bs-tab"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  onClick={() => onGroup(g)}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        )}
        {tabs.some((t) => t.key === 'offers') && (
          <button type="button" className="bs-tab bs-tab-offers" onClick={onOffers}>
            Offers
          </button>
        )}
      </div>
      <button
        type="button"
        className="bs-search-open"
        aria-label="Open search"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size={22} />
      </button>
      <SearchForm d={d} field={field} onClose={() => setOpen(false)} />
    </nav>
  );
}

/** Ruling 421: "Shop by category", a tile per group with a real product photo of it. */
function CategoryTiles({ d, onGroup }: { d: Store; onGroup: (g: string) => void }) {
  const tiles = d.groups.slice(0, BRAND_STORE_TILES_MAX);
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  return (
    <section className="mod bs-sec" aria-labelledby="h-bs-groups">
      <SectionHeader
        id="h-bs-groups"
        title={BRAND_STORE_TITLE.groups}
        href={d.groups.length > tiles.length ? listHash({ brand: d.brand.slug }) : undefined}
        linkLabel="See all categories"
      />
      <ul className={cx('bs-tiles', tiles.length === 3 && 'is-three')}>
        {tiles.map((g) => (
          <li key={g.slug}>
            <button
              type="button"
              aria-label={`${g.name}, ${productsText(g.count)}`}
              onClick={() => onGroup(g.slug)}
            >
              <Photo id={g.photo?.id} alt="" glyph={glyph} />
              <span className="bs-tile-name" aria-hidden="true">
                {g.name}
              </span>
              <span className="bs-tile-n" aria-hidden="true">
                {productsText(g.count)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Ruling 418, as Amazon's brand stores (Ruling 421; `#brand/<slug>`): the brand panel, the
 * sticky store bar (tabs and search), the brand's live offers (ending soonest first, never a
 * price), Shop by category, Bestsellers, New launches, Bundles (a product in one rail only),
 * All products and its latest letters. Each section hides when empty. Prices only for price
 * roles; never stock; no ratings.
 */
export function BrandStorePage({ slug }: { slug: string }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const q = useBrandStore(slug, group);
  // The last store shown stays while a tab's narrower read loads.
  const [last, setLast] = useState<{ d: Store; asOf: string } | null>(null);
  useEffect(() => {
    if (q.state === 'ok' && q.data && q.asOf) setLast({ d: q.data, asOf: q.asOf });
  }, [q.state, q.data, q.asOf]);
  const d = (q.state === 'ok' ? q.data : undefined) ?? last?.d;
  useUsageView('brand_view', d ? slug : null);
  usePageTitle(d?.brand.name);
  const mark = useSectionMark(slug);
  const letters = useBrandLetters(d?.brand.code);
  const top = useBandHeight();
  const page = useRef<HTMLElement>(null);
  if (!d)
    return (
      <section className="page bs" aria-label="Brand store">
        {q.state === 'loading' ? <Skeleton rows={6} /> : <CatalogueNotice q={q} />}
      </section>
    );

  const sections = brandStoreSections(d, letters?.length ?? null, group);
  const rails = brandRails(d);
  const see = (s: BrandStoreSection) => listHash(brandSectionQuery(slug, s, group) ?? {});
  const picked = d.groups.find((g) => g.slug === group);
  // one offer beside a few category tiles share a row on a wide screen
  const pair =
    sections.includes('offers') &&
    sections.includes('groups') &&
    d.offers.length === 1 &&
    d.groups.length <= 4;
  // Back to the top of the store's content when the bar is stuck (no jump otherwise).
  const toContent = () => {
    const hero = page.current?.querySelector<HTMLElement>('.bs-hero');
    if (!hero) return;
    const y = hero.getBoundingClientRect().bottom + window.scrollY - top;
    if (window.scrollY > y) window.scrollTo?.({ top: y });
  };
  const onGroup = (g: string | undefined) => {
    mark('groups');
    setGroup(g);
    toContent();
  };
  const onOffers = () => {
    mark('offers');
    document.getElementById('bs-offers')?.scrollIntoView?.({ block: 'start' });
  };

  return (
    <section
      ref={page}
      className={cx('page bs', q.state === 'loading' && 'is-busy')}
      aria-labelledby="t-brand"
      style={{ '--bs-top': `${top}px` } as CSSProperties}
    >
      <StoreHero d={d} group={group} onGroup={onGroup} />
      {brandTabs(d).length > 0 && (
        <StoreBar d={d} group={group} onGroup={onGroup} onOffers={onOffers} />
      )}
      {group === undefined && (
        <HeroCarousel d={d} slides={d.showcase.slides} mark={() => mark('showcase')} />
      )}
      <div className={cx('bs-pair', pair && 'is-pair')}>
        {sections.includes('offers') && (
          <section
            id="bs-offers"
            className="mod bs-sec"
            aria-labelledby="h-bs-offers"
            onClickCapture={() => mark('offers')}
          >
            <SectionHeader
              id="h-bs-offers"
              title={BRAND_STORE_TITLE.offers}
              href={d.offers.length > 3 ? `#offers?brand=${slug}` : undefined}
            />
            <ul
              className={d.offers.length === 1 ? 'bs-offer-one' : 'orail bs-offers'}
              aria-label={BRAND_STORE_TITLE.offers}
            >
              {d.offers.map((o) => (
                <OfferCard key={o.id} o={o} inStore />
              ))}
            </ul>
          </section>
        )}
        {sections.includes('groups') && <CategoryTiles d={d} onGroup={onGroup} />}
      </div>
      {sections.includes('showcase') && (
        <ShowcaseBanners d={d} group={group} mark={() => mark('showcase')} />
      )}
      {sections.includes('bestsellers') && (
        <Rail
          id="bestsellers"
          title={BRAND_STORE_TITLE.bestsellers}
          items={rails.bestsellers}
          href={see('bestsellers')}
          mark={() => mark('bestsellers')}
        />
      )}
      {sections.includes('new') && (
        <Rail
          id="new"
          title={BRAND_STORE_TITLE.new}
          items={rails.newLaunches}
          href={see('new')}
          mark={() => mark('new')}
        />
      )}
      {sections.includes('bundles') && (
        <Rail
          id="bundles"
          title={BRAND_STORE_TITLE.bundles}
          items={rails.bundles}
          href={see('bundles')}
          mark={() => mark('bundles')}
        />
      )}
      {sections.includes('all') && (
        <AllProducts
          slug={slug}
          group={group}
          title={picked?.name ?? BRAND_STORE_TITLE.all}
          total={d.total}
          mark={() => mark('all')}
        />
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
