import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  financialYearStart,
  formatDmy,
  istToday,
  ledgerLastDay,
  windowStart,
} from '@mygronext/shared';

export interface Range {
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** Last day of a month (m is 1-12). */
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const parts = (d: string) => d.split('-').map(Number) as [number, number, number];
const clamp = (d: string, lo: string, hi: string) => (d < lo ? lo : d > hi ? hi : d);

/**
 * How far a period may run: documents up to today; the ledger up to yesterday only
 * (owner decision 21-11-2026).
 */
export type Until = 'today' | 'yesterday';

const lastDay_ = (now: Date, until: Until) =>
  until === 'yesterday' ? ledgerLastDay(istToday(now)) : istToday(now);

/** The sync window: from windowStart (never before DATA_START) to today or yesterday (India time). */
export function rangeBounds(
  now: Date = new Date(),
  until: Until = 'today',
): { min: string; max: string } {
  return { min: windowStart(), max: lastDay_(now, until) };
}

/** Default period: this financial year so far. */
export function thisFinancialYear(now: Date = new Date(), until: Until = 'today'): Range {
  const to = lastDay_(now, until);
  const from = financialYearStart(to);
  return { from: from < windowStart() ? windowStart() : from, to };
}

function presets(today: string): { label: string; range: Range }[] {
  const [y, m] = parts(today);
  const fy = financialYearStart(today);
  const [fyY] = parts(fy);
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  const qm = m - ((m - 1) % 3); // calendar quarters line up with the financial year's
  return [
    { label: 'This month', range: { from: iso(y, m, 1), to: today } },
    { label: 'Last month', range: { from: iso(py, pm, 1), to: iso(py, pm, lastDay(py, pm)) } },
    { label: 'This quarter', range: { from: iso(y, qm, 1), to: today } },
    { label: 'This financial year', range: { from: fy, to: today } },
    { label: 'Last financial year', range: { from: iso(fyY - 1, 4, 1), to: iso(fyY, 3, 31) } },
  ];
}

/** Why a typed period cannot be applied, or '' when it can (an empty field is checked on Apply). */
export function rangeProblem(
  from: string,
  to: string,
  min: string,
  max: string,
  until: Until = 'today',
): string {
  if ((from && from < min) || (to && to < min)) return `Statement starts ${formatDmy(min)}.`;
  if ((from && from > max) || (to && to > max))
    return `Choose a date up to ${until}, ${formatDmy(max)}.`;
  if (from && to && from > to) return 'Choose a start date on or before the end date.';
  return '';
}

export const rangeLabel = (r: Range) => `${formatDmy(r.from)} – ${formatDmy(r.to)}`;

/**
 * One control: a button with the period, opening a small panel with presets and two native
 * date inputs clamped to the sync window and today. Escape or Cancel closes it and puts focus
 * back on the button; Tab stays inside while it is open.
 */
export function DateRange({
  value,
  onChange,
  until = 'today',
}: {
  value: Range;
  onChange: (r: Range) => void;
  until?: Until;
}) {
  const { min, max } = rangeBounds(new Date(), until);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const show = () => {
    setFrom(value.from);
    setTo(value.to);
    setError('');
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('button')?.focus();
  }, [open]);

  // A click outside closes it (without moving focus there).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>('button, input')];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  // A typed day outside the window (or a start after the end) is said at once; Apply waits.
  const invalid = rangeProblem(from, to, min, max, until);

  const apply = () => {
    if (!from || !to) {
      setError('Enter both dates.');
      return;
    }
    if (invalid) return;
    onChange({ from, to });
    close();
  };

  const pick = (r: Range) => {
    setFrom(clamp(r.from, min, max));
    setTo(clamp(r.to, min, max));
    setError('');
  };

  return (
    <div className="range">
      <button
        ref={trigger}
        type="button"
        className="range-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show())}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
          <rect x="3" y="4.5" width="14" height="12.5" rx="1.5" />
          <path d="M3 8.5h14M7 2.5v4M13 2.5v4" />
        </svg>
        <span className="range-val">{rangeLabel(value)}</span>
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          className="range-pop"
          role="dialog"
          aria-label="Choose dates"
          onKeyDown={onKey}
        >
          <div className="range-presets">
            {/* a preset wholly before the data start is not offered; others start at it */}
            {presets(max)
              .filter((p) => p.range.to >= min)
              .map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="range-preset"
                  aria-pressed={
                    from === clamp(p.range.from, min, max) && to === clamp(p.range.to, min, max)
                  }
                  onClick={() => pick(p.range)}
                >
                  {p.label}
                </button>
              ))}
          </div>
          <div className="range-dates">
            <div className="range-field">
              <label>
                <span>From</span>
                <input
                  type="date"
                  value={from}
                  min={min}
                  max={max}
                  aria-invalid={invalid ? true : undefined}
                  aria-describedby={invalid ? `${id}-err` : undefined}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setError('');
                  }}
                />
              </label>
              {/* the chosen day as dd-MM-yyyy: a phone's date field may show another order */}
              <span className="range-dmy">{from ? formatDmy(from) : ''}</span>
            </div>
            <div className="range-field">
              <label>
                <span>To</span>
                <input
                  type="date"
                  value={to}
                  min={min}
                  max={max}
                  aria-invalid={invalid ? true : undefined}
                  aria-describedby={invalid ? `${id}-err` : undefined}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setError('');
                  }}
                />
              </label>
              {/* the chosen day as dd-MM-yyyy: a phone's date field may show another order */}
              <span className="range-dmy">{to ? formatDmy(to) : ''}</span>
            </div>
          </div>
          <p className="range-hint">Dates go back to {formatDmy(min)}.</p>
          {(invalid || error) && (
            <p className="range-err" id={`${id}-err`} role="alert">
              {invalid || error}
            </p>
          )}
          <div className="range-acts">
            <button type="button" className="link" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="range-apply"
              disabled={Boolean(invalid)}
              onClick={apply}
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
