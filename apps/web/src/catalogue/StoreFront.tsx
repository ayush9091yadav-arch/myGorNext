import type { CSSProperties, ReactNode } from 'react';
import {
  SCHEME_TAG,
  heroPhotos,
  letterMeta,
  storeHeroSlide,
  storeHeroText,
  type ArtImage,
  type LetterCard,
  type MosaicTile,
  productsText,
  wordmark,
  type BrandStore as Store,
  type ProductCard as Card,
  type StoreLook,
  type StoreRange,
} from '@mygronext/shared';
import { cx } from '../account/ui';
import { Icon } from '../account/icons';
import { BrandLogo, artSrc } from './BrandLogo';
import { artTopic, type ArtEntry } from './brandArt';
import { CATEGORY_GLYPH } from './CategoryGrid';
import { PriceFig, Photo } from './ProductCard';
import { listHash, productHash } from './useCatalogue';

type Art = ReadonlyMap<string, ArtEntry & { src: string }>;

/**
 * Amazon-v2 (owner 27-11, the HP store photos; overrides Ruling 440's "no Welcome to"): the white
 * store header as amazon.in/stores/HP: the brand's mark in a circle, "Welcome to <Brand>" large,
 * and two slanted bars in the brand's colour at the right edge.
 */
export function StoreWelcome({ d, name, hasLogo }: { d: Store; name: string; hasLogo: boolean }) {
  return (
    <header className="sf-welcome" aria-labelledby="t-brand">
      <span className="sf-mark" aria-hidden="true">
        {hasLogo ? (
          <BrandLogo
            slug={d.brand.slug}
            box={{ w: 72, h: 72 }}
            fill={0.78}
            src={d.showcase.logo}
            className="blogo"
          />
        ) : (
          <Wordmark name={name} />
        )}
      </span>
      <h1 id="t-brand" className="sf-title" tabIndex={-1}>
        Welcome to {name}
      </h1>
      <span className="sf-slash" aria-hidden="true">
        <i />
        <i />
      </span>
    </header>
  );
}

/**
 * The store's big picture, full width as amazon.in/stores/HP: the brand's lifestyle picture
 * where the demo has one (local only, see brandArt.ts), else the brand's bundled art slide
 * (Ruling 423), else its real catalogue photos on a soft panel of its colour. Big words at the
 * foot (Amazon's "Collaborate without limits"): the slide's own headline and real count line;
 * a dark "See products" pill at the left.
 */
export function StoreLifestyle({ d, art, onAll }: { d: Store; art: Art; onAll: () => void }) {
  const hero = art.get('hero');
  const slide = hero ? null : storeHeroSlide(d);
  const text = storeHeroText(d);
  const photos = heroPhotos(d);
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  const pictured = hero !== undefined || slide !== null;
  return (
    <div className={cx('mod bs-hero sf-hero', pictured ? 'has-art' : 'is-shelf')}>
      {hero ? (
        <img
          className={cx('sf-hero-img', `at-${hero.focus ?? 'center'}`)}
          src={hero.src}
          alt=""
          loading="eager"
        />
      ) : slide?.image ? (
        <picture>
          <source
            media="(max-width: 767px)"
            srcSet={artSrc(slide.image.narrow)}
            type="image/webp"
          />
          <source srcSet={artSrc(slide.image.wide)} type="image/webp" />
          <img
            className="sf-hero-img"
            src={artSrc(slide.image.wideJpg)}
            alt=""
            loading="eager"
            style={{ objectPosition: `${slide.image.fx}% ${slide.image.fy}%` }}
          />
        </picture>
      ) : (
        <ul className={`bs-hero-shots sf-hero-shots n-${photos.length}`} aria-hidden="true">
          {photos.map((id) => (
            <li key={id}>
              <Photo id={id} alt="" glyph={glyph} eager />
            </li>
          ))}
        </ul>
      )}
      <p className={cx('sf-hero-words', !pictured && 'on-shelf')}>
        <span className="sf-hero-head">{text.headline}</span>
        <span className="sf-hero-sub">{text.sub}</span>
      </p>
      <button type="button" className="sf-see" onClick={onAll}>
        See products
      </button>
    </div>
  );
}

