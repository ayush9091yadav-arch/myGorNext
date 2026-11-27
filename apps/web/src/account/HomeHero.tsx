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
  HERO_STAGES,
  heroArtSrc,
  heroLayout,
  heroLongHeadline,
  istToday,
  nextBanner,
  shortcutsFor,
  type BannerTarget,
  type HeroCard,
  type HeroPlaced,
  type HeroProduct,
  type HeroStageKey,
  type HomeBanner,
  type Shortcut,
} from '@mygronext/shared';
import { API_BASE } from '../api/client';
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
    el.scrollTo({ left: i * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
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
  const many = banners.length > 1;
  const manual = () => setHoldUntil(Date.now() + MANUAL_HOLD_MS);
  return (
    <section
      className={cx('hh-carousel', `fit-${fit}`)}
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
          const i = Math.round(el.scrollLeft / Math.max(el.clientWidth, 1));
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
      {many && (
        // Ruling 433 (Fable check 2): the arrows sit on the dots' line, either side of the dots,
        // never over the words or the products
        <div className="hh-dots">
          <button
            type="button"
            className="hh-step prev"
            aria-label="Previous slide"
            onClick={() => goTo(index === 0 ? banners.length - 1 : index - 1, true)}
          >
            <Icon name="chevron" size={20} />
          </button>
          {banners.map((b, i) => (
            <button
              key={b.id}
              type="button"
              aria-label={`Slide ${i + 1} of ${banners.length}`}
              aria-current={i === index ? 'true' : undefined}
              className={cx('hh-dot', i === index && 'is-on')}
              onClick={() => goTo(i, true)}
            />
          ))}
          <button
            type="button"
            className="hh-step next"
            aria-label="Next slide"
            onClick={() => goTo(nextBanner(index, banners.length), true)}
          >
            <Icon name="chevron" size={20} />
          </button>
        </div>
      )}
    </section>
  );
}

/** One product standing on the stage: its floor shadow, then the cut-out (the 1st on top). */
function StandingProduct({
  p,
  at,
  eager,
  scale,
  fit,
}: {
  p: HeroProduct;
  at: HeroPlaced;
  eager: boolean;
  scale: number;
  fit: Fit;
}) {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const shadow = fit === 'wide' ? 10 : 6;
  return (
    <span
      className="hh-prod"
      style={{ left: at.left, top: at.top, width: at.width, height: at.height, zIndex: at.z }}
    >
      <i
        className="hh-floor"
        style={{
          left: Math.round(at.width * 0.15),
          top: at.height - shadow / 2,
          width: Math.round(at.width * 0.7),
          height: shadow,
        }}
      />
      <img
        className="hh-cut"
        src={`${API_BASE}${heroArtSrc(p.image, at.width * scale * dpr)}`}
        alt=""
        width={at.width}
        height={at.height}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
    </span>
  );
}

/**
 * Ruling 433 (option A): one slide on its light colour stage. On the left the eyebrow, the
 * headline (two lines at most; a phone steps down over 22 characters), one fact line and the
 * button that says where it goes (white for customer offers); on the right two to four products
 * standing in a row measured from their real widths. The foot fades into the page under the
 * cards. A managed banner with its own picture shows it full bleed; an answer without products
 * (an older API) shows its single photo on a white plate. No price, ever.
 */
function BannerSlide({
  b,
  i,
  count,
  current,
  fit,
}: {
  b: HomeBanner;
  i: number;
  count: number;
  current: boolean;
  fit: Fit;
}) {
  const key = slideStage(b);
  const stage = HERO_STAGES[key];
  const style = {
    '--st-from': stage.from,
    '--st-to': stage.to,
    '--st-eyebrow': stage.eyebrow,
  } as CSSProperties;
  const products = b.products ?? [];
  const placed = heroLayout(products, fit === 'wide' ? 'wide' : 'phone');
  const scale = fit === 'tablet' ? 1.25 : 1;
  const words = `${b.headline}.${b.sub ? ` ${b.sub}.` : ''} Slide ${i + 1} of ${count}.`;
  return (
    <li
      className={cx('hh-slide', `st-${key}`)}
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
        {products.length === 0 && b.image !== null && (
          <span className="hh-bleed" aria-hidden="true">
            <img src={b.image} alt="" loading={i === 0 ? 'eager' : 'lazy'} />
          </span>
        )}
        <span className="hh-col">
          <span className="hh-words">
            {b.eyebrow && <span className="hh-eyebrow">{b.eyebrow}</span>}
            <span className={cx('hh-head', heroLongHeadline(b.headline) && 'is-long')}>
              {b.headline}
            </span>
            {b.sub !== null && <span className="hh-fact">{b.sub}</span>}
            <span className={cx('hh-cta', key === 'offers' && 'is-quiet')} aria-hidden="true">
              {b.cta ?? 'Shop now'}
            </span>
          </span>
          {placed.length > 0 ? (
            <span className="hh-products" aria-hidden="true">
              {placed.map((at) => (
                <StandingProduct
                  key={products[at.index]!.code}
                  p={products[at.index]!}
                  at={at}
                  eager={i === 0}
                  scale={scale}
                  fit={fit}
                />
              ))}
            </span>
          ) : (
            b.image === null &&
            b.photo !== null && (
              <span className="hh-plate" aria-hidden="true">
                <Photo id={b.photo.id} alt="" size="full" eager={i === 0} />
              </span>
            )
          )}
        </span>
        <span className="hh-fade" aria-hidden="true" />
      </a>
    </li>
  );
}

function cardHref(c: HeroCard): string {
  switch (c.key) {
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
    case 'buyAgain':
      // Ruling 433 (point 76): the firm's last four billed models, each with a one-line label
      if (c.grid !== null)
        return (
          <span className="hh-grid">
            {c.grid.map((p) => (
              <span key={p.id} className="hh-grid-cell">
                <Photo id={p.photo?.id} alt="" className="hh-grid-ph" />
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
          <span className="hh-big2">
            {c.out > 0 ? c.out : c.lastDispatched !== null ? dayMonth(c.lastDispatched) : '–'}
          </span>
          <span className="hh-note">{c.out > 0 ? 'Out for delivery' : 'Last dispatched'}</span>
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
          key={c.key}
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
        ? null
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
        <div className="hh-stage">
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
