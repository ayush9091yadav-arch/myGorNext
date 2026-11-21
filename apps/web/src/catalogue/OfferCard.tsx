import {
  AUDIENCE_LABEL,
  OFFER_TYPE_LABEL,
  benefitRows,
  validText,
  type OfferCard as Card,
} from '@mygronext/shared';
import { formatDmy } from '../account/format';
import { offerHash } from './useCatalogue';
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

/** The offer card (rails and the Offers page): brand, headline, title, chips, end date. */
export function OfferCard({ o }: { o: Card }) {
  return (
    <li className="oc">
      <a href={offerHash(o.id)}>
        <span className="oc-brand">{o.brand.name}</span>
        <span className="oc-head">{o.headline}</span>
        <span className="oc-title">{o.title}</span>
        <OfferChips o={o} />
        <span className="oc-date">Valid to {formatDmy(o.validTo)}</span>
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
        <span className="orow-title">{o.title}</span>
        <span className="orow-date">
          {OFFER_TYPE_LABEL[o.type]} · {AUDIENCE_LABEL[o.audience]} · Valid to{' '}
          {formatDmy(o.validTo)}
        </span>
      </a>
    </li>
  );
}
