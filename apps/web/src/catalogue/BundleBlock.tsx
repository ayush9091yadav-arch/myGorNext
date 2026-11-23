import {
  addOnLabel,
  benefitCards,
  can,
  seeAllOffers,
  type BenefitCard,
  type Product,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { useMe } from '../session';
import { offerHash, offersHash } from './useCatalogue';
import './offers.css';

/**
 * A bundled model is shown as the bundle (decision 122): this product and its add-ons by name.
 * The one bundle price is the product's price block above (price roles only); no add-on price
 * or saving exists anywhere.
 */
export function BundleBlock({ p }: { p: Product }) {
  if (!p.bundle) return null;
  return (
    <section className="pp-bundle" aria-labelledby="h-bundle">
      <h2 id="h-bundle" className="pp-bundle-title">
        Sold as a bundle
      </h2>
      <ul className="pp-bundle-list">
        <li>This product</li>
        {p.bundle.addOns.map((a, i) => (
          <li key={i}>{addOnLabel(a)}</li>
        ))}
      </ul>
    </section>
  );
}

/** One benefit card: the figure on a yellow mark, the words, the bank, the amount (Ruling 344). */
function BenefitTile({ c }: { c: BenefitCard }) {
  return (
    <li className="bcard">
      <a href={offerHash(c.offerId)}>
        <span className="bcard-text">
          {c.lead !== null && <mark className="bcard-lead">{c.lead}</mark>}
          {c.lead !== null ? ' ' : ''}
          {c.text}
        </span>
        <span className="bcard-foot">
          <span className="bcard-bank">{c.bank ?? ''}</span>
          {c.amount !== null && <span className="bcard-amount">{c.amount}</span>}
        </span>
      </a>
    </li>
  );
}

/**
 * Ruling 344 (owner 23-11): "Offers" on the product page, a row of cards, one per benefit of
 * the live brand offers covering this product, then "See all offers". A computed figure only
 * for a price role with a price; nothing when there are no offers.
 */
export function ProductOffers({ p }: { p: Product }) {
  const me = useMe();
  if (p.offers.length === 0) return null;
  const price = can(me.role, 'catalogue.price') ? (p.price?.amountInclGst ?? null) : null;
  const cards = benefitCards(p.offers, price);
  const all = seeAllOffers(p.offers);
  const more =
    'offerId' in all ? offerHash(all.offerId) : offersHash(all.brand ? { brand: all.brand } : {});
  return (
    <section className="pp-offers" aria-labelledby="h-pp-offers">
      <h2 id="h-pp-offers" className="pp-offers-title">
        <span className="pp-pct" aria-hidden="true">
          <Icon name="percent" size={14} />
        </span>
        Offers
      </h2>
      {cards.length > 0 ? (
        <ul className="bcards" aria-label="Offers on this product">
          {cards.map((c) => (
            <BenefitTile key={c.key} c={c} />
          ))}
        </ul>
      ) : (
        <ul className="bcards-plain">
          {p.offers.map((o) => (
            <li key={o.id}>
              <a href={offerHash(o.id)}>
                {o.brand.name}: {o.headline}
              </a>
            </li>
          ))}
        </ul>
      )}
      <a className="pp-offers-all" href={more}>
        See all offers
        <Icon name="chevron" size={14} />
      </a>
    </section>
  );
}
