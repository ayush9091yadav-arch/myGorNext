import { useState } from 'react';
import {
  addOnLabel,
  type ProductBundle,
  type ProductCard as Card,
  type ProductPrice,
  type PriceWithheld,
} from '@mygronext/shared';
import { formatInr, istParts } from '../account/format';
import { Icon, type IconName } from '../account/icons';
import { cx } from '../account/ui';
import type { AccountQuery } from '../account/useAccountQuery';
import { photoSrc, productHash } from './useCatalogue';

/** "₹54,990": catalogue prices are whole rupees, so ".00" is dropped. */
export const rupees = (m: string) => formatInr(m).replace(/\.00$/, '');

/** The only reason a price role sees no price: a stale catalogue (decision 110, Ruling 114). */
export const WITHHELD_TEXT: Readonly<Record<PriceWithheld, string>> = {
  stale: 'Prices are being updated',
};

/** "+ Laptop bag + 2 × Wireless mouse": a bundle's add-ons by name (decision 122). */
export const withText = (b: ProductBundle) => `+ ${b.addOns.map(addOnLabel).join(' + ')}`;

/** The one quiet line for Accounts and Viewer logins (decision 102). */
export const NO_PRICE_ROLE = 'Prices are shown to Owner and Purchaser logins';

/** When a price order was refused (stale prices) and the list fell back to the default order. */
export const PRICE_ORDER_OFF = 'Price order cannot be shown right now';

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
}: {
  id: string | null | undefined;
  alt: string;
  size?: 'thumb' | 'full';
  glyph?: IconName;
  eager?: boolean;
  className?: string;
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
export function ProductCard({ p, eager }: { p: Card; eager?: boolean }) {
  return (
    <li className="pc">
      <a href={productHash(p.id)}>
        <span className="pc-art">
          <Photo id={p.photo?.id} alt={p.name} eager={eager} />
          {(p.isNew || p.bundle) && (
            <span className="pc-tags">
              {p.isNew && <span className="pc-new">New</span>}
              {p.bundle && <span className="pc-bundle">Bundle</span>}
            </span>
          )}
        </span>
        <span className="pc-name">{p.name}</span>
        {p.model && <span className="pc-sub">{p.model}</span>}
        {p.bundle && <span className="pc-with">{withText(p.bundle)}</span>}
        <CardPrice price={p.price} withheld={p.priceWithheld} />
        {p.offerCount > 0 && (
          <span className="pc-offer">
            {p.offerCount === 1 ? 'Brand offer' : `${p.offerCount} brand offers`}
          </span>
        )}
      </a>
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
