import { useEffect, useState } from 'react';
import {
  NO_PRICE_ROLE,
  PRICE_ORDER_OFF,
  WITHHELD_TEXT,
  rupees,
  withText,
  type ProductCard as Card,
  type ProductPrice,
  type PriceWithheld,
} from '@mygronext/shared';
import { istParts } from '../account/format';
import { Icon, type IconName } from '../account/icons';
import { cx } from '../account/ui';
import { AddToCart } from '../orders/AddToCart';
import { WishHeart } from '../orders/wish';
import type { AccountQuery } from '../account/useAccountQuery';
import { photoSrc, productHash, usePrefetchProduct } from './useCatalogue';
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

/**
 * C-product card (study 1.7): square photo on a tile, 2-line name, model, price, "New". Plan 7
 * marks (decision 124): a "Bundle" tag and the "+ add-on" line for a bundled model, and a
 * "Brand offer" line when a live offer covers it.
 */
export function ProductCard({
  p,
  eager,
  prefetch,
  why,
}: {
  p: Card;
  /** Ruling 415: on a "Similar products" card, its key specs ("Core i5 · 16 GB · 512 GB"). */
  why?: string | null;
  eager?: boolean;
  /** Ruling 396: one of the first few cards of a list or rail; its page is fetched ahead. */
  prefetch?: boolean;
}) {
  const ahead = usePrefetchProduct();
  useEffect(() => {
    if (prefetch) ahead(p.id, true);
  }, [prefetch, ahead, p.id]);
  return (
    <li className="pc">
      <a href={productHash(p.id)} onMouseEnter={() => ahead(p.id)} onFocus={() => ahead(p.id)}>
        <span className="pc-art">
          <Photo id={p.photo?.id} alt={p.name} eager={eager} />
          {(p.isNew || p.bundle) && (
            <span className="pc-tags">
              {p.isNew && <span className="pc-new">New</span>}
              {p.bundle && <span className="pc-bundle">Bundle</span>}
            </span>
          )}
          {/* Ruling 343: the offer badge on the photo. */}
          {p.offerCount > 0 && (
            <span className="pc-offer">
              {p.offerCount === 1 ? 'Brand offer' : `${p.offerCount} brand offers`}
            </span>
          )}
        </span>
        <span className="pc-name">{p.name}</span>
        {why && <span className="pc-why">{why}</span>}
        {p.model && <span className="pc-sub">{p.model}</span>}
        {p.bundle && <span className="pc-with">{withText(p.bundle)}</span>}
        <CardPrice price={p.price} withheld={p.priceWithheld} />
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
export function CatalogueNotice({ q }: { q: AccountQuery<unknown> }) {
  switch (q.state) {
    case 'ok':
    case 'off':
      return null;
    case 'loading':
      return (
        <p className="acct-loading" role="status">
          Loading the catalogue…
        </p>
      );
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