/** The slide the hero shows (none when the demo's own picture is used). */
export const heroSlideId = (d: Store, art: Art): string | null =>
  art.get('hero') ? null : (storeHeroSlide(d)?.id ?? null);

/**
 * The GroNext scheme spot, right under the hero (owner: GroNext schemes, not the brands'
 * consumer offers, take the prominent places): GroNext's own current scheme letter, its dates
 * and a link to read it. Only for a role that may read letters.
 */
export function SchemeSpot({ schemes }: { schemes: readonly LetterCard[] }) {
  const top = schemes[0];
  if (!top) return null;
  const m = letterMeta(top);
  const line = [m.valid, schemes.length > 1 ? `+${schemes.length - 1} more` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <a
      className="mod sf-scheme"
      href={`#letter/${top.id}`}
      aria-label={`${SCHEME_TAG}: ${top.title}. Read the letter`}
    >
      <span className="sf-scheme-ic" aria-hidden="true">
        <Icon name="percent" size={26} />
      </span>
      <span className="sf-scheme-text">
        <span className="sf-scheme-label">{SCHEME_TAG}</span>
        <span className="sf-scheme-title">{top.title}</span>
        {line && <span className="sf-scheme-valid">{line}</span>}
      </span>
      <span className="sf-scheme-go">
        Read the letter
        <Icon name="chevron" size={16} />
      </span>
    </a>
  );
}

/** A mosaic picture: the bundled art, the phone's smaller file on a narrow screen. */
function ArtPicture({ image, wide }: { image: ArtImage; wide: boolean }) {
  return (
    <picture>
      <source media="(max-width: 767px)" srcSet={artSrc(image.narrow)} type="image/webp" />
      <source srcSet={artSrc(wide ? image.wide : image.narrow)} type="image/webp" />
      <img
        src={artSrc(wide ? image.wideJpg : image.narrowJpg)}
        alt={image.alt}
        loading="lazy"
        decoding="async"
        style={{ objectPosition: `${image.fx}% ${image.fy}%` }}
      />
    </picture>
  );
}

/**
 * Amazon's picture mosaic ("Enhance your gaming life" with its tiles under it, "Go Beyond"): the
 * first picture as a split feature (big words and "Shop Now" on white at the left, the picture
 * at the right), `between` (the category tiles) under it, then the other pictures side by side
 * in mixed sizes, each with its words on it. Every tile opens its own list.
 */
