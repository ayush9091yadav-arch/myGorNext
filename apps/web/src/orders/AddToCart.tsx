import { useState } from 'react';
import { LINE_MAX_UNITS, orderErrorText } from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { addToCart, useOrdering } from './cart';
import './orders.css';

/** 1..50 (Ruling 243): a fixed cap on a line, never a stock figure. */
const clamp = (n: number) => Math.min(LINE_MAX_UNITS, Math.max(1, Math.round(n) || 1));

/** The − n + control: buttons stop at 1 and 50; a typed number is held to the range. */
export function UnitsStepper({
  value,
  onChange,
  label,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = (raw: string) => {
    setTyped(null);
    const n = clamp(Number(raw));
    if (n !== value) onChange(n);
  };
  return (
    <span className="units" role="group" aria-label={label}>
      <button
        type="button"
        className="units-btn"
        aria-label="One less"
        disabled={disabled || value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Icon name="minus" size={18} />
      </button>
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
 * "Add to cart" (plan 13, Ruling 263): only for a role that may order, only with a price
 * (never when the price is withheld, on request, or the role sees none). On the product page with
 * the units stepper; on a card, one unit. The cart is the server's; this only asks it.
 */
export function AddToCart({
  productId,
  priced,
  compact,
  name,
}: {
  productId: string;
  /** True only when a GST-inclusive figure is shown for this product. */
  priced: boolean;
  compact?: boolean;
  /** The product's name, for the button's accessible name on a card. */
  name?: string;
}) {
  const firmId = useMe().firm.id;
  const { place } = useOrdering();
  const [units, setUnits] = useState(1);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!place || !priced) return null;

  async function add() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const cart = await addToCart(firmId, productId, compact ? 1 : units);
      setDone(cart.lines.find((l) => l.product.id === productId)?.units ?? units);
    } catch (err) {
      setDone(null);
      setError(orderErrorText(err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cx('atc', compact && 'atc-compact')}>
      {!compact && (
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
        {done !== null && (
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
