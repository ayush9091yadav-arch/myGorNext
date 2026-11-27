import { useEffect, useState, type CSSProperties } from 'react';
import {
  orderErrorText,
  rupees,
  withText,
  type CartLine,
  type CartLineProblem,
  modelText,
} from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { EmptyState } from '../account/EmptyState';
import { HelpCard, Skeleton, cx } from '../account/ui';
import { useBandHeight } from '../catalogue/useBandHeight';
import { CATEGORY_GLYPH } from '../catalogue/CategoryGrid';
import { Photo, PriceFig, WordClamp } from '../catalogue/ProductCard';
import { productHash } from '../catalogue/useCatalogue';
import { useMe } from '../session';
import { UnitsStepper } from './AddToCart';
import { GstRows, useGstSplit } from './gst';
import {
  deleteSaved,
  loadCart,
  moveToCart,
  removeLine,
  saveForLater,
  setLineUnits,
  useCartState,
} from './cart';
import './orders.css';

/** Why a line cannot go as it is (Ruling 244); never a stock reason. */
export const PROBLEM_TEXT: Readonly<Record<CartLineProblem, string>> = {
  price_on_request: 'Price on request. Call your GroNext team for this one.',
  price_held: 'Prices are being updated. Try again in a little while.',
  not_listed: 'No longer offered by GroNext. Remove it to continue.',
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
      <Icon name="cart" size={22} />
      {n > 0 && (
        <span className="bell-badge cart-badge" aria-hidden="true">
          {n > 99 ? '99+' : n}
        </span>
      )}
      <span className="band-cart-text" aria-hidden="true">
        Cart
      </span>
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
        {/* Ruling 424: the name in at most two lines, ending at a word (the whole name is read) */}
        {listed ? (
          <a
            className="cl-name"
            href={productHash(p.id)}
            title={p.name}
            aria-label={`Open ${p.name}`}
          >
            <WordClamp text={p.name} />
          </a>
        ) : (
          <span className="cl-name" title={p.name}>
            <WordClamp text={p.name} />
          </span>
        )}
        {/* Ruling 424: on a phone the line total sits right under the name */}
        {line.lineTotalInclGst !== null && (
          <p className="cl-total-in">
            <PriceFig amount={line.lineTotalInclGst} />
          </p>
        )}
        <p className="cl-sub">
          {p.brand}
          {modelText(p.model) ? ` · ${modelText(p.model)}` : ''}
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
          {/* Ruling 422: Remove and Save for later stay side by side (on a phone, one row under
              the units) */}
          <span className="cl-links">
            <button
              type="button"
              className="link cl-remove"
              disabled={busy}
              aria-label={`Remove ${p.name}`}
              onClick={() => void run(() => removeLine(firmId, line.id))}
            >
              Remove
            </button>
            {/* Ruling 400: out of the cart, kept with its units under it. */}
            {listed && (
              <button
                type="button"
                className="link cl-remove"
                disabled={busy}
                aria-label={`Save ${p.name} for later`}
                onClick={() => void run(() => saveForLater(firmId, line.id))}
              >
                Save for later
              </button>
            )}
          </span>
        </div>
      </div>
      <p className="cl-total">
        {line.lineTotalInclGst !== null && <PriceFig amount={line.lineTotalInclGst} />}
      </p>
    </li>
  );
}

