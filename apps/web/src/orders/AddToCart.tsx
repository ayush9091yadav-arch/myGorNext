import { useState } from 'react';
import { LINE_MAX_UNITS, orderErrorText } from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { addToCart, removeLine, setLineUnits, useCartState, useOrdering } from './cart';
import { showAdded } from './added';
import './orders.css';

/** 1..50 (Ruling 243): a fixed cap on a line, never a stock figure. */
const clamp = (n: number) => Math.min(LINE_MAX_UNITS, Math.max(1, Math.round(n) || 1));

/**
 * The − n + control: buttons stop at 1 and 50; a typed number is held to the range. With
 * `min={0}` (a card's line already in the cart, review P1 point 9) the − at 1 and a typed 0 go to
 * 0, which the caller takes as "remove the line"; an empty box keeps the units.
 */
/** Amazon's quantity list: 1 to 9, then "10+" opens a box to type a bigger number. */
const QTY_LIST = 9;

export function UnitsStepper({
  value,
  onChange,
  label,
  disabled,
  min = 1,
  onDelete,
  deleteLabel = 'Delete',
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  disabled?: boolean;
  min?: 0 | 1;
  /** Owner 27-11 (Amazon cart): at 1 the − is a bin that deletes the line. */
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  const bin = onDelete !== undefined && value <= 1;
  const [typed, setTyped] = useState<string | null>(null);
  const commit = (raw: string) => {
    setTyped(null);
    const n =
      min === 0 && raw.trim() === ''
        ? value
        : min === 0 && Number(raw) === 0
          ? 0
          : clamp(Number(raw));
    if (n !== value) onChange(n);
  };
  return (
    <span className="units" role="group" aria-label={label}>
      {bin ? (
        <button
          type="button"
          className="units-btn units-bin"
          aria-label={deleteLabel}
          disabled={disabled}
          onClick={onDelete}
        >
          <Icon name="trash" size={18} />
        </button>
      ) : (
        <button
          type="button"
          className="units-btn"
          aria-label={min === 0 && value <= 1 ? 'Remove from cart' : 'One less'}
          disabled={disabled || value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Icon name="minus" size={18} />
        </button>
      )}
      <input
        className="units-in"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label="Units"
        maxLength={2}
        disabled={disabled}
        value={typed ?? String(value)}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
        }}
      />
      <button
        type="button"
        className="units-btn"
        aria-label="One more"
        disabled={disabled || value >= LINE_MAX_UNITS}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" size={18} />
      </button>
    </span>
  );
}

/**
 * Review P1 point 9: a card's control once its product is in the cart: the same stepper, set to
 * the line's units. Every change is the cart's own call (Ruling 243's 1 to 50, the server's
 * checks), and 0 removes the line as the cart's Remove does.
 */
