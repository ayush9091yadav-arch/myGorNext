import { useEffect, useState } from 'react';
import {
  orderErrorText,
  rupees,
  withText,
  type CartLine,
  type CartLineProblem,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { HelpCard, Skeleton, cx } from '../account/ui';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { Photo } from '../catalogue/ProductCard';
import { productHash } from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { UnitsStepper } from './AddToCart';
import { loadCart, removeLine, setLineUnits, useCartState } from './cart';
import './orders.css';

/** Why a line cannot go as it is (Ruling 244); never a stock reason. */
export const PROBLEM_TEXT: Readonly<Record<CartLineProblem, string>> = {
  price_on_request: 'Price on request. Call your GroNext team for this one.',
  price_held: 'Prices are being updated. Try again in a little while.',
  not_orderable: 'This one cannot be ordered here. Call your GroNext team.',
  not_listed: 'No longer in the catalogue. Remove it to continue.',
};

/** The band's cart button with the units badge (only for a role that may order). */
export function CartButton({ current }: { current: boolean }) {
  const firmId = useMe().firm.id;
  const { cart } = useCartState();
  useEffect(() => loadCart(firmId), [firmId]);
  const n = cart?.units ?? 0;
  return (
    <a
      className="band-cart"
      href="#cart"
      aria-current={current ? 'page' : undefined}
      aria-label={n > 0 ? `Cart, ${n} ${n === 1 ? 'unit' : 'units'}` : 'Cart'}
    >
      <Icon name="cart" size={24} />
      {n > 0 && (
        <span className="bell-badge cart-badge" aria-hidden="true">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </a>
  );
}

function Line({ line, onError }: { line: CartLine; onError: (msg: string | null) => void }) {
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    onError(null);
    try {
      await fn();
    } catch (err) {
      onError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  };
  const p = line.product;
  // A product that left the catalogue has no product page (its id is the line's).
  const listed = line.problem !== 'not_listed';
  return (
    <li className={cx('cl', line.problem && 'cl-problem')} aria-busy={busy || undefined}>
      {listed ? (
        <a className="cl-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
          <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />
        </a>
      ) : (
        <span className="cl-art" aria-hidden="true">
          <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />
        </span>
      )}
      <div className="cl-body">
        {listed ? (
          <a className="cl-name" href={productHash(p.id)}>
            {p.name}
          </a>
        ) : (
          <span className="cl-name">{p.name}</span>
        )}
        <p className="cl-sub">
          {p.brand}
          {p.model ? ` · ${p.model}` : ''}
        </p>
        {line.bundle && <p className="cl-with">Bundle {withText(line.bundle)}</p>}
        {line.unitPriceInclGst !== null && (
          <p className="cl-unit">
            {rupees(line.unitPriceInclGst)} each <span className="cl-gst">incl. GST</span>
          </p>
        )}
        {line.priceWas !== null && (
          <p className="cl-was" role="note">
            Price changed since you added it: was {rupees(line.priceWas)}
          </p>
        )}
        {line.problem && <p className="cl-prob">{PROBLEM_TEXT[line.problem]}</p>}
        <div className="cl-acts">
          <UnitsStepper
            value={line.units}
            label={`Units of ${p.name}`}
            disabled={busy}
            onChange={(n) => void run(() => setLineUnits(firmId, line.id, n))}
          />
          <button
            type="button"
            className="link cl-remove"
            disabled={busy}
            aria-label={`Remove ${p.name}`}
            onClick={() => void run(() => removeLine(firmId, line.id))}
          >
            Remove
          </button>
        </div>
      </div>
      <p className="cl-total">{line.lineTotalInclGst !== null && rupees(line.lineTotalInclGst)}</p>
    </li>
  );
}

/** `#cart` (plan 13, Ruling 263): the server's cart, prices recomputed on every read. */
export function CartPage() {
  const firmId = useMe().firm.id;
  const { cart, status } = useCartState();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => loadCart(firmId), [firmId]);

  const lines = cart?.lines ?? [];
  return (
    <section className="page cart" aria-labelledby="t-cart">
      <div className="page-head">
        <h1 id="t-cart" className="page-title" tabIndex={-1}>
          Cart
        </h1>
      </div>
      {cart === null ? (
        status === 'error' ? (
          <div className="acct-notice bad" role="status">
            <p>Your cart could not be loaded.</p>
            <button type="button" className="link" onClick={() => loadCart(firmId)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="mod">
            <Skeleton rows={4} />
          </div>
        )
      ) : lines.length === 0 ? (
        <div className="mod cart-empty">
          <p className="empty-big">Your cart is empty.</p>
          <a className="btn primary cart-go" href="#shop">
            <span className="btn-label">Go to Shop</span>
          </a>
        </div>
      ) : (
        <div className="cart-cols">
          <div className="mod cart-lines">
            <div aria-live="polite">
              {error && (
                <p className="msg bad" role="alert">
                  {error}
                </p>
              )}
            </div>
            <ul className="cl-list" aria-label="Products in your cart">
              {lines.map((l) => (
                <Line key={l.id} line={l} onError={setError} />
              ))}
            </ul>
          </div>
          <aside className="mod cart-sum" aria-label="Cart total">
            <p className="sum-line">
              Total ({cart.units} {cart.units === 1 ? 'unit' : 'units'}):{' '}
              <b className="sum-fig">{rupees(cart.totalInclGst)}</b>
            </p>
            <p className="sum-note">
              Incl. GST · indicative. Your salesperson confirms the price and terms; the invoice
              price is final.
            </p>
            {!cart.ready && (
              <p className="sum-warn">Some products cannot be sent as they are. See the notes.</p>
            )}
            {cart.ready ? (
              <a className="btn primary sum-go" href="#checkout">
                <span className="btn-label">Proceed to review</span>
              </a>
            ) : (
              <button type="button" className="btn primary sum-go" disabled>
                <span className="btn-label">Proceed to review</span>
              </button>
            )}
          </aside>
        </div>
      )}
      <HelpCard lead="Need a product that is not here?" text="Call your GroNext team" />
    </section>
  );
}
