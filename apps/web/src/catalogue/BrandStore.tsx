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
  brandCountLineShort,
  brandPageTitle,
  brandSearchHint,
  brandSearchLabel,
  brandStoreSections,
  brandTabs,
  can,
  listSorts,
  productsText,
  sortAllowed,
  wordmark,
  kitByKey,
  brandRails,
  brandSectionQuery,
  storeCardBadges,
  inkOn,
  heroPhotos,
  railIds,
  storeLook,
  storeRanges,
  type StoreRange,
  type StoreLook,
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
import { CATEGORY_GLYPH } from './CategoryGrid';
import { CatalogueAsOf, CatalogueNotice, Photo, ProductCard } from './ProductCard';
import { listHash, productsPath, useBrandStore, useCatalogueQuery } from './useCatalogue';
import './brand-store.css';
import './brand-identity.css';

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
        {/* Fable 24-11: the same sort and filters in every store (was hidden under 4) */}
        {total > 0 && (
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

/** The store's colours as CSS custom properties (Ruling 441: the brand kit's own). */
const lookVars = (l: StoreLook): CSSProperties =>
  ({
    '--bs-band': l.band,
    '--bs-band-ink': l.bandInk,
    '--bs-soft': l.soft,
    '--bs-soft2': l.soft2,
  }) as CSSProperties;

/**
 * Ruling 441 (owner 25-11-2026, "ours is very bland"), as the hero of amazon.in/stores/HP: a
 * full-width banner. The brand's colour block holds the official logo in its white slot, the
 * name, the real count line and "Shop all"; beside it (below it on a phone) a soft panel in the
 * brand's colour shows up to three real catalogue photos of its range. No lifestyle picture, no
 * brand art, no "Welcome to" (Ruling 440 stays); a customer offer is a quiet link only.
 */
function StoreHero({
  d,
  look,
  onAll,
  onOffers,
}: {
  d: Store;
  look: StoreLook;
  onAll: () => void;
  onOffers: () => void;
}) {
  const priced = can(useMe().role, 'catalogue.price');
  const kit = kitByKey(d.showcase.kit ?? '');
  const name = kit?.name ?? d.brand.name;
  const hasLogo = d.showcase.logo !== null || (kit !== null && kit.logo !== null);
  const photos = heroPhotos(d);
  const total = d.groups.reduce((n, g) => n + g.count, 0) || d.total;
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  return (
    <header
      className={cx('mod bs-hero', photos.length === 0 && 'no-shelf')}
      aria-labelledby="t-brand"
      style={lookVars(look)}
    >
      <div className="bs-hero-band">
        <div className="bs-hero-id">
          {hasLogo ? (
            <span className="bs-logo">
              {/* two sizes: the phone's slot and the wide screen's */}
              <BrandLogo
                slug={d.brand.slug}
                box={{ w: 84, h: 42 }}
                fill={0.8}
                src={d.showcase.logo}
                className="blogo bs-logo-s"
              />
              <BrandLogo
                slug={d.brand.slug}
                box={{ w: 112, h: 56 }}
                fill={0.8}
                src={d.showcase.logo}
                className="blogo bs-logo-l"
              />
            </span>
          ) : (
            <Wordmark name={name} />
          )}
          <div className="bs-id">
            <h1 id="t-brand" className="bs-name" tabIndex={-1}>
              {name}
            </h1>
            <p className="bs-line">{brandCountLineShort(d)}</p>
          </div>
        </div>
        {!priced && <p className="bs-note">{NO_PRICE}</p>}
        <div className="bs-hero-acts">
          <button type="button" className="btn primary bs-hero-all" onClick={onAll}>
            Shop all {productsText(total)}
          </button>
          {d.offers.length > 0 && (
            <button type="button" className="bs-hero-offers" onClick={onOffers}>
              {d.offers.length === 1 ? '1 customer offer' : `${d.offers.length} customer offers`}
              <Icon name="chevron" size={16} />
            </button>
          )}
        </div>
      </div>
      {photos.length > 0 && (
        <div className="bs-hero-shelf" aria-hidden="true">
          <ul className={`bs-hero-shots n-${photos.length}`}>
            {photos.map((id) => (
              <li key={id}>
                <Photo id={id} alt="" glyph={glyph} eager />
              </li>
            ))}
          </ul>
        </div>
      )}
    </header>
  );
}

/**
 * Ruling 441: "Shop by category" as Amazon's category banners: a big tile per group on a soft
 * panel in the brand's colours (taking turns), its name, the real count and "Shop now", with its
 * real catalogue photo large (or the honest grey box with the category's outline icon). A tile
 * opens its group, as its tab does.
 */
function CategoryTiles({
  d,
  look,
  onGroup,
}: {
  d: Store;
  look: StoreLook;
  onGroup: (g: string) => void;
}) {
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const tiles = d.groups.slice(0, BRAND_STORE_TILES_MAX);
  return (
    <section className="mod bs-sec" aria-labelledby="h-bs-groups" style={lookVars(look)}>
      <SectionHeader id="h-bs-groups" title={BRAND_STORE_TITLE.groups} />
      <ul className={cx('bs-tiles', tiles.length <= 3 ? 'is-wide' : 'is-many')}>
        {tiles.map((g, i) => (
          <li key={g.slug} className={i % 2 === 1 ? 'is-alt' : undefined}>
            <button type="button" onClick={() => onGroup(g.slug)}>
              <span className="bs-tile-text">
                <span className="bs-tile-name">{g.name}</span>
                <span className="bs-tile-n">{productsText(g.count)}</span>
                <span className="bs-tile-go" aria-hidden="true">
                  Shop now
                  <Icon name="chevron" size={14} />
                </span>
              </span>
              <Photo id={g.photo?.id} alt="" glyph={glyph} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Ruling 441: "Shop by range" (Amazon's "shop by series"): a colour block per sub-brand line,
 * Gaming or big category, in the line's own colour (or the brand's), its name, the real models
 * and spec range, a yellow "Shop <range>", and its products as the usual cards. A range without
 * products of its own here shows its real catalogue photos on a soft panel. Never brand art.
 */
function StoreRanges({
  ranges,
  look,
  mark,
}: {
  ranges: readonly StoreRange[];
  look: StoreLook;
  mark: () => void;
}) {
  return (
    <section
      className="mod bs-sec bs-ranges"
      aria-labelledby="h-bs-ranges"
      onClickCapture={mark}
      style={lookVars(look)}
    >
      <SectionHeader id="h-bs-ranges" title={BRAND_STORE_TITLE.showcase} />
      <div className="bs-range-list">
        {ranges.map((r) => (
          <article
            key={r.key}
            className={cx('bs-range', r.products.length === 0 && 'is-photos')}
            aria-labelledby={`h-r-${r.key}`}
            style={{ '--rc': r.color, '--rc-ink': inkOn(r.color) } as CSSProperties}
          >
            <div className="bs-range-band">
              <h3 id={`h-r-${r.key}`} className="bs-range-name">
                {r.title}
              </h3>
              {r.tagline && <p className="bs-range-line">{r.tagline}</p>}
              <a className="btn primary bs-range-go" href={listHash(r.query)}>
                Shop {r.title}
              </a>
            </div>
            {r.products.length > 0 ? (
              <ul className="prail bs-range-items" aria-label={r.title}>
                {r.products.map((p) => (
                  <ProductCard key={p.id} p={p} badges={storeCardBadges(p, 'showcase')} />
                ))}
              </ul>
            ) : (
              <div className="bs-range-shelf" aria-hidden="true">
                <ul className={`bs-hero-shots n-${Math.min(r.photos.length, 3)}`}>
                  {r.photos.slice(0, 3).map((id) => (
                    <li key={id}>
                      <Photo id={id} alt="" />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

/** Ruling 440: a row of product cards (Bestsellers, New launches), "See all" on its list. */
function StoreRail({
  slug,
  section,
  items,
  mark,
}: {
  slug: string;
  section: 'bestsellers' | 'new';
  items: readonly Card[];
  mark: () => void;
}) {
  const id = `h-bs-${section}`;
  const q = brandSectionQuery(slug, section);
  return (
    <section className="mod bs-sec bs-rail" aria-labelledby={id} onClickCapture={mark}>
      <SectionHeader
        id={id}
        title={BRAND_STORE_TITLE[section]}
        href={q ? listHash(q) : undefined}
      />
      <ul className="prail" aria-label={BRAND_STORE_TITLE[section]}>
        {items.map((p, i) => (
          <ProductCard
            key={p.id}
            p={p}
            badges={storeCardBadges(p, section)}
            prefetch={i < PREFETCH_MAX}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Ruling 421: the store's bar, sticky under the app's band: the tabs (All, the groups, Customer
 * offers; review P1 points 34-35: the store's one slim category row, and the offers' only place)
 * and the brand's search. On a phone the tabs scroll sideways and the search opens over them.
 */
function StoreBar({
  d,
  group,
  offers,
  onGroup,
  onOffers,
}: {
  d: Store;
  group: string | undefined;
  /** The Customer offers tab is open. */
  offers: boolean;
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
  }, [group, offers]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[(at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus();
  };
  // review P1 (Fable 24-11): when the row scrolls, a fade and a "more" chevron at its edge say so
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    check();
    el.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      el.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, [tabs.length]);

  return (
    <nav className={cx('bs-bar', open && 'is-searching')} aria-label={`${d.brand.name} store menu`}>
      <div className={cx('bs-tabs-box', more && 'has-more')}>
        <div ref={scroller} className="bs-tabs-wrap">
          <div
            ref={list}
            className="bs-tabs"
            role="tablist"
            aria-label={`${d.brand.name} store`}
            onKeyDown={keys}
          >
            {tabs.map((t) => {
              const g = 'group' in t ? t.group : undefined;
              const isOffers = t.key === 'offers';
              const on = isOffers ? offers : !offers && group === g;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  className={cx('bs-tab', isOffers && 'bs-tab-offers')}
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  onClick={() => (isOffers ? onOffers() : onGroup(g))}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
        {more && (
          <button
            type="button"
            className="bs-tabs-more"
            aria-label="More store tabs"
            tabIndex={-1}
            onClick={() =>
              scroller.current?.scrollBy?.({
                left: scroller.current.clientWidth * 0.7,
                behavior: 'smooth',
              })
            }
          >
            <Icon name="chevron" size={18} />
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

/**
 * Ruling 418, as Amazon's brand stores (Rulings 421, 440; `#brand/<slug>`): the white header
 * (logo, name, count), the sticky store bar (tabs and search), then "Shop by category" (a real
 * catalogue photo per group), the Bestsellers and New launches rows, the grid with its sort and
 * filters ("All products", or the picked group) and the brand's latest letters. No brand art,
 * stage or "About" range (Ruling 440). The brand's customer offers are only on the "Customer
 * offers" tab. Prices only for price roles; never stock; no ratings.
 */
export function BrandStorePage({ slug }: { slug: string }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [offers, setOffers] = useState(false);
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

  const sections = brandStoreSections(
    d,
    letters?.length ?? null,
    group,
    offers ? 'offers' : 'grid',
  );
  const rails = brandRails(d);
  const look = storeLook(kitByKey(d.showcase.kit ?? ''));
  const ranges = sections.includes('showcase') ? storeRanges(d, group, railIds(d)) : [];
  const picked = d.groups.find((g) => g.slug === group);
  // Back to the top of the store's content when the bar is stuck (no jump otherwise).
  const toContent = () => {
    const hero = page.current?.querySelector<HTMLElement>('.bs-hero');
    if (!hero) return;
    const y = hero.getBoundingClientRect().bottom + window.scrollY - top;
    if (window.scrollY > y) window.scrollTo?.({ top: y });
  };
  const onGroup = (g: string | undefined) => {
    mark('groups');
    setOffers(false);
    setGroup(g);
    toContent();
  };
  const onOffers = () => {
    mark('offers');
    setOffers(true);
    toContent();
  };

  return (
    <section
      ref={page}
      className={cx('page bs', q.state === 'loading' && 'is-busy')}
      aria-labelledby="t-brand"
      // owner 27-11 ("stores look generic"): the brand's colours reach the whole store (bar,
      // section marks, rail panels), not the hero alone
      style={{ ...lookVars(look), '--bs-top': `${top}px` } as CSSProperties}
    >
      <StoreHero
        d={d}
        look={look}
        onAll={() => {
          // "Shop all": the whole brand's grid (a picked group is let go first)
          if (group !== undefined || offers) onGroup(undefined);
          page.current
            ?.querySelector<HTMLElement>('.bs-all')
            ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }}
        onOffers={onOffers}
      />
      {/* Fable 24-11: every store has the bar (All at least) and its search in it */}
      <StoreBar d={d} group={group} offers={offers} onGroup={onGroup} onOffers={onOffers} />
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
      {sections.includes('groups') && <CategoryTiles d={d} look={look} onGroup={onGroup} />}
      {sections.includes('bestsellers') && (
        <StoreRail
          slug={slug}
          section="bestsellers"
          items={rails.bestsellers}
          mark={() => mark('bestsellers')}
        />
      )}
      {ranges.length > 0 && (
        <StoreRanges ranges={ranges} look={look} mark={() => mark('showcase')} />
      )}
      {sections.includes('new') && (
        <StoreRail slug={slug} section="new" items={rails.newLaunches} mark={() => mark('new')} />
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
