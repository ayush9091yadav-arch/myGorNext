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
import './filters.css';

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

/** "Ends today", "Ends tomorrow", else "Valid till dd-mm-yyyy" (IST days; Ruling 343). */
export function validTill(validTo: string, today: string): string {
  if (validTo === today) return 'Ends today';
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  if (validTo === next.toISOString().slice(0, 10)) return 'Ends tomorrow';
  return `Valid till ${formatDmy(validTo)}`;
}

/**
 * The offer card (rails and the Offers page): brand, headline, title, chips, end date. `hero`
 * (Home's lead rail, Ruling 343): a dark card, the headline in yellow, "Ends today" when it does.
 */
export function OfferCard({ o, hero, today }: { o: Card; hero?: boolean; today?: string }) {
  if (hero && today) {
    const ends = validTill(o.validTo, today);
    return (
      <li className="oc oc-hero">
        <a href={offerHash(o.id)}>
          <span className="oc-brand">{o.brand.name}</span>
          <span className="oc-head">{o.headline}</span>
          <span className="oc-title">{o.title}</span>
          <OfferChips o={o} />
          <span className="oc-date">
            <span className={ends.startsWith('Ends') ? 'oc-soon' : undefined}>{ends}</span>
            <span className="oc-go" aria-hidden="true">
              View offer ›
            </span>
          </span>
        </a>
      </li>
    );
  }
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
