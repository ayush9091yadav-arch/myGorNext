import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  WITHHELD_TEXT,
  clampText,
  lastBoughtText,
  specTitle,
  titleTokens,
  modelText,
  rupees,
  withText,
  type ProductCard as Card,
  type ProductBadge,
  type ProductPrice,
  type PriceWithheld,
  type CategoryCode,
} from '@mygronext/shared';
import { istParts } from '../account/format';
import { ErrorState } from '../account/EmptyState';
import { Icon, type IconName } from '../account/icons';
import { Skeleton, cx, type SkeletonShape } from '../account/ui';
import { AddToCart } from '../orders/AddToCart';
import { WishHeart } from '../orders/wish';
import type { AccountQuery } from '../account/useAccountQuery';
import { photoSrc, productHash, usePrefetchProduct } from './useCatalogue';
import { BadgeList, CardBadges } from './Badges';
import { AskPrice, onRequest } from './AskPrice';
import './catalogue.css';
import './filters.css';

/** A neutral glyph per category, for groups and products that have no photo yet. */
export const CATEGORY_GLYPH: Readonly<Record<CategoryCode, IconName>> = {
  IT: 'laptop',
  CE: 'tv',
  SDA: 'appliance',
  OTHER: 'box',
};

/** Owner 28-11: a product's own outline when it has no photo (a mixer grinder gets the mixer,
 *  a cooler the cooler, ...), else its category's. */
export function productGlyph(
  name: string | null | undefined,
  category?: CategoryCode | null,
): IconName {
  const n = name ?? '';
  for (const [re, icon] of PRODUCT_GLYPHS) if (re.test(n)) return icon;
  return category ? CATEGORY_GLYPH[category] : 'box';
}

