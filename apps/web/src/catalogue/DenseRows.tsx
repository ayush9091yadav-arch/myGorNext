import type { ProductCard as Card } from '@mygronext/shared';
import { modelText } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { AddToCart } from '../orders/AddToCart';
import { AskPrice, onRequest } from './AskPrice';
import { CardPrice, Photo } from './ProductCard';
import { productHash } from './useCatalogue';
import type { ListView } from './viewPref';

/** Ruling 433 (review point 23): the "Grid | List" control, computer widths only. */
export function ViewToggle({
  view,
  onChange,
}: {
  view: ListView;
  onChange: (v: ListView) => void;
}) {
  return (
    <div className="view-toggle" role="group" aria-label="View">
      <button type="button" aria-pressed={view === 'grid'} onClick={() => onChange('grid')}>
        <Icon name="grid" size={16} />
        Grid
      </button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => onChange('list')}>
        <Icon name="list" size={16} />
        List
      </button>
    </div>
  );
}

/**
 * Ruling 433 (review point 23): the dense List view for a back-office person ordering many lines:
 * one row per product: a 40 px photo, the model, the name, the spec line, the price (or "Price
 * on request" with "Ask the price"), a units box and Add (the line's stepper once in the cart).
 */
export function DenseRows({ items, label }: { items: readonly Card[]; label: string }) {
  return (
    <ul className="dense" aria-label={label}>
      {items.map((p, i) => {
        const model = modelText(p.model);
        return (
          <li key={p.id} className="dense-row">
            <a className="dense-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
              <Photo id={p.photo?.id} similar={p.photo?.similar} alt="" eager={i < 8} />
            </a>
            <div className="dense-what">
              <a className="dense-name" href={productHash(p.id)} title={p.name}>
                {model ?? p.name}
              </a>
              {model && <span className="dense-sub">{p.name}</span>}
              {p.specLine && <span className="dense-spec">{p.specLine}</span>}
            </div>
            <div className="dense-price">
              <CardPrice price={p.price} withheld={p.priceWithheld} />
            </div>
            <div className="dense-buy">
              <AddToCart
                dense
                productId={p.id}
                name={p.name}
                priced={!p.priceWithheld && (p.price?.amountInclGst ?? null) !== null}
              />
              {onRequest(p.price, p.priceWithheld) && (
                <AskPrice name={p.name} category={p.category} />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
