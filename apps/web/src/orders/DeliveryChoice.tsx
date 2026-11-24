import { useId } from 'react';
import {
  PickupOptionsResponse,
  branchText,
  collectorText,
  pickupDayChip,
  pickupLine,
  type DeliveryDraft,
  type OrderDetail,
  type PickupView,
} from '@mygronext/shared';
import { Icon } from '../account/icons';
import { SectionHeader, Skeleton, cx } from '../account/ui';
import { useAccountQuery } from '../account/useAccountQuery';

/**
 * Ruling 402: "How do you want it?" Delivery to my shop (the default, the firm's SAP addresses
 * below as before) or I'll collect: a branch, a day (chips, today first while it can still be
 * booked) and a time, and optionally who collects. The choice is the order draft (memory only).
 */
export function DeliveryChoice({
  draft,
  onDraft,
  disabled,
  now,
  children,
}: {
  draft: DeliveryDraft;
  onDraft: (d: DeliveryDraft) => void;
  disabled: boolean;
  now: number;
  /** The delivery addresses, shown under "Delivery to my shop". */
  children: React.ReactNode;
}) {
  const ids = useId();
  const pickup = draft.fulfilment === 'pickup';
  const q = useAccountQuery(pickup ? '/orders/pickup-options' : null, PickupOptionsResponse);
  const opts = q.state === 'ok' ? q.data : undefined;
  const day = opts?.days.find((d) => d.date === draft.date);
  const set = (patch: Partial<DeliveryDraft>) => onDraft({ ...draft, ...patch });

  return (
    <fieldset className="co-how" disabled={disabled} aria-labelledby={`${ids}-h`}>
      {/* The same heading as the review's other blocks ("In your cart", "Your order request"). */}
      <SectionHeader id={`${ids}-h`} title="How do you want it?" />
      <div className="how-pick" role="radiogroup" aria-labelledby={`${ids}-h`}>
        {(
          [
            ['delivery', 'truck', 'Delivery to my shop', 'GroNext delivers to your address'],
            ['pickup', 'building', "I'll collect", 'Pick it up at a GroNext branch'],
          ] as const
        ).map(([v, icon, title, sub]) => (
          <label key={v} className={cx('how', draft.fulfilment === v && 'how-on')}>
            <input
              type="radio"
              className="how-radio"
              name={`${ids}-how`}
              value={v}
              checked={draft.fulfilment === v}
              onChange={() => set({ fulfilment: v })}
            />
            <Icon name={icon} size={28} className="how-ic" />
            <span className="how-body">
              <b className="how-title">{title}</b>
              <span className="how-sub">{sub}</span>
            </span>
          </label>
        ))}
      </div>

      {!pickup && <div className="how-more">{children}</div>}

      {pickup && (
        <div className="how-more pk">
          {q.state === 'loading' || opts === undefined ? (
            q.state === 'error' ? (
              <p className="co-text">Pickup times could not be read. Check your connection.</p>
            ) : (
              <Skeleton rows={3} />
            )
          ) : (
            <>
              <p className="pk-label" id={`${ids}-br`}>
                Branch
              </p>
              <ul className="ship-list" role="radiogroup" aria-labelledby={`${ids}-br`}>
                {opts.branches.map((b) => (
                  <li key={b.code}>
                    <label className={cx('ship', draft.branch === b.code && 'ship-on')}>
                      <input
                        type="radio"
                        className="how-radio"
                        name={`${ids}-br`}
                        value={b.code}
                        checked={draft.branch === b.code}
                        onChange={() => set({ branch: b.code })}
                      />
                      <span className="ship-body">
                        <b>{branchText(b.name)}</b>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>

              <p className="pk-label" id={`${ids}-day`}>
                Day
              </p>
              {opts.days.length === 0 ? (
                <p className="co-text">No pickup days are open this week. Choose delivery.</p>
              ) : (
                <div className="pk-days" role="radiogroup" aria-labelledby={`${ids}-day`}>
                  {opts.days.map((d) => {
                    const c = pickupDayChip(d.date, now);
                    const on = draft.date === d.date;
                    return (
                      <button
                        key={d.date}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={cx('pk-day', on && 'pk-on')}
                        onClick={() =>
                          set({
                            date: d.date,
                            slot: d.slots.some((s) => s.code === draft.slot) ? draft.slot : null,
                          })
                        }
                      >
                        <span className="pk-day-top">{c.top}</span>
                        <span className="pk-day-bottom">{c.bottom}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {day && (
                <>
                  <p className="pk-label" id={`${ids}-slot`}>
                    Time
                  </p>
                  <div className="pk-slots" role="radiogroup" aria-labelledby={`${ids}-slot`}>
                    {day.slots.map((s) => {
                      const on = draft.slot === s.code;
                      return (
                        <button
                          key={s.code}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={cx('pk-slot', on && 'pk-on')}
                          onClick={() => set({ slot: s.code })}
                        >
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <details className="pk-who" open={collectorFilled(draft)}>
                <summary>Who will collect? (optional)</summary>
                <div className="pk-who-fields">
                  <label className="report-label" htmlFor={`${ids}-cn`}>
                    Name
                  </label>
                  <input
                    id={`${ids}-cn`}
                    className="report-input"
                    maxLength={60}
                    autoComplete="off"
                    value={draft.collector.name}
                    onChange={(e) =>
                      set({ collector: { ...draft.collector, name: e.target.value } })
                    }
                  />
                  <label className="report-label" htmlFor={`${ids}-cp`}>
                    Mobile number
                  </label>
                  <input
                    id={`${ids}-cp`}
                    className="report-input"
                    inputMode="tel"
                    maxLength={16}
                    autoComplete="off"
                    value={draft.collector.phone}
                    onChange={(e) =>
                      set({ collector: { ...draft.collector, phone: e.target.value } })
                    }
                  />
                  <label className="report-label" htmlFor={`${ids}-cv`}>
                    Vehicle number
                  </label>
                  <input
                    id={`${ids}-cv`}
                    className="report-input"
                    maxLength={15}
                    autoComplete="off"
                    value={draft.collector.vehicle}
                    onChange={(e) =>
                      set({ collector: { ...draft.collector, vehicle: e.target.value } })
                    }
                  />
                  <p className="report-hint">
                    <span>So the branch knows who to hand it to.</span>
                  </p>
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}

const collectorFilled = (d: DeliveryDraft) =>
  d.collector.name !== '' || d.collector.phone !== '' || d.collector.vehicle !== '';

/** The review's and the order's "how": the pickup line and who collects. */
export function PickupFacts({ p }: { p: PickupView | NonNullable<OrderDetail['pickup']> }) {
  const who = collectorText(p.collector);
  return (
    <>
      <div>
        <dt>Collect from</dt>
        <dd>{pickupLine(p)}</dd>
      </div>
      {who !== '' && (
        <div>
          <dt>Who collects</dt>
          <dd>{who}</dd>
        </div>
      )}
    </>
  );
}