/** Name patterns, most specific first (dishwasher before washer, air fryer before AC). */
const PRODUCT_GLYPHS: ReadonlyArray<readonly [RegExp, IconName]> = [
  [/mixer|grinder|juicer|blender/i, 'mixer'],
  [/air ?fryer/i, 'airfryer'],
  [/dish ?washer/i, 'dishwasher'],
  [/washing|washer/i, 'washer'],
  [/refrigerator|fridge/i, 'appliance'],
  [/cooler/i, 'cooler'],
  [/heater|geyser/i, 'heater'],
  [/\bfan\b/i, 'fan'],
  [/\biron\b/i, 'iron'],
  [/\bac\b|air ?condition/i, 'ac'],
  [/server/i, 'server'],
  [/tablet|\btab\b|ipad/i, 'tablet'],
  [/monitor|\baio\b|all[- ]in[- ]one|desktop/i, 'monitor'],
  [/laptop|notebook/i, 'laptop'],
  [/\btv\b|television/i, 'tv'],
];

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
  similar,
  src,
}: {
  id: string | null | undefined;
  /** An HP picture: the https link itself (on an HP host), used instead of our own photo route. */
  src?: string;
  alt: string;
  size?: 'thumb' | 'full';
  glyph?: IconName;
  eager?: boolean;
  className?: string;
  /** Ruling 394: no photo shows this name in the square (a brand: never a logo). */
  name?: string;
  /** Owner 28-11: the photo is a similar product's (the item has none): labelled so. */
  similar?: boolean;
}) {
  const px = size === 'thumb' ? 400 : 1200;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={cx('ph-box', className, similar && id && failed !== id && 'ph-similar')}>
      {similar && id && failed !== id && (
        <span className="ph-similar-tag">Similar product photo</span>
      )}
      {id && failed !== id ? (
        <img
          onError={() => setFailed(id)}
          src={src ?? photoSrc(id, size)}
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

/**
 * Ruling 424, amended by Amazon-v2 (owner 27-11: "big price with small superscript paise"): a
 * rupee figure as Amazon sets it: the "₹" small and raised to the cap top, the whole rupees
 * bold, the paise small and raised ("₹1,07,799⁰⁰"). The size comes from the place it sits in
 * (CSS). It reads and copies as one figure ("₹1,07,799.00": the point is there, only unseen).
 */
export function PriceFig({ amount, className }: { amount: string; className?: string }) {
  const paise = (/\.(\d{1,2})/.exec(amount)?.[1] ?? '').padEnd(2, '0');
  return (
    <b className={cx('pf', className)}>
      {rupees(amount)}
      <sup className={cx('pf-p', paise === '00' && 'is-zero')}>
        <span className="pf-dot">.</span>
        {paise}
      </sup>
    </b>
  );
}

/**
 * The price line on a card: a figure with "incl. GST" after it on the same line (Ruling 424; it
 * wraps whole), Price on request, or why it is withheld; else nothing (no price role).
 */
export function CardPrice({ price, withheld }: { price?: ProductPrice; withheld?: PriceWithheld }) {
  if (price) {
    if (price.amountInclGst === null) return <span className="pc-ask">Price on request</span>;
    return (
      <span className="pc-price">
        <PriceFig amount={price.amountInclGst} /> <span className="pc-gst">incl. GST</span>
      </span>
    );
  }
  if (withheld) return <span className="pc-held">{WITHHELD_TEXT[withheld]}</span>;
  return null;
}

/** A number that changes when the box changes width or the web font arrives: lay out again. */
function useRelayout(ref: { current: HTMLElement | null }): number {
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
  }, [ref]);
  return gen;
}

/**
 * How a laid-out text sits: its number of lines, and how many of its words end within the first
 * `max` lines. Words are read by their pieces' boxes (`data-w` is the word's index).
 */
function layoutOf(el: HTMLElement, max: number): { lines: number; within: number } {
  const boxes = [...el.querySelectorAll<HTMLElement>('.pc-w')];
  if (boxes.length === 0) return { lines: 0, within: 0 };
  const lh = parseFloat(getComputedStyle(el).lineHeight) || boxes[0]!.offsetHeight || 1;
  const top = Math.min(...boxes.map((b) => b.offsetTop));
  const bottom = Math.max(...boxes.map((b) => b.offsetTop + b.offsetHeight));
  const lineOf = (b: HTMLElement) => Math.floor((b.offsetTop + b.offsetHeight - 1 - top) / lh);
  const lastLine = new Map<number, number>();
  for (const b of boxes) lastLine.set(Number(b.dataset['w']), lineOf(b));
  let within = 0;
  while (within < lastLine.size && (lastLine.get(within) ?? max) < max) within += 1;
  return { lines: Math.round((bottom - top) / lh), within };
}

/**
 * Ruling 422 (b): a text in at most `lines` lines that ends at a word (or after a "/" between
 * specs), never mid-word. Each piece (titleTokens) is its own box, so a code such as "DC-190L"
 * or "15-FD1652TU" never breaks at its hyphen. After layout, when the text runs over, it keeps every piece that ends in the first
 * `lines` lines plus "…" and drops one piece at a time
 * until that fits, so the lines stay full ("Laptop Asus FA506NCG-HN442W…", not "Laptop Asus…"
 * over an empty line). It is laid out again when the box changes width or the font arrives. The
 * CSS line clamp stays as the fallback, and screen readers get the whole text.
 */
export function WordClamp({
  text,
  lines = 2,
  label = text,
}: {
  text: string;
  lines?: number;
  /** What screen readers get (default: the whole text). */
  label?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState<number | null>(null);
  const gen = useRelayout(ref);
  // a new text or width: lay the whole text out again before reading its lines
  useLayoutEffect(() => setN(null), [text, gen]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const laid = layoutOf(el, lines);
    if (laid.lines <= lines) return;
    if (n === null) setN(Math.max(1, laid.within));
    else if (n > 1) setN(n - 1);
  }, [n, text, gen, lines]);
  return (
    <>
      <span ref={ref} className="pc-words" aria-hidden="true">
        {titleTokens(n === null ? text : clampText(text, n)).map((t, i) => (
          <Fragment key={i}>
            {t.space && ' '}
            <span className="pc-w" data-w={i}>
              {t.text}
            </span>
          </Fragment>
        ))}
      </span>
      <span className="sr-only">{label}</span>
    </>
  );
}

/**
 * Ruling 424: a card's key specs ("Core 3 · 8 GB · 512 GB · 15.6\"") in at most `lines` lines.
 * Each spec is one unbreakable piece; when they run over, whole specs are dropped from the end,
 * never cut inside one, and no "·" is left dangling. Screen readers get the whole line.
 */
export function SpecLine({ line, lines = 2 }: { line: string; lines?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const parts = line.split(' · ').filter(Boolean);
  const [n, setN] = useState<number | null>(null);
  const gen = useRelayout(ref);
  useLayoutEffect(() => setN(null), [line, gen]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || n !== null) return;
    const laid = layoutOf(el, lines);
    if (laid.lines > lines) setN(Math.max(1, laid.within));
  }, [n, line, gen, lines]);
  // CSS draws a "·" after each spec; the one that ends a line is hidden (its room is kept, so
  // nothing moves)
  useLayoutEffect(() => {
    const boxes = [...(ref.current?.querySelectorAll<HTMLElement>('.pc-w') ?? [])];
    boxes.forEach((b, i) => {
      const next = boxes[i + 1];
      if (next && next.offsetTop > b.offsetTop + 1) b.dataset['end'] = '';
      else delete b.dataset['end'];
    });
  });
  const shown = n === null ? parts : parts.slice(0, n);
  return (
    <span className="pc-spec">
      <span ref={ref} className="pc-words" aria-hidden="true">
        {shown.map((t, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span className="pc-w" data-w={i}>
              {t}
            </span>
          </Fragment>
        ))}
      </span>
      <span className="sr-only">{line}</span>
    </span>
  );
}