function CardStepper({ lineId, units, name }: { lineId: string; units: number; name?: string }) {
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function change(n: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await (n <= 0 ? removeLine(firmId, lineId) : setLineUnits(firmId, lineId, n));
    } catch (err) {
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={cx('atc atc-compact atc-in', busy && 'busy')} aria-busy={busy || undefined}>
      <UnitsStepper
        min={0}
        value={units}
        label={name ? `Units of ${name} in your cart` : 'Units in your cart'}
        disabled={busy}
        onChange={(n) => void change(n)}
      />
      <div className="atc-msg" aria-live="polite">
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * "Add to cart" (plan 13, Ruling 263): only for a role that may order, only with a price
 * (never when the price is withheld, on request, or the role sees none). On the product page with
 * the units stepper; on a card, one unit, and once the product is in the cart the card shows the
 * − n + stepper of its line (review P1 point 9). The cart is the server's; this only asks it.
 */
export function AddToCart({
  productId,
  priced,
  compact,
  dense,
  name,
  select,
}: {
  productId: string;
  /** True only when a GST-inclusive figure is shown for this product. */
  priced: boolean;
  compact?: boolean;
  /**
   * Ruling 433 (review point 23): a List view row: a units box and "Add"; the line's stepper
   * once the product is in the cart (as a card).
   */
  dense?: boolean;
  /** The product's name, for the button's accessible name on a card. */
  name?: string;
  /** Owner 27-11 (Amazon's buy box): "Quantity: 1" as a drop-down instead of the − n + stepper. */
  select?: boolean;
}) {
  const firmId = useMe().firm.id;
  const { place } = useOrdering();
  const [units, setUnits] = useState(1);
  const [typed, setTyped] = useState<string | null>(null);
  const [many, setMany] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { cart } = useCartState();
  if (!place || !priced) return null;
  const inCart = compact || dense ? cart?.lines.find((l) => l.product.id === productId) : undefined;
  if (inCart) return <CardStepper lineId={inCart.id} units={inCart.units} name={name} />;

  async function add(n = units) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const cart = await addToCart(firmId, productId, compact ? 1 : n);
      setDone(cart.lines.find((l) => l.product.id === productId)?.units ?? n);
      // owner 27-11: Amazon's "Added to cart" sheet (or toast) for every Add to cart
      showAdded(productId);
    } catch (err) {
      setDone(null);
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  if (dense) {
    // a box being typed in holds its text; it settles to 1..50 when it is left or used
    const typedUnits = () => (typed === null ? units : clamp(Number(typed)));
    return (
      <div className={cx('atc atc-dense', busy && 'busy')}>
        <input
          className="atc-units"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={2}
          aria-label={name ? `Units of ${name}` : 'Units'}
          value={typed ?? String(units)}
          disabled={busy}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
          onBlur={() => {
            setUnits(typedUnits());
            setTyped(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add(typedUnits());
          }}
        />
        <button
          type="button"
          className={cx('btn atc-btn', busy && 'busy')}
          aria-label={name ? `Add ${name} to cart` : undefined}
          onClick={() => void add(typedUnits())}
        >
          <span className="btn-label">Add</span>
        </button>
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={cx('atc', compact && 'atc-compact')}>
      {!compact && select && (
        // Amazon's buy box: 1 to 9 in a short list, then "10+" turns it into a box to type in
        <label className="atc-qty">
          <span>Quantity:</span>
          {many ? (
            <input
              className="atc-qty-box"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={String(LINE_MAX_UNITS).length}
              autoFocus={typed !== null}
              aria-label="Quantity"
              value={typed ?? String(units)}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              onBlur={() => {
                if (typed !== null) setUnits(clamp(Number(typed)));
                setTyped(null);
                setDone(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = typed === null ? units : clamp(Number(typed));
                  setUnits(n);
                  setTyped(null);
                  void add(n);
                }
              }}
            />
          ) : (
            <select
              value={units}
              disabled={busy}
              onChange={(e) => {
                if (e.target.value === 'more') {
                  setMany(true);
                  setUnits(QTY_LIST + 1);
                  setTyped(String(QTY_LIST + 1));
                } else setUnits(clamp(Number(e.target.value)));
                setDone(null);
              }}
            >
              {Array.from({ length: QTY_LIST }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
              <option value="more">{QTY_LIST + 1}+</option>
            </select>
          )}
        </label>
      )}
      {!compact && !select && (
        <UnitsStepper
          value={units}
          onChange={(n) => {
            setUnits(clamp(n));
            setDone(null);
          }}
          label="Units to add"
          disabled={busy}
        />
      )}
      <button
        type="button"
        className={cx('btn atc-btn', busy && 'busy')}
        aria-label={compact && name ? `Add ${name} to cart` : undefined}
        onClick={() => void add()}
      >
        <span className="btn-label">Add to cart</span>
      </button>
      <div className="atc-msg" aria-live="polite">
        {done !== null && !compact && (
          <p className="atc-done" role="status">
            <Icon name="check" size={16} />
            {done} in your cart · <a href="#cart">Go to cart</a>
          </p>
        )}
        {error && (
          <p className="msg bad" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
