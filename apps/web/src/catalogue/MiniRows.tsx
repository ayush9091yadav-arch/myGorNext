import type { ProductCard as Card } from '@mygronext/shared';
import { SectionHeader } from '../account/ui';
import { AddToCart } from '../orders/AddToCart';
import { CardPrice, Photo, WordClamp } from './ProductCard';
import { productHash } from './useCatalogue';
import './mini-rows.css';

/**
 * Owner 27-11 ("looks empty", Amazon's "Buy it again" side column on Your Orders): a short list of
 * products as small rows: the photo, the name (2 lines), the price as cards show it and a compact
 * Add to cart. The same price and button atoms as the cards; nothing here a card would not show.
 */
export function MiniRows({
  id,
  title,
  href,
  items,
  max = 5,
}: {
  id: string;
  title: string;
  href?: string;
  items: readonly Card[];
  max?: number;
}) {
  const shown = items.slice(0, max);
  if (shown.length === 0) return null;
  return (
    <section className="card mini" aria-labelledby={id}>
      <SectionHeader id={id} title={title} href={href} />
      <ul className="mini-list" aria-label={title}>
        {shown.map((p) => (
          <li key={p.id} className="mini-row">
            <a className="mini-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
              <Photo id={p.photo?.id} similar={p.photo?.similar} alt="" />
            </a>
            <div className="mini-what">
              <a className="mini-name" href={productHash(p.id)}>
                <WordClamp text={p.name} lines={2} />
              </a>
              <CardPrice price={p.price} withheld={p.priceWithheld} />
              <AddToCart
                compact
                productId={p.id}
                name={p.name}
                priced={!p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