/** Ruling 400: one "Saved for later" line: Move to cart (with its units) and Delete. */
function SavedLine({ line, onError }: { line: CartLine; onError: (msg: string | null) => void }) {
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
  const listed = line.problem !== 'not_listed';
  const movable = listed && line.problem !== 'price_on_request';
  const art = <Photo id={p.photo?.id} alt="" glyph={CATEGORY_GLYPH[p.category]} />;
  return (
    <li className={cx('cl', line.problem && 'cl-problem')} aria-busy={busy || undefined}>
      {listed ? (
        <a className="cl-art" href={productHash(p.id)} tabIndex={-1} aria-hidden="true">
          {art}
        </a>
      ) : (
        <span className="cl-art" aria-hidden="true">
          {art}
        </span>
      )}
      <div className="cl-body">
        {listed ? (
          <a className="cl-name" href={productHash(p.id)} aria-label={`Open ${p.name}`}>
            {p.name}
          </a>
        ) : (
          <span className="cl-name">{p.name}</span>
        )}
        <p className="cl-sub">
          {p.brand}
          {modelText(p.model) ? ` · ${modelText(p.model)}` : ''}
        </p>
        {line.bundle && <p className="cl-with">Bundle {withText(line.bundle)}</p>}
        {line.unitPriceInclGst !== null && (
          <p className="cl-unit">
            {rupees(line.unitPriceInclGst)} each <span className="cl-gst">incl. GST</span>
          </p>
        )}
        <p className="cl-unit">
          {line.units} {line.units === 1 ? 'unit' : 'units'}
        </p>
        {line.problem && <p className="cl-prob">{SAVED_PROBLEM_TEXT[line.problem]}</p>}
        <div className="cl-acts">
          <button
            type="button"
            className="btn sv-move"
            disabled={busy || !movable}
            aria-label={`Move ${p.name} to cart`}
            onClick={() => void run(() => moveToCart(firmId, line.id))}
          >
            <span className="btn-label">Move to cart</span>
          </button>
          <button
            type="button"
            className="link cl-remove"
            disabled={busy}
            aria-label={`Delete ${p.name}`}
            onClick={() => void run(() => deleteSaved(firmId, line.id))}
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}

/** A saved line's note (never a stock word): it stays until moved or deleted. */
export const SAVED_PROBLEM_TEXT: Readonly<Record<CartLineProblem, string>> = {
  price_on_request: 'Price on request. Call your GroNext team for this one.',
  price_held: 'Prices are being updated. Try again in a little while.',
  not_listed: 'No longer offered by GroNext.',
};

/** Ruling 400: "Saved for later" under the cart (Amazon's place), only when it has lines. */
function SavedForLater({ saved }: { saved: readonly CartLine[] }) {
  const [error, setError] = useState<string | null>(null);
  if (saved.length === 0) return null;
  return (
    <section className="mod cart-lines cart-saved" aria-labelledby="t-saved">
      <h2 id="t-saved" className="sec-title">
        Saved for later ({saved.length} {saved.length === 1 ? 'product' : 'products'})
      </h2>
      <div aria-live="polite">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
      <ul className="cl-list" aria-label="Saved for later">
        {saved.map((l) => (
          <SavedLine key={l.id} line={l} onError={setError} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The cart's one total card (review P1 point 45): "Total (N units)" incl. GST, the taxable value
 * and GST as two rows when every priced line's rate is known (point 39), and Proceed to order.
 */
function CartTotal({
  units,
  total,
  lines,
  ready,
}: {
  units: number;
  total: string;
  lines: readonly CartLine[];
  ready: boolean;
}) {
  const split = useGstSplit(lines, total);
  return (
    <aside className="mod cart-top cart-sum" aria-label="Cart total">
      <p className="sum-line">
        Total ({units} {units === 1 ? 'unit' : 'units'}):{' '}
        <PriceFig amount={total} className="sum-fig" />{' '}
        {/* Ruling 424: "incl. GST" on the figure's line, as on every price */}
        <span className="cl-gst">incl. GST</span>
      </p>
      {split && <GstRows split={split} />}
      {!ready && (
        <p className="sum-warn">Some products cannot be sent as they are. See the notes.</p>
      )}
      {ready ? (
        <a className="btn primary sum-go" href="#checkout">
          <span className="btn-label">Proceed to order</span>
        </a>
      ) : (
        <button type="button" className="btn primary sum-go" disabled>
          <span className="btn-label">Proceed to order</span>
        </button>
      )}
    </aside>
  );
}

/** `#cart` (plan 13, Ruling 263): the server's cart, prices recomputed on every read. */
export function CartPage() {
  const firmId = useMe().firm.id;
  const { cart, status } = useCartState();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => loadCart(firmId), [firmId]);

  const lines = cart?.lines ?? [];
  // Ruling 429: the subtotal card sticks under the app's band on a phone
  const top = useBandHeight();
  return (
    <section
      className="page cart"
      aria-labelledby="t-cart"
      style={{ '--cart-top': `${top}px` } as CSSProperties}
    >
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
          <EmptyState kind="cart" />
        </div>
      ) : (
        <div className="cart-cols">
          {/* Ruling 424: on a phone the total and Proceed come first, Amazon style; review P1
              point 45: it is the only one (pinned under the band on a phone, beside the lines on
              a computer), named "Total (N units)" */}
          <CartTotal
            units={cart.units}
            total={cart.totalInclGst}
            lines={lines}
            ready={cart.ready}
          />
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
        </div>
      )}
      {cart && <SavedForLater saved={cart.saved} />}
      <HelpCard lead="Need a product that is not here?" text="Call your GroNext team" />
    </section>
  );
}
