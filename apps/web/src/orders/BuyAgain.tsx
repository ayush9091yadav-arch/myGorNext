import { useState, type ReactNode } from 'react';
import { buyAgainSummary, orderErrorText, type BuyAgain } from '@mygronext/shared';
import { ApiError } from '../api/client';
import { Icon } from '../account/icons';
import { cx } from '../account/ui';
import { useMe } from '../session';
import { buyAgain, useOrdering } from './cart';
import './orders.css';

/**
 * Ruling 258 / 406: "Buy again" puts an earlier order (or one line of it, or an invoice's lines)
 * back into the cart with one server call, then says what came of it ("4 items added · 1 no
 * longer listed") with "Go to cart". Only for a role that may order; nothing for the others.
 */
export function BuyAgainButton({
  body,
  label = 'Buy again',
  name,
  look = 'btn',
  className,
}: {
  body: BuyAgain;
  label?: ReactNode;
  /** The accessible name when the visible label alone would be ambiguous. */
  name?: string;
  /**
   * `btn`: the order page's white "Buy all again" (review P1 point 49); `small`: a quiet one on a
   * row; `dd`: the invoice's.
   */
  look?: 'btn' | 'small' | 'dd';
  className?: string;
}) {
  const { place } = useOrdering();
  const firmId = useMe().firm.id;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!place) return null;

  async function go() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await buyAgain(firmId, body);
      setMsg({ ok: r.added > 0, text: buyAgainSummary(r.added, r.skipped) });
    } catch (err) {
      setMsg({ ok: false, text: orderErrorText(err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  const btnClass =
    look === 'btn'
      ? cx('btn act', busy && 'busy')
      : look === 'dd'
        ? 'dd-btn gold'
        : cx('again-pill', busy && 'busy');
  return (
    <div className={cx('again', `again-${look}`, className)}>
      <button
        type="button"
        className={btnClass}
        aria-label={name}
        aria-busy={busy ? 'true' : undefined}
        disabled={busy}
        onClick={() => void go()}
      >
        {look !== 'btn' && <Icon name="cart" size={look === 'dd' ? 18 : 16} />}
        {look === 'btn' ? <span className="btn-label">{label}</span> : label}
      </button>
      <span className="again-msg-wrap" aria-live="polite">
        {msg && (
          <span className={cx('again-msg', !msg.ok && 'bad')} role={msg.ok ? 'status' : 'alert'}>
            <span>{msg.text}</span>
            {msg.ok && (
              <>
                {' · '}
                <a href="#cart">Go to cart</a>
              </>
            )}
          </span>
        )}
      </span>
    </div>
  );
}
