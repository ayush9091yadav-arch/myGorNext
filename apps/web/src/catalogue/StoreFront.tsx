import type { CSSProperties } from 'react';
import {
  heroPhotos,
  productsText,
  wordmark,
  type BrandStore as Store,
  type ProductCard as Card,
  type StoreLook,
  type StoreRange,
} from '@mygronext/shared';
import { cx } from '../account/ui';
import { BrandLogo } from './BrandLogo';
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
 * The store's big picture: the brand's lifestyle picture where the demo has one (local only,
 * see brandArt.ts), else its real catalogue photos standing on a soft panel of its colour; the
 * real count line and a dark "See products" pill at the foot, as Amazon's.
 */
export function StoreLifestyle({
  d,
  art,
  line,
  onAll,
}: {
  d: Store;
  art: Art;
  line: string;
  onAll: () => void;
}) {
  const hero = art.get('hero');
  const photos = heroPhotos(d);
  const glyph = CATEGORY_GLYPH[d.categories[0] ?? 'OTHER'];
  return (
    <div className={cx('mod bs-hero sf-hero', hero ? 'has-art' : 'is-shelf')}>
      {hero ? (
        <img
          className={cx('sf-hero-img', `at-${hero.focus ?? 'center'}`)}
          src={hero.src}
          alt=""
          loading="eager"
        />
      ) : (
        <ul className={`bs-hero-shots sf-hero-shots n-${photos.length}`} aria-hidden="true">
          {photos.map((id) => (
            <li key={id}>
              <Photo id={id} alt="" glyph={glyph} eager />
            </li>
          ))}
        </ul>
      )}
      <p className={cx('sf-hero-line', hero && `on-${hero.focus === 'left' ? 'right' : 'left'}`)}>
        {line}
      </p>
      <button type="button" className="sf-see" onClick={onAll}>
        See products
      </button>
    </div>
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
        <Photo id={p.photo?.id} alt="" className="sf-row-ph" />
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
        const pic = !used.has(topic) ? art.get(topic) : undefined;
        if (pic) used.add(topic);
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
