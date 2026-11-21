import {
  AUDIENCE_LABEL,
  EMI_LABEL,
  OFFER_TYPE_LABEL,
  type OfferBenefit,
  type OfferCard as Card,
} from '@mygronext/shared';
import { formatDmy } from '../account/format';
import { rupees } from './ProductCard';
import { offerHash } from './useCatalogue';
import './offers.css';

/*
 * Brand offers as data (decision 120): the brand's name, the approved title, the type and
 * audience, the dates and the structured benefits. GroNext adds no promise, no countdown, no
 * "% off" and no button to claim anything.
 */

/** "Valid 01-11-2026 to 30-11-2026". */
export const validText = (from: string, to: string) =>
  `Valid ${formatDmy(from)} to ${formatDmy(to)}`;

/** The rows that describe one benefit line, from its structured fields only. */
export function benefitRows(b: OfferBenefit, brand: string): string[] {
  const rows: string[] = [];
  const on = b.cardLabel ? ` on ${b.cardLabel}` : '';
  if (b.cardCashback !== null && Number(b.cardCashback) > 0)
    rows.push(`${rupees(b.cardCashback)} cashback${on}`);
  if (b.cardCashbackPct !== null && b.cardCashbackPct > 0)
    rows.push(`${Number(b.cardCashbackPct.toFixed(2))}% cashback${on || ' on cards'}`);
  if (b.upiCashback !== null && Number(b.upiCashback) > 0)
    rows.push(`${rupees(b.upiCashback)} UPI cashback${b.upiNote ? ` · ${b.upiNote}` : ''}`);
  if (b.slabCashback !== null && Number(b.slabCashback) > 0)
    rows.push(`${rupees(b.slabCashback)} cashback`);
  if (b.emiType !== null)
    rows.push(
      `${EMI_LABEL[b.emiType]}${b.emiTenures ? ` · ${b.emiTenures}${/month/i.test(b.emiTenures) ? '' : ' months'}` : ''}`,
    );
  if (b.benefitText) rows.push(b.benefitText);
  if (b.minBill !== null && Number(b.minBill) > 0)
    rows.push(`On bills of ${rupees(b.minBill)} or more`);
  if (b.maxAmount !== null && Number(b.maxAmount) > 0) rows.push(`Up to ${rupees(b.maxAmount)}`);
  if (b.banks) rows.push(`Banks: ${b.banks}`);
  if (b.validTo) rows.push(`This part runs to ${formatDmy(b.validTo)}`);
  rows.push(
    b.appliesTo.kind === 'group'
      ? `Applies to ${brand} ${b.appliesTo.group.name}`
      : b.appliesTo.kind === 'items'
        ? `Applies to ${b.appliesTo.count} ${b.appliesTo.count === 1 ? 'product' : 'products'}`
        : `Applies to every ${brand} product`,
  );
  return rows;
}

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
