import { addOnLabel, type Product } from '@mygronext/shared';
import { OfferRow } from './OfferCard';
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
        {p.bundle.addOns.map((a) => (
          <li key={`${a.name}-${a.units}`}>{addOnLabel(a)}</li>
        ))}
      </ul>
    </section>
  );
}

/** The live brand offers on this product (decision 124); nothing when there are none. */
export function ProductOffers({ p }: { p: Product }) {
  if (p.offers.length === 0) return null;
  return (
    <section className="pp-offers" aria-labelledby="h-pp-offers">
      <h2 id="h-pp-offers" className="pp-bundle-title">
        Brand offers on this product
      </h2>
      <ul className="orows">
        {p.offers.map((o) => (
          <OfferRow key={o.id} o={o} />
        ))}
      </ul>
    </section>
  );
}
