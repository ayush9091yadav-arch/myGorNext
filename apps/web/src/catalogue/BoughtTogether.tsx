import { useState } from 'react';
import {
  BOUGHT_TOGETHER_MIN,
  boughtTogetherSelection,
  can,
  orderErrorText,
  type Product,
  type ProductCard as Card,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { addToCart, useOrdering } from '../orders/cart';
import { showAdded } from '../orders/added';
import { CardPrice, Photo, rupees } from './ProductCard';
import { productHash } from './useCatalogue';

/** The figure a price role sees on a card, or null (price on request, withheld, no price role). */
const figure = (c: Card): string | null =>
  c.priceWithheld === undefined ? (c.price?.amountInclGst ?? null) : null;

/**
 * "Frequently bought together" (owner 23-11-2026), Amazon style: this product and the 2 or 3
 * products dealers usually buy with it (from real GroNext invoices, picked by the API), photos with
 * "+" between, a tick for each, the total of the ticked figures and one button that adds one unit
 * of each ticked product. Only a role that may order gets ticks, a total and the button, and only
 * for products with a figure; Accounts and Viewer see the products and names only. Nothing at all
 * with fewer than 2 suggestions (or from an older API that sends none).
 */
export function BoughtTogether({
  p,
  others: given,
  title = 'Frequently bought together',
}: {
  p: Product;
  /**
   * Owner 27-11: when the API has no co-purchase cards, the product page passes the accessories
   * of related item groups instead (under their own title, never "Frequently bought together").
   */
  others?: readonly Card[];
  title?: string;
}) {
  const me = useMe();
  const firmId = me.firm.id;
  const { place } = useOrdering();
  const others = given ?? p.boughtTogether ?? [];
  const all: Card[] = [p, ...others];
  const buy = place && can(me.role, 'catalogue.price');
  const entries = all.map((c) => ({ id: c.id, amount: buy ? figure(c) : null }));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(entries.filter((e) => e.amount !== null).map((e) => e.id)),
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (others.length < BOUGHT_TOGETHER_MIN) return null;
  const sel = boughtTogetherSelection(entries, ticked);
  const addable = new Set(entries.filter((e) => e.amount !== null).map((e) => e.id));

  const toggle = (id: string) => {
    setDone(null);
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  async function addAll() {
    if (busy || sel.ids.length === 0) return;
    setBusy(true);
    setError(null);
    setDone(null);
    let added = 0;
    try {
      // one at a time, in order: the cart is the server's, each answer is the new cart
      for (const id of sel.ids) {
        await addToCart(firmId, id, 1);
        added++;
      }
      setDone(added);
      // owner 27-11: the same "Added to cart" sheet as every Add to cart
      showAdded(sel.ids.includes(p.id) ? p.id : sel.ids[0]!);
    } catch (err) {
      if (added > 0) setDone(added);
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mod fbt" aria-labelledby="h-fbt">
      <h2 id="h-fbt" className="sec-title">
        {title}
      </h2>
      <div className="fbt-body">
        <ol className="fbt-pics" aria-hidden="true">
          {all.map((c, i) => (
            <li key={c.id} className={cx('fbt-pic', buy && !ticked.has(c.id) && 'fbt-off')}>
              {i > 0 && (
                <span className="fbt-plus">
                  <Icon name="plus" size={18} />
                </span>
              )}
              <Photo id={c.photo?.id} alt="" />
            </li>
          ))}
        </ol>
        <div className="fbt-side">
          <ul className="fbt-list">
            {all.map((c, i) => {
              const label = (
                <>
                  {i === 0 && <b className="fbt-this">This item: </b>}
                  {i === 0 ? (
                    <span className="fbt-name">{c.name}</span>
                  ) : (
                    <a className="fbt-name" href={productHash(c.id)}>
                      {c.name}
                    </a>
                  )}
                  <CardPrice price={c.price} withheld={c.priceWithheld} />
                </>
              );
              return (
                <li key={c.id} className="fbt-row">
                  {buy && addable.has(c.id) ? (
                    <label className="fbt-tick">
                      <input
                        type="checkbox"
                        checked={ticked.has(c.id)}
                        onChange={() => toggle(c.id)}
                        aria-label={c.name}
                      />
                      <span className="fbt-text">{label}</span>
                    </label>
                  ) : (
                    <span className="fbt-text">{label}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {buy && (
            <div className="fbt-buy">
              {sel.total !== null && (
                <p className="fbt-total">
                  Total price: <b>{rupees(sel.total)}</b> <span className="pc-gst">incl. GST</span>
                </p>
              )}
              <button
                type="button"
                className={cx('btn atc-btn fbt-btn', busy && 'busy')}
                disabled={sel.ids.length === 0}
                onClick={() => void addAll()}
              >
                <span className="btn-label">{sel.label}</span>
              </button>
              <div className="atc-msg" aria-live="polite">
                {done !== null && (
                  <p className="atc-done" role="status">
                    <Icon name="check" size={16} />
                    {done} added to your cart · <a href="#cart">Go to cart</a>
                  </p>
                )}
                {error && (
                  <p className="msg bad" role="alert">
                    {error}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
