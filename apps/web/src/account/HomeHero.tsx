import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  BANNER_AUTO_MS,
  cardTitle,
  modelText,
  DocumentsResponse,
  HOME_HERO_PATH,
  HomeHero as HomeHeroResponse,
  OrdersResponse,
  OutstandingResponse,
  WishlistResponse,
  bannerAutoAdvance,
  can,
  dayMonth,
  gridLabel,
  heroCards,
  openSplit,
  cardBand,
  heroArtSrc,
  istToday,
  nextBanner,
  shortcutsFor,
  type BannerTarget,
  heroCardKey,
  type HeroCard,
  type HeroStageKey,
  type HomeBanner,
  type Shortcut,
  amountLead,
  brandLogo,
  slideBrandSlug,
  slideLook,
  slideTone,
} from '@mygronext/shared';
import { API_BASE } from '../api/client';
import { BrandLogo, artSrc } from '../catalogue/BrandLogo';
import { CardPrice, Photo, WordClamp } from '../catalogue/ProductCard';
import { listHash, offersHash, productHash, useCatalogueHome } from '../catalogue/useCatalogue';
import { orderingOf } from '../orders/cart';
import { useMe } from '../session';
import { recordUsage } from '../usage';
import { formatInr } from './format';
import { Icon, type IconName } from './icons';
import { SkeletonBlock } from './Skeleton';
import { cx } from './ui';
import { useAccountQuery } from './useAccountQuery';
import './home-hero.css';

/**
 * The rich Home (Ruling 419, owner 23-11-2026: "add image like Amazon, our app is very bland"):
 * under the band, a row of round shortcuts; a hero carousel of banners (managed in
 * content.home_banner with the admin CLI, else made from live data); and a row of white cards
 * over the banner's foot. Never a "Buy for" price or any figure from a brand offer (Ruling 347),
 * never a day goods will come (Ruling 92), never which approval is pending (Ruling 397), no
 * ledger (Ruling 399). Every read goes through the shared cache (Ruling 396).
 */

/** Where a banner opens, as a hash. */
export function bannerHref(t: BannerTarget): string {
  switch (t.type) {
    case 'offer':
      return `#offer/${t.id}`;
    case 'offers':
      return offersHash(t.brand === undefined ? {} : { brand: t.brand });
    case 'brand':
      return listHash({ brand: t.slug });
    case 'category':
      return listHash({ category: t.code });
    case 'product':
      return productHash(t.id);
    case 'bundles':
      return listHash({ has: 'bundle' });
    case 'new':
      return listHash({ new: '1' });
    case 'letter':
      return `#letter/${t.id}`;
  }
}

const SHORTCUT_HREF: Record<Shortcut['key'], string> = {
  offers: offersHash(),
  bundles: listHash({ has: 'bundle' }),
  new: listHash({ new: '1' }),
  wishlist: '#wishlist',
  bought: '#bought',
  orders: '#orders',
  outstanding: '#outstanding',
  letters: '#letters',
  brands: '#shop',
};

const SHORTCUT_ICON: Record<Shortcut['key'], IconName> = {
  offers: 'percent',
  bundles: 'box',
  new: 'sparkle',
  wishlist: 'heart',
  bought: 'repeat',
  orders: 'orders',
  outstanding: 'dues',
  letters: 'documents',
  brands: 'brands',
};