/** True on a computer-width window (768px and up), kept current as the window changes. */
function useWide(): boolean {
  const q = typeof window !== 'undefined' ? window.matchMedia?.('(min-width: 768px)') : undefined;
  const [wide, setWide] = useState(() => q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const on = () => setWide(q.matches);
    q.addEventListener?.('change', on);
    return () => q.removeEventListener?.('change', on);
  }, [q]);
  return wide;
}

/**
 * Ruling 422 (a), amended by Ruling 424: the model line, whole. A model code is how a dealer
 * tells two products apart, so it is never cut with "…" and never shrunk: one size (13px), and a
 * code wider than the card wraps onto a second line. Nothing (and hidden from screen readers)
 * without a model; the card's foot is pinned, so no line is kept for it.
 */
export function ModelLine({ model }: { model: string | null }) {
  return (
    <span className="pc-sub" title={model ?? undefined} aria-hidden={model ? undefined : true}>
      {model}
    </span>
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
  row,
  showLastBought,
}: {
  p: Card;
  /** Ruling 421: the badges to show in place of the card's usual two (a brand store rail). */
  badges?: readonly ProductBadge[];
  /** Ruling 415: on a "Similar products" card, its key specs ("Core i5 · 16 GB · 512 GB"). */
  why?: string | null;
  eager?: boolean;
  /** Ruling 396: one of the first few cards of a list or rail; its page is fetched ahead. */
  prefetch?: boolean;
  /** Ruling 424: a list row on a phone (photo left, text right); a card on a computer. */
  row?: boolean;
  /** Review P1 point 25: on Bought before, "Last bought 12-11-2026 · 5 units" under the model. */
  showLastBought?: boolean;
}) {
  const ahead = usePrefetchProduct();
  const model = modelText(p.model);
  const wide = useWide();
  // Ruling 424: Similar keeps its own `why`; every other card shows its stored key specs
  const spec = (why !== undefined ? why : p.specLine) || null;
  const titleLines = row && !wide ? 3 : 2;
  useEffect(() => {
    if (prefetch) ahead(p.id, true);
  }, [prefetch, ahead, p.id]);
  return (
    <li className={cx('pc', row && 'pc-row')}>
      <a href={productHash(p.id)} onMouseEnter={() => ahead(p.id)} onFocus={() => ahead(p.id)}>
        <span className="pc-art">
          {/* Ruling 440: no photo: the grey box with the category's outline icon, never a picture */}
          <Photo
            id={p.photo?.id}
            similar={p.photo?.similar}
            alt={p.name}
            eager={eager}
            glyph={productGlyph(p.name, p.category)}
          />
          {/* Ruling 408: at most two badges, top-left (amends 343's offer badge). */}
          {badges ? <BadgeList list={badges} variant="card" /> : <CardBadges p={p} />}
        </span>
        <span className="pc-name" title={p.name}>
          {/* Ruling 424: with a spec line the title is the name up to its "(" */}
          <WordClamp text={specTitle(p.name, model, spec)} label={p.name} lines={titleLines} />
        </span>
        <ModelLine model={model} />
        {showLastBought && lastBoughtText(p.lastBought) && (
          <span className="pc-last">{lastBoughtText(p.lastBought)}</span>
        )}
        {/* Ruling 424: no specs read, no line and no gap */}
        {spec && <SpecLine line={spec} />}
        {/* the price and the add-on sit at the foot, so a row stays level */}
        <span className="pc-foot">
          <CardPrice price={p.price} withheld={p.priceWithheld} />
          {/* the add-on line ends at a word too ("+ Laptop Bag Asus (Bag Pack)…") */}
          {p.bundle && (
            <span className="pc-with">
              <WordClamp text={withText(p.bundle)} lines={row && !wide ? 1 : 2} />
            </span>
          )}
        </span>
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
      {/* Ruling 433 (review point 30): "Price on request" has a next step */}
      {onRequest(p.price, p.priceWithheld) && <AskPrice name={p.name} />}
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
      // review P1 point 64: the error block (busy says busy, never "check your connection")
      return <ErrorState what="The catalogue" code={q.code} onRetry={q.retry} />;
  }
}
