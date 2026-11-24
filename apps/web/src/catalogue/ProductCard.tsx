import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  WITHHELD_TEXT,
  clampWords,
  modelText,
  rupees,
  withText,
  type ProductCard as Card,
  type ProductBadge,
  type ProductPrice,
  type PriceWithheld,
} from '@mygronext/shared';
import { istParts } from '../account/format';
import { Icon, type IconName } from '../account/icons';
import { Skeleton, cx, type SkeletonShape } from '../account/ui';
import { AddToCart } from '../orders/AddToCart';
import { WishHeart } from '../orders/wish';
import type { AccountQuery } from '../account/useAccountQuery';
import { photoSrc, productHash, usePrefetchProduct } from './useCatalogue';
import { BadgeList, CardBadges } from './Badges';
import './filters.css';

/** Price words are shared with the app (`@mygronext/shared` catalogue-view). */
export { NO_PRICE_ROLE, PRICE_ORDER_OFF, WITHHELD_TEXT, rupees, withText };

/**
 * A product photo in a fixed square box (no layout shift), lazy, alt = the product name.
 * No photo, or one that fails to load (a 429, a dropped photo): a neutral glyph on the same tile.
 */
export function Photo({
  id,
  alt,
  size = 'thumb',
  glyph = 'box',
  eager,
  className,
  name,
}: {
  id: string | null | undefined;
  alt: string;
  size?: 'thumb' | 'full';
  glyph?: IconName;
  eager?: boolean;
  className?: string;
  /** Ruling 394: no photo shows this name in the square (a brand: never a logo). */
  name?: string;
}) {
  const px = size === 'thumb' ? 400 : 1200;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={cx('ph-box', className)}>
      {id && failed !== id ? (
        <img
          onError={() => setFailed(id)}
          src={photoSrc(id, size)}
          alt={alt}
          width={px}
          height={px}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
        />
      ) : name ? (
        <span className="ph-name">{name}</span>
      ) : (
        <Icon name={glyph} size={40} className="ph-glyph" />
      )}
    </span>
  );
}

/** The price line on a card: a figure, Price on request, or why it is withheld; else nothing. */
export function CardPrice({ price, withheld }: { price?: ProductPrice; withheld?: PriceWithheld }) {
  if (price) {
    if (price.amountInclGst === null) return <span className="pc-ask">Price on request</span>;
    return (
      <span className="pc-price">
        <b>{rupees(price.amountInclGst)}</b> <span className="pc-gst">incl. GST</span>
      </span>
    );
  }
  if (withheld) return <span className="pc-held">{WITHHELD_TEXT[withheld]}</span>;
  return null;
}

/** The words a clamped title is laid out in (one box each, so no word breaks inside). */
const words = (s: string) => s.split(/\s+/).filter(Boolean);

/**
 * Ruling 422 (b): a title in at most `lines` lines that ends at a word, never mid-word. Each word
 * is its own box; after layout the lines are read and, when the title runs over, the last line
 * drops its last word and ends with "…" (clampWords, as the app does). It is laid out again when
 * the box changes width or the font arrives. The CSS line clamp stays as the fallback, and screen
 * readers get the whole title.
 */
export function WordClamp({ text, lines = 2 }: { text: string; lines?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = useState<string | null>(null);
  const [gen, setGen] = useState(0);
  useEffect(() => {
    const el = ref.current;
    let width = -1;
    const ro =
      el && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(([e]) => {
            const w = Math.round(e?.contentRect.width ?? 0);
            if (w !== width) {
              width = w;
              setGen((g) => g + 1);
            }
          })
        : null;
    if (el) ro?.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => live && setGen((g) => g + 1));
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, []);
  // a new title or width: lay the whole title out again before reading its lines
  useLayoutEffect(() => setClamped(null), [text, gen]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (clamped !== null || !el) return;
    const rows: string[][] = [];
    let top: number | null = null;
    for (const w of el.querySelectorAll<HTMLElement>('.pc-w')) {
      if (top === null || Math.abs(w.offsetTop - top) > 2) {
        rows.push([]);
        top = w.offsetTop;
      }
      rows[rows.length - 1]!.push(w.textContent ?? '');
    }
    const cut = clampWords(
      rows.map((r) => `${r.join(' ')} `),
      lines,
    );
    if (cut !== null) setClamped(cut);
  }, [clamped, text, gen, lines]);
  return (
    <>
      <span ref={ref} className="pc-words" aria-hidden="true">
        {words(clamped ?? text).map((w, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span className="pc-w">{w}</span>
          </Fragment>
        ))}
      </span>
      <span className="sr-only">{text}</span>
    </>
  );
}

