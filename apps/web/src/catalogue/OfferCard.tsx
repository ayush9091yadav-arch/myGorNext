import {
  brandLogo,
  AUDIENCE_LABEL,
  OFFER_TYPE_LABEL,
  benefitRows,
  validText,
  type OfferCard as Card,
  endsSoonText,
  offerTitleShown,
} from '@mygronext/shared';
import { formatDmy } from '../account/format';
import { offerHash } from './useCatalogue';
import { BrandLogo } from './BrandLogo';
import { WordClamp } from './ProductCard';
import './offers.css';

/*
 * Brand offers as data (decision 120): the brand's name, the approved title, the type and
 * audience, the dates and the structured benefits. GroNext adds no promise, no countdown, no
 * "% off" and no button to claim anything.
 */

/** Shared with the app (`@mygronext/shared` catalogue-view). */
export { benefitRows, validText };

/** Type and audience chips: "Card cashback", "For your customers". */
export function OfferChips({ o }: { o: Pick<Card, 'type' | 'audience'> }) {
  return (
    <span className="oc-chips">
      <span className="oc-chip">{OFFER_TYPE_LABEL[o.type]}</span>
      <span className={o.audience === 'partners' ? 'oc-chip oc-aud-p' : 'oc-chip'}>
        {AUDIENCE_LABEL[o.audience]}
      </span>
    </span>
  );
}

/**
 * The offer card (rails and the Offers page): brand, headline, title, chips, end date. In the
 * brand's own store (Ruling 421) the brand label gives way to an "Offer" badge, and the card
 * ends with "See offer".
 */
export function OfferCard({ o, inStore = false }: { o: Card; inStore?: boolean }) {
  return (
    <li className={inStore ? 'oc oc-store' : 'oc'}>
      <a href={offerHash(o.id)}>
        {/* owner 11-12-2026: no "Customer offer" badge anywhere; in a brand's store the card
            starts with the headline */}
        {inStore ? null : brandLogo(o.brand.slug) ? (
          // Ruling 423: the brand's logo in place of its name (the name is still read out)
          <span className="oc-brand oc-logo">
            <BrandLogo slug={o.brand.slug} box={{ w: 96, h: 28 }} fill={0.5} decorative />
            <span className="sr-only">{o.brand.name}</span>
          </span>
        ) : (
          <span className="oc-brand">{o.brand.name}</span>
        )}
        {/* review P1 point 43: up to three lines of headline and two of title, each cut only at
            a word; a brand store's card as before */}
        {inStore ? (
          <>
            <span className="oc-head">{o.headline}</span>
            <span className="oc-title">{offerTitleShown(o.title, o.brand.name)}</span>
          </>
        ) : (
          <>
            <span className="oc-head">
              <WordClamp text={o.headline} lines={3} />
            </span>
            <span className="oc-title">
              <WordClamp text={offerTitleShown(o.title, o.brand.name)} lines={2} />
            </span>
          </>
        )}
        <OfferChips o={o} />
        <span className="oc-date">
          {endsSoonText(o.validTo) ? (
            <b className="oc-ends">{endsSoonText(o.validTo)}</b>
          ) : (
            <>Ends {formatDmy(o.validTo)}</>
          )}
        </span>
        {inStore && <span className="oc-see">See offer</span>}
      </a>
    </li>
  );
}

/** A compact offer row (the product page): brand · headline, title, end date. */
export function OfferRow({ o }: { o: Card }) {
  return (
    <li className="orow">
      <a href={offerHash(o.id)}>
        <span className="orow-head">
          <b>{o.headline}</b> <span className="orow-brand">{o.brand.name}</span>
        </span>
        <span className="orow-title">{offerTitleShown(o.title, o.brand.name)}</span>
        <span className="orow-date">
          {OFFER_TYPE_LABEL[o.type]} · {AUDIENCE_LABEL[o.audience]} · Valid to{' '}
          {formatDmy(o.validTo)}
        </span>
      </a>
    </li>
  );
}
