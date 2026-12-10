import { useShowAll } from './useShowAll';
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
  brandPageTitle,
  brandSearchHint,
  brandSearchLabel,
  brandStoreSections,
  brandTabs,
  can,
  listSorts,
  productsText,
  sortAllowed,
  kitByKey,
  brandRails,
  brandSectionQuery,
  storeCardBadges,
  storeLook,
  storeBanners,
  storeMosaic,
  storeSchemes,
  storeTabMenu,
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
import { CATEGORY_GLYPH } from './CategoryGrid';
import { CatalogueAsOf, CatalogueNotice, Photo, ProductCard } from './ProductCard';
import {
  brandHash,
  listHash,
  productsPath,
  useBrandStore,
  useCatalogueQuery,
} from './useCatalogue';
import { artTopic, useBrandArt } from './brandArt';
import {
  RangeBanners,
  SchemeSpot,
  StoreLifestyle,
  StoreMosaic,
  StoreWelcome,
  Wordmark,
  heroSlideId,
} from './StoreFront';
import { BrandLogo } from './BrandLogo';
import './brand-store.css';
import './brand-identity.css';
import './store-front.css';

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

  const showMore = async (): Promise<boolean> => {
    if (!next || busy) return false;
    setBusy(true);
    setError('');
    try {
      const r = await apiGet(productsPath(query, next), ProductsResponse);
      setMore((m) => ({ items: [...(m?.items ?? []), ...r.data.items], next: r.data.nextCursor }));
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_cursor') {
        setMore(null);
        q.retry();
        return false;
      }
      setError('More products could not be loaded. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const showAll = useShowAll({
    next,
    remaining: (data?.total ?? 0) - items.length,
    busy,
    load: showMore,
    resetKey: productsPath(query),
  });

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
          {next && (
            <button
              type="button"
              className="btn more"
              aria-busy={busy ? 'true' : undefined}
              disabled={busy}
              onClick={showAll.start}
            >
              {busy ? 'Loading…' : 'Show all'}
            </button>
          )}
          {showAll.sentinel && (
            <div ref={showAll.sentinelRef} aria-hidden="true" style={{ height: 1 }} />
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

/**
 * The latest letters of the brand, and GroNext's current scheme letters for it (v3: the spot
 * under the hero), for a role that may read letters (Ruling 401).
 */
function useBrandLetters(code: string | undefined) {
  const may = can(useMe().role, 'letters.view');
  const q = useAccountQuery(may && code ? '/letters' : null, LettersResponse);
  const d = q.state === 'ok' ? q.data : undefined;
  return {
    letters: d && code ? d.letters.filter((l) => l.brandCode === code && !l.older) : null,
    schemes: d && code ? storeSchemes(d.letters, code) : [],
  };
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
 * v3 (owner 27-11, "like amazon"): "Shop by category" as amazon.in/stores/HP's category tiles
 * (HyperX "Microphones", "Headsets"…): the brand's name small, the group's name large, a hairline,
 * then its picture (the demo's lifestyle picture for the group, else its real catalogue photo on
 * the brand's soft colour) and its real count. A tile opens its group, as its tab does.
 */
function CategoryTiles({
  d,
  name,
  art,
  onGroup,
}: {
  d: Store;
  name: string;
  art: ReadonlyMap<string, { src: string; focus?: string }>;
  onGroup: (g: string) => void;
}) {
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const tiles = d.groups.slice(0, BRAND_STORE_TILES_MAX);
  return (
    <section className="mod bs-sec sf-cats" aria-labelledby="h-bs-groups">
      <SectionHeader id="h-bs-groups" title={BRAND_STORE_TITLE.groups} />
      <ul className={cx('sf-cat-tiles', `n-${Math.min(tiles.length, 4)}`)}>
        {tiles.map((g, i) => {
          const pic = art.get(artTopic(g.name));
          return (
            <li key={g.slug} className={i % 2 === 1 ? 'is-alt' : undefined}>
              <button type="button" onClick={() => onGroup(g.slug)}>
                <span className="sf-cat-text">
                  <span className="sf-cat-brand">{name}</span>
                  <span className="sf-cat-name">{groupTitle(d, g)}</span>
                </span>
                <span className={cx('sf-cat-pic', pic && 'has-art')}>
                  {pic ? (
                    <img
                      src={pic.src}
                      alt=""
                      loading="lazy"
                      className={`at-${pic.focus ?? 'center'}`}
                    />
                  ) : (
                    <Photo id={g.photo?.id} alt="" glyph={glyph} />
                  )}
                </span>
                <span className="sf-cat-foot">
                  <span>{productsText(g.count)}</span>
                  <span className="sf-cat-go" aria-hidden="true">
                    Shop now
                    <Icon name="chevron" size={14} />
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A group's plural title from its category range ("Laptops"), else its own name. */
const groupTitle = (d: Store, g: Store['groups'][number]): string =>
  d.showcase.sections.find(
    (s) => s.kind === 'category' && s.groups.length === 1 && s.groups[0] === g.slug,
  )?.title ?? g.name;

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
 * Amazon-v2: share the store (the system sheet where there is one, else the link is copied).
 * The words are the store's name and its link only.
 */
function StoreShare({ slug, name }: { slug: string; name: string }) {
  const [said, setSaid] = useState('');
  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}${brandHash(slug)}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: `${name} store`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setSaid('Link copied');
    } catch {
      /* closed, or no clipboard: nothing to say */
    }
  };
  return (
    <span className="sf-share">
      <button
        type="button"
        className="sf-share-btn"
        aria-label={`Share the ${name} store`}
        onClick={() => void share()}
      >
        <Icon name="share" size={20} />
      </button>
      <span className="sf-share-said" role="status">
        {said}
      </span>
    </span>
  );
}

/**
 * Ruling 421: the store's bar, sticky under the app's band: the tabs (All, the groups, Customer
 * offers; review P1 points 34-35: the store's one slim category row, and the offers' only place)
 * and the brand's search. On a phone the tabs scroll sideways and the search opens over them.
 */
function StoreBar({
  d,
  name,
  hasLogo,
  group,
  offers,
  onGroup,
  onOffers,
}: {
  d: Store;
  /** The brand's display name (the kit's). */
  name: string;
  hasLogo: boolean;
  group: string | undefined;
  /** The Customer offers tab is open. */
  offers: boolean;
  onGroup: (g: string | undefined) => void;
  onOffers: () => void;
}) {
  const tabs = brandTabs(d);
  const [open, setOpen] = useState(false);
  // v3: a group tab's drop-down on a computer (Amazon's "Laptops ▾"): its lines and Gaming
  const [drop, setDrop] = useState<{ group: string; left: number } | null>(null);
  const bar = useRef<HTMLElement>(null);
  const menus = useMemo(
    () => new Map(d.groups.map((g) => [g.slug, storeTabMenu(d, g.slug)] as const)),
    [d],
  );
  const showDrop = (g: string | undefined, el: HTMLElement) => {
    if (g === undefined || (menus.get(g)?.length ?? 0) === 0) return setDrop(null);
    const box = bar.current?.getBoundingClientRect();
    setDrop({ group: g, left: el.getBoundingClientRect().left - (box?.left ?? 0) });
  };
  const [menu, setMenu] = useState(false);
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
    <nav
      ref={bar}
      className={cx('bs-bar', open && 'is-searching')}
      aria-label={`${d.brand.name} store menu`}
      onMouseLeave={() => setDrop(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setDrop(null);
      }}
    >
      {/* Amazon-v2 (owner photo 5): the store's ☰, its categories in a list (a phone) */}
      <div className="sf-menu">
        <button
          type="button"
          className="sf-menu-btn"
          aria-label={`${d.brand.name} store sections`}
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
        >
          <Icon name="menu" size={22} />
        </button>
        {menu && (
          <ul className="sf-menu-list">
            {tabs.map((t) => {
              const g = 'group' in t ? t.group : undefined;
              const isOffers = t.key === 'offers';
              return (
                <li key={t.key}>
                  <button
                    type="button"
                    onClick={() => {
                      setMenu(false);
                      if (isOffers) onOffers();
                      else onGroup(g);
                    }}
                  >
                    {t.label}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {/* amazon.in/stores/HP: the brand's mark and name at the bar's left (a computer) */}
      <button
        type="button"
        className="sf-barbrand"
        aria-label={`${name} store home`}
        onClick={() => onGroup(undefined)}
      >
        <span className="sf-barbrand-mark" aria-hidden="true">
          {hasLogo ? (
            <BrandLogo
              slug={d.brand.slug}
              box={{ w: 44, h: 44 }}
              fill={0.8}
              src={d.showcase.logo}
              className="blogo"
            />
          ) : (
            <Wordmark name={name} />
          )}
        </span>
        <span className="sf-barbrand-name">{name}</span>
      </button>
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
                  onClick={() => {
                    setDrop(null);
                    if (isOffers) onOffers();
                    else onGroup(g);
                  }}
                  onMouseEnter={(e) => showDrop(g, e.currentTarget)}
                  onFocus={(e) => showDrop(g, e.currentTarget)}
                  aria-haspopup={g && menus.get(g)?.length ? 'true' : undefined}
                >
                  {t.label}
                  {g && (menus.get(g)?.length ?? 0) > 0 && (
                    <Icon name="chevron" size={12} className="sf-tab-caret" />
                  )}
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
      {drop && (
        <ul
          className="sf-drop"
          style={{ left: drop.left }}
          aria-label={`${tabs.find((t) => 'group' in t && t.group === drop.group)?.label ?? ''} ranges`}
        >
          {(menus.get(drop.group) ?? []).map((m) => (
            <li key={m.key}>
              <a href={listHash(m.query)} onClick={() => setDrop(null)}>
                <span>{m.label}</span>
                <span className="sf-drop-n">{m.count}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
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
      <StoreShare slug={d.brand.slug} name={d.brand.name} />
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
  const { letters, schemes } = useBrandLetters(d?.brand.code);
  const top = useBandHeight();
  const page = useRef<HTMLElement>(null);
  const art = useBrandArt(slug);
  const priced = can(useMe().role, 'catalogue.price');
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
  // Amazon-v2 (owner 27-11, "for other brand???"): every store, small or large, has its banners
  const ranges = offers ? [] : storeBanners(d, group);
  const picked = d.groups.find((g) => g.slug === group);
  const kit = kitByKey(d.showcase.kit ?? '');
  const name = kit?.name ?? d.brand.name;
  const hasLogo = d.showcase.logo !== null || (kit !== null && kit.logo !== null);
  /** "See products": the whole brand's grid (a picked group is let go first). */
  const shopAll = () => {
    if (group !== undefined || offers) onGroup(undefined);
    page.current
      ?.querySelector<HTMLElement>('.bs-all')
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  // Back to the top of the store's content when the bar is stuck (no jump otherwise).
  const toContent = () => {
    const hero = page.current?.querySelector<HTMLElement>('.sf-welcome');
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
      {/* Amazon-v2 (owner 27-11, the HP store photos): "Welcome to <Brand>", the store bar,
          then the big picture with "See products" */}
      <StoreWelcome d={d} name={name} hasLogo={hasLogo} />
      {/* Fable 24-11: every store has the bar (All at least) and its search in it */}
      <StoreBar
        d={d}
        name={name}
        hasLogo={hasLogo}
        group={group}
        offers={offers}
        onGroup={onGroup}
        onOffers={onOffers}
      />
      {!priced && <p className="bs-note sf-note">{NO_PRICE}</p>}
      {group === undefined && !offers && <StoreLifestyle d={d} art={art} onAll={shopAll} />}
      {/* owner: GroNext's own schemes take the prominent spot, never a brand's consumer offer */}
      {!offers && <SchemeSpot schemes={schemes} />}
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
      {sections.includes('bestsellers') && (
        <StoreRail
          slug={slug}
          section="bestsellers"
          items={rails.bestsellers}
          mark={() => mark('bestsellers')}
        />
      )}
      {/* owner 27-11 (phone as rich as the laptop): the category tiles high up, 2-up on a phone */}
      {sections.includes('groups') && (
        <CategoryTiles d={d} name={name} art={art} onGroup={onGroup} />
      )}
      {ranges.length > 0 && (
        <RangeBanners ranges={ranges} look={look} art={art} mark={() => mark('showcase')} />
      )}
      {/* Amazon's picture mosaic: a split feature picture, then mixed pictures */}
      {group === undefined && !offers && (
        <StoreMosaic tiles={storeMosaic(d, heroSlideId(d, art))} mark={() => mark('showcase')} />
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
