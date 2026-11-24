import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  FIRM_SEARCH_MIN,
  firmLineLabel,
  firmMatches,
  firmRows,
  switchConfirmText,
  SWITCH_TOAST_MS,
  type Me,
} from '@mygronext/shared';
import { orderingOf, useCartState } from '../orders/cart';
import { Icon } from './icons';
import { cx } from './ui';

/**
 * Ruling 433 (Switch firm, review point 81; amends Ruling 432(a) and (c)): the firm's name is the
 * control. A dealer with two or more firms taps "Ordering for: <firm> ▾" (or "Showing:" on the
 * orders, Outstanding and Documents) and picks from "Choose firm"; a one-firm dealer sees the
 * name only, nothing to tap. The sheet is a bottom sheet on a phone and a centred 360 px dialog
 * on a computer. With items in the cart it asks first (the cart stays saved for its firm).
 */

/** Opens "Choose firm" from anywhere under the frame (the strip, the band, You's row). */
export const FirmSwitchContext = createContext<{ open: () => void } | null>(null);
export const useFirmSwitch = () => useContext(FirmSwitchContext);

/** The firm line: a button for 2+ firms, plain text for one. */
export function FirmLine({
  me,
  page,
  onOpen,
  className,
}: {
  me: Me;
  page: string;
  onOpen: () => void;
  className?: string;
}) {
  const label = firmLineLabel(page, orderingOf(me).place);
  const body = (
    <>
      <Icon name="building" size={16} />
      <span className="fl-label">{label}</span>
      <span className="fl-name">{me.firm.name}</span>
    </>
  );
  if (me.firms.length < 2) return <p className={cx('firm-line is-one', className)}>{body}</p>;
  return (
    <button
      type="button"
      className={cx('firm-line', className)}
      aria-haspopup="dialog"
      aria-label={`${label} ${me.firm.name}. Choose firm`}
      onClick={onOpen}
    >
      {body}
      <Icon name="down" size={16} className="fl-down" />
    </button>
  );
}

/**
 * "Choose firm": the current firm first with ✓ and "Current", the others A to Z; each row the
 * name and, under it, the city and the code when /me sent them. A search box from six firms.
 * Closes by ✕, a tap outside or Escape.
 */
export function FirmSheet({
  me,
  busy,
  error,
  onPick,
  onClose,
}: {
  me: Me;
  busy: boolean;
  error: string;
  onPick: (firm: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  const [term, setTerm] = useState('');
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  const units = useCartState().cart?.units ?? 0;
  const rows = firmRows(me.firms, me.firm.id);
  const shown = rows.filter((r) => firmMatches(r, term));
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    box.current?.querySelector<HTMLElement>('input, .fs-row:not(:disabled), .fs-close')?.focus();
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const pick = (f: { id: string; name: string }) => {
    if (busy) return;
    if (units > 0) setAsking(f);
    else onPick(f);
  };

  return (
    <div className="fs-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className="fs-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fs-title"
      >
        <div className="fs-head">
          <h2 id="fs-title" className="fs-title">
            Choose firm
          </h2>
          <button type="button" className="fs-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
        {asking ? (
          <div className="fs-ask">
            <p className="fs-ask-text">{switchConfirmText(units, me.firm.name, asking.name)}</p>
            <div className="fs-ask-btns">
              <button
                type="button"
                className="btn primary fs-switch"
                aria-busy={busy ? 'true' : undefined}
                disabled={busy}
                onClick={() => onPick(asking)}
              >
                Switch
              </button>
              <button type="button" className="fs-stay" onClick={() => setAsking(null)}>
                Stay
              </button>
            </div>
          </div>
        ) : (
          <>
            {rows.length >= FIRM_SEARCH_MIN && (
              <label className="fs-search">
                <Icon name="search" size={18} />
                <input
                  type="search"
                  value={term}
                  placeholder="Search your firms"
                  aria-label="Search your firms"
                  onChange={(e) => setTerm(e.target.value)}
                />
              </label>
            )}
            <ul className="fs-list" aria-labelledby="fs-title">
              {shown.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className={cx('fs-row', r.current && 'is-current')}
                    aria-current={r.current ? 'true' : undefined}
                    disabled={r.current || busy}
                    onClick={() => pick({ id: r.id, name: r.name })}
                  >
                    <span className="fs-row-text">
                      <span className="fs-row-name">{r.name}</span>
                      {r.sub && <span className="fs-row-sub">{r.sub}</span>}
                    </span>
                    {r.current && (
                      <span className="fs-current">
                        <Icon name="check" size={18} />
                        Current
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="fs-none">No firm matches.</li>}
            </ul>
          </>
        )}
        {error && (
          <p className="msg bad fs-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The toast's text lives outside the frame: the frame is drawn anew for the new firm (App keys
 * it by firm), and the toast must outlive that.
 */
let toast: { text: string; firmId: string } | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
const toastSubs = new Set<() => void>();
const tell = () => toastSubs.forEach((f) => f());
/** Shows the toast for the firm just opened (only that firm's frame shows it). */
export function showFirmToast(text: string, firmId: string): void {
  toast = { text, firmId };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(clearFirmToast, SWITCH_TOAST_MS);
  tell();
}
export function clearFirmToast(): void {
  clearTimeout(toastTimer);
  toast = null;
  tell();
}
const toastSubscribe = (fn: () => void) => {
  toastSubs.add(fn);
  return () => toastSubs.delete(fn);
};

/** "Now ordering for <firm>", 4 seconds, above the tab bar; read out by screen readers. */
export function FirmToast({ firmId }: { firmId: string }) {
  const t = useSyncExternalStore(toastSubscribe, () => toast);
  if (t === null || t.firmId !== firmId) return null;
  const text = t.text;
  return (
    <div className="fs-toast" role="status" aria-live="polite">
      <Icon name="check" size={18} />
      {text}
    </div>
  );
}