/**
 * C-product card (study 1.7): square photo on a tile, 2-line name, model, price. Ruling 408: at
 * most two badges on the photo (Offer, Bestseller, New, Back in stock, Bundle, in that order),
 * and the "+ add-on" line for a bundled model (decision 124).
 *
 * Ruling 422: every card has the same rows in the same places, so a rail or a grid lines up: the
 * title always takes two lines and ends at a word, the model line is always there (before any
 * "@"), the price comes next, and the "+ add-on" line sits under the price. Add to cart is at the
 * foot, inside the card's border on a computer.
 */
export function ProductCard({
  p,
  eager,
  prefetch,
  why,
  badges,
}: {
  p: Card;
  /** Ruling 421: the badges to show in place of the card's usual two (a brand store rail). */
  badges?: readonly ProductBadge[];
  /** Ruling 415: on a "Similar products" card, its key specs ("Core i5 · 16 GB · 512 GB"). */
  why?: string | null;
  eager?: boolean;
  /** Ruling 396: one of the first few cards of a list or rail; its page is fetched ahead. */
  prefetch?: boolean;
}) {
  const ahead = usePrefetchProduct();
  const model = modelText(p.model);
  useEffect(() => {
    if (prefetch) ahead(p.id, true);
  }, [prefetch, ahead, p.id]);
  return (
    <li className="pc">
      <a href={productHash(p.id)} onMouseEnter={() => ahead(p.id)} onFocus={() => ahead(p.id)}>
        <span className="pc-art">
          <Photo id={p.photo?.id} alt={p.name} eager={eager} />
          {/* Ruling 408: at most two badges, top-left (amends 343's offer badge). */}
          {badges ? <BadgeList list={badges} variant="card" /> : <CardBadges p={p} />}
        </span>
        <span className="pc-name" title={p.name}>
          <WordClamp text={p.name} />
        </span>
        {/* a "Similar products" rail passes `why` for every card, so its cards keep the slot */}
        {why !== undefined && <span className="pc-why">{why}</span>}
        <span className="pc-sub" title={model ?? undefined} aria-hidden={model ? undefined : true}>
          {model}
        </span>
        <CardPrice price={p.price} withheld={p.priceWithheld} />
        {p.bundle && <span className="pc-with">{withText(p.bundle)}</span>}
      </a>
      {/* Ruling 400: the heart on the photo corner, outside the link. */}
      <WishHeart productId={p.id} name={p.name} />
      {/* Plan 13 (Ruling 263): one unit, only with a figure and for a role that may order. */}
      <AddToCart
        compact
        productId={p.id}
        name={p.name}
        priced={!p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
      />
    </li>
  );
}

const HOUR_MS = 60 * 60_000;

/** Decision 110: only when the catalogue is over an hour old, one quiet "updated" line. */
export function CatalogueAsOf({ asOf }: { asOf?: string }) {
  if (!asOf || Date.now() - new Date(asOf).getTime() <= HOUR_MS) return null;
  const { date, time } = istParts(asOf);
  return (
    <p className="cat-asof">
      Catalogue updated {date}, {time}
    </p>
  );
}

/** Loading, not set up yet, not listed, or failed: the calm line in place of the page. */
export function CatalogueNotice({
  q,
  shape = 'grid',
}: {
  q: AccountQuery<unknown>;
  /** Ruling 406: the skeleton shown while it loads. */
  shape?: SkeletonShape;
}) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      return <Skeleton shape={shape} label="Loading the catalogue…" />;
    case 'not_synced':
    case 'stale':
      return (
        <p className="acct-notice" role="status">
          The catalogue is being set up.
        </p>
      );
    case 'not_found':
      return (
        <p className="acct-notice" role="status">
          This product is not in the catalogue.
        </p>
      );
    case 'error':
      return (
        <div className="acct-notice bad" role="status">
          <p>The catalogue could not be loaded.</p>
          <button type="button" className="link" onClick={q.retry}>
            Try again
          </button>
        </div>
      );
  }
}
