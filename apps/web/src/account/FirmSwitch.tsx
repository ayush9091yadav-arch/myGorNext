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
  partnerCountText,
  ROLE_LABEL,
  switchConfirmText,
  SWITCH_NONE,
  SWITCH_SEARCH,
  SWITCH_TITLE,
  SWITCH_TOAST_MS,
  SWITCHING,
  type FirmRowView,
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

/** Opens "Switch Business Partner" from anywhere under the frame (the strip, the band, You's row). */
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
      aria-label={`${label} ${me.firm.name}. ${SWITCH_TITLE}`}
      onClick={onOpen}
    >
      {body}
      <Icon name="down" size={16} className="fl-down" />
    </button>
  );
}

/** The words a row is read out as: the name, the city and code, the role, and "current". */
const rowLabel = (r: FirmRowView) =>
  [r.name, r.sub, r.role, r.current ? 'current' : ''].filter(Boolean).join(', ');

/**
 * Ruling 446 (owner 26-11-2026, "Switch firm in You is not looking proper"; redoes the sheet of
 * Ruling 433): "Switch Business Partner", in the manner of Amazon's "Switch accounts". One line
 * under the title says how many there are. Each row: a building tile, the name (two lines at
 * most, the full name in its title), the city and code, the role badge; the current one first,
 * tinted, with ✓ "Current"; the others A to Z with a chevron. A tap switches at once, or asks
 * first while the cart has items (the cart stays saved for its Business Partner). While the
 * switch runs the tapped row says "Switching…" and every row waits; a failure says so in the
 * sheet and the rows can be tapped again. A search box from six. Closes by ✕, a tap outside or
 * Escape. A phone gets a grab handle and room for the home bar.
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
  const [target, setTarget] = useState<string | null>(null);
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

  const go = (f: { id: string; name: string }) => {
    setTarget(f.id);
    onPick(f);
  };
  const pick = (f: { id: string; name: string }) => {
    if (busy) return;
    if (units > 0) setAsking(f);
    else go(f);
  };
  const switching = busy ? target : null;

  return (
    <div className="fs-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className="fs-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fs-title"
      >
        <span className="fs-grab" aria-hidden="true" />
        <div className="fs-head">
          <div className="fs-head-text">
            <h2 id="fs-title" className="fs-title">
              {SWITCH_TITLE}
            </h2>
            <p className="fs-lede">{partnerCountText(rows.length)}</p>
          </div>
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
                onClick={() => go(asking)}
              >
                {busy ? SWITCHING : 'Switch'}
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
                  placeholder={SWITCH_SEARCH}
                  aria-label={SWITCH_SEARCH}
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
                    aria-label={rowLabel(r)}
                    aria-current={r.current ? 'true' : undefined}
                    aria-busy={switching === r.id ? 'true' : undefined}
                    disabled={r.current || busy}
                    onClick={() => pick({ id: r.id, name: r.name })}
                  >
                    <span className="fs-tile" aria-hidden="true">
                      <Icon name="building" size={20} />
                    </span>
                    <span className="fs-row-text">
                      <span className="fs-row-name" title={r.name}>
                        {r.name}
                      </span>
                      {(r.sub || r.role) && (
                        <span className="fs-row-meta">
                          {r.sub && <span className="fs-row-code">{r.sub}</span>}
                          {r.role && <span className="fs-role">{r.role}</span>}
                        </span>
                      )}
                    </span>
                    {r.current ? (
                      <span className="fs-current">
                        <Icon name="check" size={18} />
                        Current
                      </span>
                    ) : switching === r.id ? (
                      <span className="fs-busy">
                        <span className="fs-spin" aria-hidden="true" />
                        {SWITCHING}
                      </span>
                    ) : (
                      <Icon name="chevron" size={18} className="fs-go" />
                    )}
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="fs-none">{SWITCH_NONE}</li>}
            </ul>
          </>
        )}
        {error && (
          <p className="fs-error" role="alert">
            <Icon name="alert" size={18} />
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Ruling 446: You's Business Partner card, right under the hello (2+ Business Partners only;
 * one sees the name in the hello and nothing to tap, Ruling 433). The name (two lines at most),
 * the code and the role badge, and "Switch ›"; it opens the same sheet.
 */
export function PartnerCard({ me, onOpen }: { me: Me; onOpen: () => void }) {
  const role = ROLE_LABEL[me.role];
  return (
    <button
      type="button"
      className="you-partner"
      aria-haspopup="dialog"
      aria-label={`Business Partner: ${me.firm.name}, ${me.firm.code}, ${role}. ${SWITCH_TITLE}`}
      onClick={onOpen}
    >
      <span className="fs-tile" aria-hidden="true">
        <Icon name="building" size={20} />
      </span>
      <span className="yp-text">
        <span className="yp-label">Business Partner</span>
        <span className="yp-name" title={me.firm.name}>
          {me.firm.name}
        </span>
        <span className="yp-meta">
          <span>{me.firm.code}</span>
          <span className="fs-role">{role}</span>
        </span>
      </span>
      <span className="yp-go">
        Switch
        <Icon name="chevron" size={16} />
      </span>
    </button>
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