export function StoreMosaic({
  tiles,
  between,
  mark,
}: {
  tiles: readonly MosaicTile[];
  between?: ReactNode;
  mark: () => void;
}) {
  const [first, ...rest] = tiles;
  if (!first) return <>{between}</>;
  return (
    <section className="sf-mosaic" aria-labelledby="h-bs-mosaic" onClickCapture={mark}>
      <h2 id="h-bs-mosaic" className="sr-only">
        Explore the range
      </h2>
      <a className="mod sf-feature" href={listHash(first.query)}>
        <span className="sf-feature-text">
          <span className="sf-feature-head">{first.headline}</span>
          {first.sub && <span className="sf-feature-sub">{first.sub}</span>}
          <span className="sf-feature-go">Shop Now</span>
        </span>
        <span className="sf-feature-pic">
          <ArtPicture image={first.image} wide />
          <i className="sf-feature-slash" aria-hidden="true" />
        </span>
      </a>
      {between}
      {rest.length > 0 && (
        <ul className={`sf-mosaic-grid n-${rest.length}`}>
          {rest.map((t) => (
            <li key={t.key}>
              <a className="sf-mtile" href={listHash(t.query)}>
                <ArtPicture image={t.image} wide={rest.length === 1} />
                <span className="sf-mtile-words">
                  <span className="sf-mtile-head">{t.headline}</span>
                  {t.sub && <span className="sf-mtile-sub">{t.sub}</span>}
                </span>
                <span className="sf-mtile-go">Shop Now</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The brand's wordmark tile (no logo until a brand confirms one, decision 105). */
export function Wordmark({ name }: { name: string }) {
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

/** "Laptop HP 16-BY0095AU": the catalogue name up to its bracket (the specs are the next line). */
const rowTitle = (p: Card) => p.name.split(' (')[0] ?? p.name;
const rowSpec = (p: Card) => {
  const inBrackets = /\(([^)]+)\)/.exec(p.name)?.[1]?.replace(/\//g, ', ');
  return p.specLine ?? inBrackets ?? null;
};

/** Amazon's store row: the name large and bold, the specs, the price; the photo at the right. */
export function StoreRow({ p }: { p: Card }) {
  const spec = rowSpec(p);
  return (
    <li className="sf-row">
      <a href={productHash(p.id)}>
        <span className="sf-row-text">
          <span className="sf-row-name">{rowTitle(p)}</span>
          {spec && <span className="sf-row-spec">{spec}</span>}
          {p.price?.amountInclGst ? (
            <span className="sf-row-price">
              <PriceFig amount={p.price.amountInclGst} />
              <span className="sf-row-gst">incl. GST</span>
            </span>
          ) : null}
        </span>
        <Photo id={p.photo?.id} similar={p.photo?.similar} alt="" className="sf-row-ph" />
      </a>
    </li>
  );
}

/** A colour dark enough that black words would not read on it (OMEN's black, a navy). */
function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 60;
}

/**
 * Amazon-v2: "Shop by range" as Amazon's category banners (owner photos 6 and 7): a picture on
 * top (the demo's lifestyle picture for the range, else its real catalogue photos), then a block
 * in the range's colour with its name huge in black, its real line (models, spec range) and a
 * black "Shop Now"; beside it on a computer (under it on a phone) its products as rows with the
 * photo at the right. A picture is used once per store.
 */
export function RangeBanners({
  ranges,
  look,
  art,
  mark,
}: {
  ranges: readonly StoreRange[];
  look: StoreLook;
  art: Art;
  mark: () => void;
}) {
  const used = new Set<string>(['hero']);
  return (
    <section className="sf-ranges" aria-labelledby="h-bs-ranges" onClickCapture={mark}>
      <h2 id="h-bs-ranges" className="sr-only">
        Shop by range
      </h2>
      {ranges.map((r) => {
        const topic = artTopic(r.kind === 'category' ? r.title : `${r.key} ${r.title}`);
        // a plural range name ("TVs", "Desktops") finds the singular topic's picture
        const key = art.has(topic) ? topic : topic.replace(/s$/, '');
        const pic = !used.has(key) ? art.get(key) : undefined;
        if (pic) used.add(key);
        const color = r.color || look.band;
        const dark = isDark(color);
        return (
          <article
            key={r.key}
            className={cx('mod sf-range', dark && 'is-dark', r.products.length === 0 && 'no-rows')}
            aria-labelledby={`h-r-${r.key}`}
            style={{ '--rc': color } as CSSProperties}
          >
            <a className="sf-banner" href={listHash(r.query)} aria-label={`Shop ${r.title}`}>
              <span className="sf-banner-pic">
                {pic ? (
                  <img src={pic.src} alt="" loading="lazy" />
                ) : (
                  <span
                    className={`bs-hero-shots sf-banner-shots n-${Math.min(r.photos.length, 3)}`}
                  >
                    {r.photos.slice(0, 3).map((id) => (
                      <Photo key={id} id={id} alt="" />
                    ))}
                  </span>
                )}
                {/* amazon.in/stores/HP: the brand's slanted bar at the picture's top left */}
                <i className="sf-banner-slash" aria-hidden="true" />
              </span>
              <span className="sf-banner-word">
                <span id={`h-r-${r.key}`} className="sf-banner-name">
                  {r.title}
                </span>
              </span>
              <span className="sf-banner-foot">
                <span className="sf-banner-line">{r.tagline ?? productsText(r.total)}</span>
                <span className="sf-banner-go">Shop Now</span>
              </span>
            </a>
            {r.products.length > 0 && (
              <ul className="sf-rows" aria-label={r.title}>
                {r.products.slice(0, 3).map((p) => (
                  <StoreRow key={p.id} p={p} />
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </section>
  );
}