/** The round shortcut row. */
export function ShortcutRow({
  tiles,
}: {
  tiles: readonly (Shortcut & { photo: string | null })[];
}) {
  if (tiles.length === 0) return null;
  return (
    <nav className="hh-shortcuts" aria-label="Shortcuts">
      <ul>
        {tiles.map((x) => (
          <li key={x.key}>
            <a href={SHORTCUT_HREF[x.key]}>
              {/* Ruling 424: one neutral circle for every shortcut; Shop by brand is brand-neutral (owner 24-11) */}
              {/* Amazon-v2 (owner 27-11): each shortcut its own solid colour, as Amazon's circles */}
              <span className={cx('hh-circle', `hh-k-${x.key}`, x.photo !== null && 'has-photo')}>
                {x.photo !== null ? (
                  <Photo id={x.photo} alt="" className="hh-circle-ph" />
                ) : (
                  <Icon name={SHORTCUT_ICON[x.key]} size={26} />
                )}
              </span>
              <span className="hh-label">{x.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Ruling 433: after a manual swipe or a dot, the slider waits this long before moving on. */
const MANUAL_HOLD_MS = 10_000;

type Fit = 'phone' | 'tablet' | 'wide';
const FIT_QUERIES: readonly [Fit, string][] = [
  ['wide', '(min-width: 1200px)'],
  ['tablet', '(min-width: 768px)'],
];
function currentFit(): Fit {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'phone';
  return FIT_QUERIES.find(([, q]) => window.matchMedia(q).matches)?.[0] ?? 'phone';
}
/** A hyphenated word stays on one line in a headline ("front-loaders", never "front-/loaders"). */
const keepWords = (t: string): string => t.replace(/(\w)-(\w)/g, '$1\u2011$2');

/** A brand with a logo file to draw. */
const hasLogoFile = (slug: string): boolean => brandLogo(slug) !== null;

/** The phone layout (under 768), the phone layout scaled by 1.25 (768 to 1199), or a computer's. */
function useFit(): Fit {
  const [fit, setFit] = useState<Fit>(currentFit);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const on = () => setFit(currentFit());
    const mqs = FIT_QUERIES.map(([, q]) => window.matchMedia(q));
    for (const m of mqs) m.addEventListener?.('change', on);
    return () => {
      for (const m of mqs) m.removeEventListener?.('change', on);
    };
  }, []);
  return fit;
}

/** Where a slide opens: a newer slide's own place (a type's list, Buy again), else its target. */
export function slideHref(b: HomeBanner): string {
  if (b.open?.type === 'group') return listHash({ group: b.open.slug });
  if (b.open?.type === 'bought') return '#bought';
  return bannerHref(b.target);
}

/** A slide's light stage: the API's, else by what it is (an older answer). */
export function slideStage(b: HomeBanner): HeroStageKey {
  if (b.stage) return b.stage;
  if (b.id === 'm1') return 'scheme';
  if (b.id === 'new') return 'new';
  if (b.id === 'bundles') return 'it';
  return 'offers';
}

/** The track's left padding (the first slide's inset from the page edge). */
function trackPad(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).paddingLeft) || 0;
}
/** One slide's width and the gap after it: how far one step scrolls. */
function slideStep(el: HTMLElement): number {
  const a = el.children[0] as HTMLElement | undefined;
  const b = el.children[1] as HTMLElement | undefined;
  if (!a) return el.clientWidth;
  return b ? b.offsetLeft - a.offsetLeft : a.offsetWidth;
}

/**
 * The slider (Ruling 433, option A; review points 69 to 75): CSS scroll-snap (one slide a swipe,
 * snapping; a vertical drag scrolls the page), dots, and on a computer two round arrows on hover
 * or focus. It moves on every 5 s with a smooth move (instant with Reduce Motion, which also
 * stops the automatic move); it waits while the pointer, a finger or the focus is on it, while
 * the tab is hidden, and for 10 s after a manual swipe or a dot. One slide: no dots, no arrows,
 * no move. banner_view once per slide shown, banner_click on open.
 */
export function BannerCarousel({ banners }: { banners: readonly HomeBanner[] }) {
  const track = useRef<HTMLUListElement>(null);
  const fit = useFit();
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  const [holdUntil, setHoldUntil] = useState(0);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const shown = banners[Math.min(index, banners.length - 1)];
  useEffect(() => {
    if (!shown || seen.current.has(shown.id)) return;
    seen.current.add(shown.id);
    recordUsage('banner_view', shown.id);
  }, [shown]);

  const goTo = useCallback((i: number, manual: boolean) => {
    const el = track.current;
    if (manual) setHoldUntil(Date.now() + MANUAL_HOLD_MS);
    if (!el) return;
    const slide = el.children[i] as HTMLElement | undefined;
    el.scrollTo({
      left: slide ? slide.offsetLeft - el.offsetLeft - trackPad(el) : 0,
      behavior: reducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  const auto = bannerAutoAdvance({
    count: banners.length,
    reduced: reducedMotion(),
    paused: held,
    hidden,
  });
  useEffect(() => {
    if (!auto) return;
    const wait = Math.max(BANNER_AUTO_MS, holdUntil - Date.now());
    const id = setTimeout(() => goTo(nextBanner(index, banners.length), false), wait);
    return () => clearTimeout(id);
  }, [auto, index, banners.length, goTo, holdUntil]);

  if (banners.length === 0) return null;
  const manual = () => setHoldUntil(Date.now() + MANUAL_HOLD_MS);
  return (
    <section
      className={cx('hh-carousel', 'hh-v2', `fit-${fit}`)}
      aria-roledescription="carousel"
      aria-label="Highlights"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onTouchStart={() => setHeld(true)}
      onTouchEnd={() => {
        setHeld(false);
        manual();
      }}
    >
      <ul
        ref={track}
        className="hh-track"
        onWheel={(e) => {
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) manual();
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const i = Math.min(
            banners.length - 1,
            Math.round(el.scrollLeft / Math.max(slideStep(el), 1)),
          );
          if (i !== index) setIndex(i);
        }}
      >
        {banners.map((b, i) => (
          <BannerSlide
            key={b.id}
            b={b}
            i={i}
            count={banners.length}
            current={i === index}
            fit={fit}
          />
        ))}
      </ul>
      {/* Home preview (owner 11-12-2026): the pager under the slides (the open one a long pill);
          on a computer two round arrows beside them */}
      {banners.length > 1 && (
        <div className="hh2-dots" aria-hidden="true">
          {banners.map((b, i) => (
            <i key={b.id} className={cx('hh2-dot', i === index && 'is-on')} />
          ))}
        </div>
      )}
      {banners.length > 1 && fit === 'wide' && (
        <>
          <button
            type="button"
            className="hh2-arrow is-prev"
            aria-label="Previous slide"
            disabled={index === 0}
            onClick={() => goTo(Math.max(0, index - 1), true)}
          >
            <Icon name="chevron" />
          </button>
          <button
            type="button"
            className="hh2-arrow is-next"
            aria-label="Next slide"
            disabled={index >= banners.length - 1}
            onClick={() => goTo(Math.min(banners.length - 1, index + 1), true)}
          >
            <Icon name="chevron" />
          </button>
        </>
      )}
    </section>
  );
}

/**
 * Home preview, second pass (owner 11-12-2026, as the app): one slide as a brand creative. A deep
 * tone of the brand's colour; the brand's own picture on the subject's side, fading into that
 * tone under the words (or the product cut-out standing large off the edge); the logo small on a
 * white plate; a two-line headline, or the amount leading when the headline has one; one detail
 * line; a small "See offer ›". The whole slide is the link. No price, ever.
 */
function BannerSlide({
  b,
  i,
  count,
  current,
}: {
  b: HomeBanner;
  i: number;
  count: number;
  current: boolean;
  fit: Fit;
}) {
  const tone = slideTone(b);
  const look = slideLook(b);
  const lead = amountLead(b.headline);
  const slug = slideBrandSlug(b);
  const product = b.products?.[0];
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const style = { '--hh-deep': tone.deep, '--hh-glow': tone.glow } as CSSProperties;
  const words = `${b.brand ? `${b.brand}. ` : ''}${b.headline}.${b.sub ? ` ${b.sub}.` : ''} Slide ${i + 1} of ${count}.`;
  return (
    <li
      className={cx('hh-slide', `look-${look}`)}
      style={style}
      aria-roledescription="slide"
      aria-label={`${i + 1} of ${count}`}
    >
      <a
        href={slideHref(b)}
        aria-label={words}
        onClick={() => recordUsage('banner_click', b.id)}
        tabIndex={current ? 0 : -1}
      >
        {look === 'picture' && b.art && (
          <span className="hh-pic" aria-hidden="true">
            <picture>
              <source media="(max-width: 767px)" srcSet={artSrc(b.art.narrow)} type="image/webp" />
              <source srcSet={artSrc(b.art.wide)} type="image/webp" />
              <img
                src={artSrc(b.art.narrowJpg)}
                alt=""
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                style={{ objectPosition: `${b.art.fx ?? 50}% ${b.art.fy ?? 50}%` }}
              />
            </picture>
          </span>
        )}
        {look === 'cutout' && product && (
          <span className="hh-cutout" aria-hidden="true">
            <img
              src={`${API_BASE}${heroArtSrc(product.image, 320 * dpr)}`}
              alt=""
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
            />
          </span>
        )}
        {look === 'plain' && b.image === null && b.photo !== null && (
          <span className="hh-plainpic" aria-hidden="true">
            <Photo id={b.photo.id} alt="" size="full" eager={i === 0} />
          </span>
        )}
        <span className="hh-words">
          {slug !== null && hasLogoFile(slug) ? (
            <span className="hh-logo" aria-hidden="true">
              <BrandLogo slug={slug} box={{ w: 60, h: 16 }} decorative />
            </span>
          ) : (
            b.brand && <span className="hh-brand">{b.brand}</span>
          )}
          <span className="hh-copy">
            {lead ? (
              <>
                <span className="hh-amount">{lead.amount}</span>
                {lead.rest !== '' && <span className="hh-rest">{keepWords(lead.rest)}</span>}
              </>
            ) : (
              <span className="hh-head">{keepWords(b.headline)}</span>
            )}
            {b.sub !== null && <span className="hh-fact">{b.sub}</span>}
          </span>
          <span className="hh-link" aria-hidden="true">
            {b.cta ?? 'See offer'} ›
          </span>
        </span>
      </a>
    </li>
  );
}

/** Where a card opens. */
function cardHref(c: HeroCard): string {
  switch (c.key) {
    case 'empty':
      if (c.of === 'orders') return '#orders';
      if (c.of === 'deliveries') return '#documents';
      if (c.of === 'buyAgain') return '#bought';
      if (c.of === 'due') return '#outstanding';
      return '#wishlist';
    case 'buyAgain':
      return productHash(c.product.id);
    case 'deliveries':
      return '#documents';
    case 'due':
      return '#outstanding';
    case 'orders':
      return '#orders';
    case 'wish':
      return '#wishlist';
  }
}

function CardBody({ c }: { c: HeroCard }): ReactNode {
  switch (c.key) {
    case 'empty':
      return <span className="hh-note hh-empty">{c.note}</span>;
    case 'buyAgain':
      // Ruling 433 (point 76): the firm's last four billed models, each with a one-line label
      if (c.grid !== null)
        return (
          <span className="hh-grid">
            {c.grid.map((p) => (
              <span key={p.id} className="hh-grid-cell">
                <Photo id={p.photo?.id} similar={p.photo?.similar} alt="" className="hh-grid-ph" />
                <span className="hh-grid-name">{gridLabel(p)}</span>
              </span>
            ))}
          </span>
        );
      return (
        <>
          <Photo id={c.product.photo?.id} alt="" className="hh-card-ph" />
          <span className="hh-name" title={c.product.name}>
            <WordClamp
              text={cardTitle(c.product.name, modelText(c.product.model))}
              label={c.product.name}
              lines={1}
            />
          </span>
          <CardPrice price={c.product.price} withheld={c.product.priceWithheld} />
        </>
      );
    case 'deliveries':
      return (
        <span className="hh-figs">
          <span className="hh-big">{c.awaiting}</span>
          <span className="hh-note">Awaiting delivery</span>
          {/* owner 28-11: no lone "–" when nothing was dispatched yet */}
          {(c.out > 0 || c.lastDispatched !== null) && (
            <>
              <span className="hh-big2">{c.out > 0 ? c.out : dayMonth(c.lastDispatched!)}</span>
              <span className="hh-note">{c.out > 0 ? 'Out for delivery' : 'Last dispatched'}</span>
            </>
          )}
        </span>
      );
    case 'due':
      return (
        <span className="hh-figs">
          <span className="hh-money">{formatInr(c.dueThisWeek)}</span>
          <span className="hh-note">Due this week, with overdue</span>
          {c.overdue !== '0.00' && (
            <span className="hh-note is-bad">{formatInr(c.overdue)} overdue</span>
          )}
        </span>
      );
    case 'orders':
      return (
        <>
          <span className="hh-figs">
            <span className="hh-big">{c.waiting}</span>
            <span className="hh-note">Awaiting approval</span>
          </span>
          {/* Ruling 433 (point 76): the newest waiting order's items; no photo, no row */}
          {c.photos.length > 0 && (
            <span className="hh-row">
              {c.photos.map((p) => (
                <Photo key={p.id} id={p.id} alt="" className="hh-row-ph" />
              ))}
            </span>
          )}
        </>
      );
    case 'wish':
      return (
        <>
          <Photo id={c.first.photo?.id} alt="" glyph="heart" className="hh-card-ph" />
          <span className="hh-name" title={c.first.name}>
            <WordClamp text={c.first.name} lines={1} />
          </span>
          <span className="hh-note">
            {c.count} {c.count === 1 ? 'product' : 'products'}
          </span>
        </>
      );
  }
}

/** The white cards over the banner's foot; nothing when none has data. */
/** Fable check 2: the card row's shape while its reads load: four grey cards, read as busy. */
export function HeroCardsLoading() {
  return (
    <ul className="hh-cards hh-cards-skel" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="hh-card">
          <SkeletonBlock className="hh-card-skel" />
        </li>
      ))}
    </ul>
  );
}

export function HeroCards({ cards }: { cards: readonly HeroCard[] }) {
  const row = useRef<HTMLUListElement>(null);
  const keys = cards.map((c) => c.key).join(',');
  // A card that arrives later (Buy again waits for the rails' read) is put in front; the browser
  // would keep the card it had snapped to and scroll the row past the new first one. Start again.
  useEffect(() => {
    if (row.current) row.current.scrollLeft = 0;
  }, [keys]);
  if (cards.length === 0) return null;
  return (
    <ul ref={row} className="hh-cards" aria-label="For you">
      {cards.map((c) => (
        <li
          key={heroCardKey(c)}
          className="hh-card"
          style={
            { '--band': cardBand(c.key, c.key === 'due' && c.overdue !== '0.00') } as CSSProperties
          }
        >
          <a href={cardHref(c)}>
            <span className="hh-title">{c.title}</span>
            <CardBody c={c} />
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ruling 433 (review point 80; amends Ruling 424): every shortcut is an icon, Buy again and Wish
 * List too, so the row is one family. The firm's own products show in the slider, the cards and
 * the rails, where they are large enough to read.
 */
export function shortcutPhotos(): Partial<Record<Shortcut['key'], string | null>> {
  return { bought: null, wishlist: null };
}

/**
 * The hero with its reads: the banners (one read; its "Offers for you" pick is no longer shown), the Home rails' read
 * (shared with the rails below), invoices of the last 30 days (deliveries), Outstanding (its
 * buckets: open documents only), Your orders, and the Wish List. Each part shows only with data.
 */
export function HomeHero() {
  const me = useMe();
  const role = me.role;
  const now = new Date();
  const today = istToday(now);
  const from = istToday(new Date(now.getTime() - 30 * 86_400_000));
  const ordering = orderingOf(me);
  const mayCredit = can(role, 'credit.view');
  const mayDocs = can(role, 'documents.list') && me.features.deliveries;

  const qh = useAccountQuery(HOME_HERO_PATH, HomeHeroResponse);
  const qc = useCatalogueHome();
  const qi = useAccountQuery(
    mayDocs ? `/documents?type=IN&from=${from}&to=${today}` : null,
    DocumentsResponse,
  );
  const qo = useAccountQuery(mayCredit ? '/account/outstanding' : null, OutstandingResponse);
  const qr = useAccountQuery(ordering.view ? '/orders' : null, OrdersResponse);
  const qw = useAccountQuery('/wishlist', WishlistResponse);

  const h = qh.state === 'ok' ? qh.data : undefined;
  const d = qc.state === 'ok' ? qc.data : undefined;
  const wish = qw.state === 'ok' ? qw.data?.items : undefined;
  const firstWish = wish?.[0];

  const waiting =
    qr.state === 'ok' && qr.data
      ? qr.data.items.filter((x) => x.state === 'received' || x.state === 'part_approved')
      : null;
  const newestWaiting = waiting?.reduce<(typeof waiting)[number] | undefined>(
    (a, x) => (a === undefined || x.createdAt > a.createdAt ? x : a),
    undefined,
  );
  const cards = heroCards({
    invoices: qi.state === 'ok' && qi.data ? qi.data.items : null,
    showEmpty: true,
    boughtBefore: d?.boughtBefore ?? null,
    // review P0 point 51: Outstanding's own rule (gross by group, credits on their own line)
    outstanding:
      qo.state === 'ok' && qo.data
        ? (({ overdue, week }) => ({ overdue, dueIn7: week }))(openSplit(qo.data.items, today))
        : null,
    ordersWaiting: waiting === null ? null : waiting.length,
    ordersPhotos: newestWaiting?.photos ?? [],
    wish:
      firstWish === undefined
        ? wish === undefined
          ? null
          : { count: 0, first: { id: null, name: '', photo: null } }
        : {
            count: wish?.length ?? 0,
            first: {
              id: firstWish.product.id,
              name: firstWish.product.name,
              photo: firstWish.product.photo,
            },
          },
  });
  // Fable check 2: while the cards' reads load, the row holds four grey cards (never one lone
  // card that the others then push aside)
  const cardsLoading = [qc, qi, qo, qr, qw].some((q) => q.state === 'loading');
  const row = cardsLoading ? <HeroCardsLoading /> : <HeroCards cards={cards} />;
  const photos = shortcutPhotos();
  const tiles = shortcutsFor({
    catalogue: can(role, 'catalogue.view'),
    orders: ordering.view,
    outstanding: mayCredit,
    letters: can(role, 'letters.view'),
    bundles: me.features.bundles === true,
  }).map((s) => ({ ...s, photo: photos[s.key] ?? null }));
  const banners = h?.banners ?? [];

  return (
    <div className="hh">
      <ShortcutRow tiles={tiles} />
      {qh.state === 'loading' ? (
        /* Ruling 433 (review point 13): the hero's box while its banners load (one size, the
           --hero-* tokens), the cards over its foot as they will sit */
        <div className="hh-stage" aria-busy="true">
          <div className="hh-carousel">
            <SkeletonBlock className="hh-skel" />
          </div>
          {row}
        </div>
      ) : banners.length > 0 ? (
        <div className="hh-stage is-v2">
          <BannerCarousel banners={banners} />
          {row}
        </div>
      ) : (
        cards.length > 0 && (
          <div className="hh-stage is-flat">
            <HeroCards cards={cards} />
          </div>
        )
      )}
    </div>
  );
}
