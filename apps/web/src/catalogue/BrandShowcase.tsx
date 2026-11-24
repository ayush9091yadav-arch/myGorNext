import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  bannerTitleSize,
  blockColors,
  kitByKey,
  sectionInGroup,
  showcaseQuery,
  type ArtImage,
  type FeaturedCard as Featured,
  type ShowcaseSection,
  type ShowcaseSlide,
  type BrandStore as Store,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { AddToCart } from '../orders/AddToCart';
import { LineLogo, artSrc } from './BrandLogo';
import { CardPrice, Photo } from './ProductCard';
import { listHash, productHash } from './useCatalogue';
import './brand-showcase.css';

/**
 * Ruling 423: the store's showcase, as Amazon's HP store: the hero carousel ("See products"),
 * then a colour banner per category ("Laptops" huge on the brand's blue, a plain true tagline and
 * a black "Shop now") with featured products under it, "Gaming" when the brand has gaming
 * products (from the specs), and a dark strip per sub-brand line we list (HP Victus). The art
 * is the brand's own, re-hosted; with none, a banner is drawn from real product photos on the
 * brand's colours. Brand colour stays inside these banners; the page and buttons keep the app's.
 */

const FOCAL: Record<ArtImage['focal'], string> = {
  left: '20% 50%',
  center: '50% 50%',
  right: '80% 50%',
};

/** Where a crop is anchored: the picture's focus point (heads stay in frame), else its side. */
export const artPosition = (img: ArtImage): string =>
  img.fx !== undefined && img.fy !== undefined ? `${img.fx}% ${img.fy}%` : FOCAL[img.focal];

/** The brand's own picture: WebP with a JPEG fallback, 800 px on a phone and 1600 px wide. */
export function ArtPicture({
  img,
  sizes,
  eager,
}: {
  img: ArtImage;
  sizes: string;
  eager?: boolean;
}) {
  const one = img.wide === img.narrow;
  return (
    <picture>
      {!one && (
        <source
          type="image/webp"
          srcSet={`${artSrc(img.narrow)} 800w, ${artSrc(img.wide)} 1600w`}
          sizes={sizes}
        />
      )}
      <img
        src={artSrc(img.wideJpg)}
        srcSet={one ? undefined : `${artSrc(img.narrowJpg)} 800w, ${artSrc(img.wideJpg)} 1600w`}
        sizes={one ? undefined : sizes}
        alt={img.alt}
        width={img.w}
        height={img.h}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        style={{ objectPosition: artPosition(img) }}
      />
    </picture>
  );
}

/** No art: the banner drawn from up to 3 real product photos on the brand's colours. */
function MadeArt({
  photos,
  from,
  to,
  single,
}: {
  photos: readonly { id: string }[];
  from: string;
  to: string;
  /** A banner: one big product photo straight on the tint, no white tiles. */
  single?: boolean;
}) {
  return (
    <span
      className={cx('bsc-made', `n-${Math.min(3, photos.length)}`, single && 'is-single')}
      style={{ '--made-a': from, '--made-b': to } as CSSProperties}
    >
      {photos.slice(0, single ? 1 : 3).map((p) => (
        <span key={p.id} className="bsc-made-ph">
          <Photo id={p.id} alt="" />
        </span>
      ))}
    </span>
  );
}

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The hero carousel: one slide in view, the next every 6 s (never with reduced motion, and not
 * while the pointer or focus is on it), arrows on a wide screen, a swipe on a phone, and dots.
 */
