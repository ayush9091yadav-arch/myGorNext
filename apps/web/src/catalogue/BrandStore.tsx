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
  welcomeTitle,
  storeBands,
  aboutRangeLabel,
  artImage,
  storeStage,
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
import { ArtPicture, HeroCarousel, ShowcaseBanners } from './BrandShowcase';
import { CatalogueAsOf, CatalogueNotice, ProductCard } from './ProductCard';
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

/**
 * Ruling 421: the brand panel (Amazon's store header without the lifestyle art): the wordmark
 * tile, the brand's name and the real count line. Review P1 point 34: no photo per group here
 * (the tabs are the store's one category row).
 */
function StoreHero({ d }: { d: Store }) {
  const priced = can(useMe().role, 'catalogue.price');
  const kit = kitByKey(d.showcase.kit ?? '');
  if (kit !== null) return <WelcomeHeader d={d} priced={priced} />;
  return (
    <header className="mod bs-hero" aria-labelledby="t-brand">
      <Wordmark name={d.brand.name} />
      <div className="bs-id">
        <h1 id="t-brand" className="bs-name" tabIndex={-1}>
          {d.brand.name}
        </h1>
        {/* Fable 24-11: one subtitle at every width (the tabs name the groups) */}
        <p className="bs-line">{brandCountLineShort(d)}</p>
        {!priced && <p className="bs-note">{NO_PRICE}</p>}
      </div>
    </header>
  );
}

/** Today's date (local), for the store header's picture of the day. */
const today = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Ruling 423: Amazon's "Welcome to HP": the brand's official logo, the big bold title and the
 * real count line. Ruling 429 (Showroom Phase 3): on a stage, 160 px on a phone and 240 px on a
 * computer: the brand's own key visual (never the one its carousel shows) under the dark scrim,
 * or a lit stage (#0B0F14 and the brand's glow) with none; the logo on a white chip. A brand
 * without a logo keeps its wordmark tile.
 */
function WelcomeHeader({ d, priced }: { d: Store; priced: boolean }) {
  const kit = kitByKey(d.showcase.kit ?? '')!;
  const shown = d.showcase.slides.flatMap((s) => (s.image ? [s.image.wide, s.image.narrow] : []));
  const stage = storeStage(kit.key, shown, today());
  // two sizes: the phone's chip and the wide screen's
  const logo = (
    <>
      <BrandLogo
        slug={d.brand.slug}
        box={{ w: 84, h: 28 }}
        fill={0.8}
        src={d.showcase.logo}
        className="blogo bsw-logo-s"
      />
      <BrandLogo
        slug={d.brand.slug}
        box={{ w: 120, h: 40 }}
        fill={0.8}
        src={d.showcase.logo}
        className="blogo bsw-logo-l"
      />
    </>
  );
  return (
    <header
      className={cx('mod bs-hero bsw', stage.art !== null && 'has-art')}
      aria-labelledby="t-brand"
      style={{ '--bsw-glow': stage.glow } as CSSProperties}
    >
      {stage.art !== null ? (
        <span className="bsw-art" aria-hidden="true">
          <ArtPicture
            img={{ ...artImage(stage.art), alt: '' }}
            sizes="(min-width: 1500px) 1500px, 100vw"
            eager
          />
        </span>
      ) : (
        <span className="bsw-glow" aria-hidden="true" />
      )}
      <span className="bsw-logo">
        {d.showcase.logo || kit.logo !== null ? logo : <Wordmark name={kit.name} />}
      </span>
      <div className="bs-id">
        <h1 id="t-brand" className="bsw-title" tabIndex={-1}>
          {welcomeTitle(kit.name)}
        </h1>
        {/* Fable 24-11: one subtitle at every width (the tabs name the groups) */}
        <p className="bs-line">{brandCountLineShort(d)}</p>
        {!priced && <p className="bs-note">{NO_PRICE}</p>}
      </div>
    </header>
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
  // Ruling 429: a 3 px rule in the brand's colour under the tabs (a brand with a kit)
  const rule = kitByKey(d.showcase.kit ?? '')?.color ?? null;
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
    <nav
      className={cx('bs-bar', open && 'is-searching', rule !== null && 'has-rule')}
      aria-label={`${d.brand.name} store menu`}
      style={rule !== null ? ({ '--bs-rule': rule } as CSSProperties) : undefined}
    >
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
 * Ruling 418, as Amazon's brand stores (Ruling 421; `#brand/<slug>`). Review P1 points 32-35:
 * the brand panel, the sticky store bar (tabs and search), then the grid with its sort and
 * filters ("All products", or the picked group); under it "About <brand>'s range" opens the
 * carousel and the bands (a band only for 4+ models; none in a store under 8 products), then the
 * brand's latest letters. The brand's customer offers are only on the "Customer offers" tab. No
 * Bestsellers / New launches / Bundles rails (the sort and filters do it). Prices only for price
 * roles; never stock; no ratings.
 */
export function BrandStorePage({ slug }: { slug: string }) {
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [offers, setOffers] = useState(false);
  const [about, setAbout] = useState(false);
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
  const bands = storeBands(d, group);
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
      style={{ '--bs-top': `${top}px` } as CSSProperties}
    >
      <StoreHero d={d} />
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
      {sections.includes('all') && (
        <AllProducts
          slug={slug}
          group={group}
          title={picked?.name ?? BRAND_STORE_TITLE.all}
          total={d.total}
          mark={() => mark('all')}
        />
      )}
      {sections.includes('showcase') && (
        <section className="mod bs-sec bs-about" aria-label={aboutRangeLabel(d.brand.name)}>
          <button
            type="button"
            className="bs-about-open"
            aria-expanded={about}
            aria-controls="bs-range"
            onClick={() => {
              mark('showcase');
              setAbout((v) => !v);
            }}
          >
            <span>{aboutRangeLabel(d.brand.name)}</span>
            <Icon name="chevron" size={18} className="bs-about-chev" />
          </button>
          {about && (
            <div id="bs-range" className="bs-range">
              {group === undefined && (
                <HeroCarousel d={d} slides={d.showcase.slides} mark={() => mark('showcase')} />
              )}
              <ShowcaseBanners d={d} sections={bands} mark={() => mark('showcase')} />
            </div>
          )}
        </section>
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
