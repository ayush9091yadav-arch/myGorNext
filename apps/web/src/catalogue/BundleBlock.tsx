import {
  addOnLabel,
  benefitBody,
  benefitCards,
  benefitTitle,
  can,
  seeAllOffers,
  type BenefitCard,
  type Product,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { useMe } from '../session';
import { ExplainButton } from './OfferExplainer';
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

/**
 * One benefit card (Ruling 344; owner 27-11 Amazon "Offers"): a small white card with a thin grey
 * edge, the kind in bold, the benefit and how in two lines, the banks, and a teal "See offer".
 */
function BenefitTile({ c }: { c: BenefitCard }) {
  return (
    <li className="bcard">
      <a href={offerHash(c.offerId)}>
        <b className="bcard-title">{benefitTitle(c)}</b>
        <span className="bcard-text">{benefitBody(c)}</span>
        {c.bank !== null && <span className="bcard-bank">{c.bank}</span>}
        <span className="bcard-more" aria-hidden="true">
          See offer
          <Icon name="chevron" size={12} />
        </span>
      </a>
    </li>
  );
}

/**
 * Owner 28-11 ("our app is looking very plain", amazon.in's product page): the offers sit open
 * under the title as a row of cards, as Amazon's "Offers" row; the customer explainer beside
 * "See all offers". Nothing when there are no offers.
 */
export function OfferStrip({ p }: { p: Product }) {
  const me = useMe();
  if (p.offers.length === 0) return null;
  const cards = benefitCards(
    p.offers,
    can(me.role, 'catalogue.price') ? (p.price?.amountInclGst ?? null) : null,
  );
  const all = seeAllOffers(p.offers);
  const more =
    'offerId' in all ? offerHash(all.offerId) : offersHash(all.brand ? { brand: all.brand } : {});
  return (
    <section className="pp-ostrip" aria-labelledby="h-ostrip">
      <h2 id="h-ostrip" className="pp-ostrip-head">
        <span className="pp-ostrip-ic" aria-hidden="true">
          <Icon name="percent" size={16} />
        </span>
        Offers for your customer
      </h2>
      {cards.length > 0 ? (
        <ul className="bcards pp-ostrip-cards" aria-label="Offers on this product">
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
      <div className="pp-ostrip-foot">
        <a className="pp-offers-all" href={more}>
          See all offers
          <Icon name="chevron" size={14} />
        </a>
        {/* Ruling 416: the product's name and photo only, never its price. */}
        <ExplainButton offers={p.offers} product={{ name: p.name, photo: p.photo }} />
      </div>
    </section>
  );
}

/**
 * Ruling 344 (owner 23-11): "Offers" on the product page, a row of cards, one per benefit of
 * the live brand offers covering this product, then "See all offers". Consumer offers: no figure is
 * worked out from GroNext's price (Ruling 347); nothing when there are no offers.
 */
export function ProductOffers({ p }: { p: Product }) {
  const me = useMe();
  if (p.offers.length === 0) return null;
  // The price only picks the cashback slab this product reaches (Ruling 380).
  const cards = benefitCards(
    p.offers,
    can(me.role, 'catalogue.price') ? (p.price?.amountInclGst ?? null) : null,
  );
  const all = seeAllOffers(p.offers);
  const more =
    'offerId' in all ? offerHash(all.offerId) : offersHash(all.brand ? { brand: all.brand } : {});
  // review P0 point 37: one closed row under the specifications, never under the price; the
  // space under the price is kept for GroNext's own scheme later.
  return (
    <details className="mod pp-cust">
      <summary className="pp-cust-sum">
        <span className="pp-cust-title">Offers for your customer ({p.offers.length})</span>
        <Icon name="chevron" size={18} className="pp-cust-chev" />
      </summary>
      <section className="pp-offers" aria-label="Customer offers">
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
        {/* Ruling 416: the product's name and photo only, never its price. */}
        <ExplainButton offers={p.offers} product={{ name: p.name, photo: p.photo }} />
      </section>
    </details>
  );
}