export function HeroCarousel({
  d,
  slides,
  mark,
}: {
  d: Store;
  slides: readonly ShowcaseSlide[];
  mark: () => void;
}) {
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  const start = useRef<number | null>(null);
  const n = slides.length;
  const kit = kitByKey(d.showcase.kit ?? '');
  useEffect(() => {
    if (n < 2 || held || reducedMotion()) return;
    const t = window.setInterval(() => setAt((i) => (i + 1) % n), 6000);
    return () => window.clearInterval(t);
  }, [n, held]);
  if (n === 0) return null;
  const go = (i: number) => setAt((i + n) % n);
  const down = (e: PointerEvent) => {
    start.current = e.clientX;
  };
  const up = (e: PointerEvent) => {
    if (start.current === null) return;
    const dx = e.clientX - start.current;
    start.current = null;
    if (Math.abs(dx) > 40) go(at + (dx < 0 ? 1 : -1));
  };
  return (
    <section
      className="bsc-hero"
      aria-roledescription="carousel"
      aria-label={`${kit?.name ?? d.brand.name} highlights`}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocusCapture={() => setHeld(true)}
      onBlurCapture={() => setHeld(false)}
      onClickCapture={mark}
    >
      <div className="bsc-hero-view" onPointerDown={down} onPointerUp={up}>
        <ul className="bsc-hero-track" style={{ transform: `translateX(${-at * 100}%)` }}>
          {slides.map((s, i) => {
            const img = s.image;
            const words = img === null || !img.hasText;
            const pill = img?.hasText && img.textSide === 'left' ? 'is-right' : 'is-left';
            return (
              <li
                key={s.id}
                className="bsc-slide"
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${n}`}
                aria-hidden={i !== at}
                inert={i !== at}
              >
                <a
                  href={listHash(showcaseQuery(d.brand.slug, s.target))}
                  className={cx('bsc-slide-link', img === null && 'is-made')}
                  aria-label={`${s.headline}: see products`}
                >
                  {img ? (
                    <ArtPicture
                      img={img}
                      sizes="(min-width: 1500px) 1500px, 100vw"
                      eager={i === 0}
                    />
                  ) : (
                    <MadeArt
                      photos={s.photos}
                      from={kit?.color ?? '#232F3E'}
                      to={kit?.accent ?? '#37475A'}
                    />
                  )}
                  {words && (
                    <span className="bsc-slide-words" aria-hidden="true">
                      <span className="bsc-slide-head">{s.headline}</span>
                      {s.sub && <span className="bsc-slide-sub">{s.sub}</span>}
                    </span>
                  )}
                  <span className={cx('bsc-pill', pill)} aria-hidden="true">
                    See products
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
        {n > 1 && (
          <>
            <button
              type="button"
              className="bsc-arrow is-prev"
              aria-label="Previous slide"
              onClick={() => go(at - 1)}
            >
              <Icon name="chevron" size={22} className="bsc-flip" />
            </button>
            <button
              type="button"
              className="bsc-arrow is-next"
              aria-label="Next slide"
              onClick={() => go(at + 1)}
            >
              <Icon name="chevron" size={22} />
            </button>
          </>
        )}
      </div>
      {n > 1 && (
        <div className="bsc-dots">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className="bsc-dot"
              aria-label={`Slide ${i + 1} of ${n}`}
              aria-current={i === at ? 'true' : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** A featured product under a banner: big name, real spec line, price and Add to cart. */
function FeaturedCard({ p }: { p: Featured }) {
  const name = p.title ?? p.name;
  return (
    <li className="bsc-card">
      <a className="bsc-card-link" href={productHash(p.id)}>
        <span className="bsc-card-name">{name}</span>
        {p.specLine && <span className="bsc-card-spec">{p.specLine}</span>}
        <span className="bsc-card-ph">
          <Photo id={p.photo?.id} alt={p.name} />
        </span>
      </a>
      <span className="bsc-card-buy">
        <CardPrice price={p.price} withheld={p.priceWithheld} />
        <AddToCart
          compact
          productId={p.id}
          name={p.name}
          priced={!p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
        />
      </span>
    </li>
  );
}

/** One banner: the art, the colour block with the huge name, the tagline band, its products. */
function Banner({ d, s }: { d: Store; s: ShowcaseSection }) {
  const kit = kitByKey(d.showcase.kit ?? '');
  const line = s.kind === 'line';
  const c = blockColors(s.color);
  const href = listHash(showcaseQuery(d.brand.slug, s.target));
  const style = {
    '--bsc-block': line ? s.color : c.block,
    '--bsc-band': line ? '#232323' : c.band,
    '--bsc-fs': `${bannerTitleSize(s.title, 'phone')}px`,
  } as CSSProperties;
  const lineName = s.line ? (kit?.lines.find((l) => l.key === s.line)?.name ?? s.title) : s.title;
  return (
    <section
      className={cx('bsc-sec', line && 'is-line')}
      aria-labelledby={`h-bsc-${s.key}`}
      style={style}
    >
      <div className="bsc-banner">
        <a className="bsc-art" href={href} tabIndex={-1} aria-hidden="true">
          {s.image ? (
            <ArtPicture img={s.image} sizes="(min-width: 1024px) 860px, 100vw" />
          ) : (
            <MadeArt
              photos={s.photos}
              from={s.color}
              to={line ? '#3A3A3A' : c.band}
              single={!line}
            />
          )}
        </a>
        <div className="bsc-block">
          {line && s.line && <LineLogo line={s.line} height={40} alt={`${lineName} logo`} />}
          <h2 id={`h-bsc-${s.key}`} className="bsc-title">
            {s.title}
          </h2>
        </div>
        <div className="bsc-band">
          {s.tagline && <p className="bsc-tag">{s.tagline}</p>}
          <a className="bsc-shop" href={href}>
            Shop now<span className="sr-only">: {s.title}</span>
          </a>
        </div>
      </div>
      {s.products.length > 0 && (
        <ul
          className={cx('bsc-cards', `n-${s.products.length}`)}
          aria-label={`${s.title}: featured`}
        >
          {s.products.map((p) => (
            <FeaturedCard key={p.id} p={p} />
          ))}
        </ul>
      )}
      {s.total > s.products.length && (
        <a className="bsc-all" href={href}>
          See all {s.total} <Icon name="chevron" size={16} />
        </a>
      )}
    </section>
  );
}

/** The banners a picked tab keeps (all of them with no tab). */
export function ShowcaseBanners({
  d,
  group,
  mark,
}: {
  d: Store;
  group: string | undefined;
  mark: () => void;
}) {
  const list = d.showcase.sections.filter((s) => sectionInGroup(s, group));
  if (list.length === 0) return null;
  // one banner-name size on a page, set by the longest name (about 0.6 em a letter), so every
  // name fits its column on one line on a wide screen
  const longest = Math.max(4, ...list.filter((s) => s.kind !== 'line').map((s) => s.title.length));
  const fit = Math.min(...list.map((s) => bannerTitleSize(s.title, 'wide')));
  return (
    <div
      className="bsc"
      onClickCapture={mark}
      style={
        { '--bsc-em': (0.6 * longest).toFixed(2), '--bsc-fs-wide': `${fit}px` } as CSSProperties
      }
    >
      {list.map((s) => (
        <Banner key={s.key} d={d} s={s} />
      ))}
    </div>
  );
}
