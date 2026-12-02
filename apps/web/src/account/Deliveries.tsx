import { Fragment, useState } from 'react';
import {
  DATA_START,
  DeliveriesResponse,
  istToday,
  monthKey,
  monthLabel,
  type Badge,
  type DeliveryRow,
  type DeliveryState,
} from '@mygronext/shared';
import { AccountNotice, AsOf } from './AsOf';
import { thisFinancialYear } from './DateRange';
import { formatDmy } from './format';
import { HelpCard, StatusBadge, TypeChip } from './ui';
import { useAccountQuery } from './useAccountQuery';

/** What each state says: only what has already happened (Ruling 92). */
const STATE: Readonly<Record<DeliveryState, Badge>> = {
  invoiced: { tone: 'neutral', text: 'Invoiced' },
  dispatched: { tone: 'neutral', text: 'Dispatched' },
  out_for_delivery: { tone: 'part', text: 'Out for delivery' },
  delivered: { tone: 'paid', text: 'Delivered' },
};

type Period = '30' | '90' | 'fy';
const PERIODS: readonly { value: Period; label: string }[] = [
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'fy', label: 'This financial year' },
];

/** The period as dates: never before DATA_START (the API refuses that). */
export function periodRange(p: Period, now: Date = new Date()): { from: string; to: string } {
  const to = istToday(now);
  if (p === 'fy') return thisFinancialYear(now);
  const back = new Date(Date.parse(`${to}T00:00:00Z`) - (Number(p) - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return { from: back < DATA_START ? DATA_START : back, to };
}

/** The facts line under an invoice: the LR and the delivery date, when there are any. */
function facts(d: DeliveryRow): string {
  const parts: string[] = [];
  if (d.lrNumber) parts.push(`LR ${d.lrNumber}`);
  if (d.lrDate) parts.push(`LR date ${formatDmy(d.lrDate)}`);
  if (d.deliveredOn) parts.push(`Delivered on ${formatDmy(d.deliveredOn)}`);
  return parts.join(' · ');
}

/**
 * Deliveries (Rulings 92-94, plan 4): each invoice of the period, newest first and grouped by
 * month, with what has already happened to it. Only shown when the API reports the feature on.
 * Never an expected date, a tracker of future steps, a transporter or stock.
 */
export function Deliveries() {
  const [period, setPeriod] = useState<Period>('30');
  const range = periodRange(period);
  const q = useAccountQuery(`/deliveries?from=${range.from}&to=${range.to}`, DeliveriesResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];

  return (
    <section className="page deliveries" aria-labelledby="t-deliveries">
      <div className="page-head">
        <h1 id="t-deliveries" className="page-title" tabIndex={-1}>
          Deliveries
        </h1>
      </div>
      <div className="chips" role="group" aria-label="Period">
        {PERIODS.map((p) => (
          <button
            key={p.value}
            type="button"
            className="chip"
            aria-pressed={period === p.value}
            onClick={() => setPeriod(p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <AccountNotice q={q} />
      {q.state === 'ok' && q.asOf && (
        <>
          {items.length === 0 ? (
            <p className="empty">No invoices in this period</p>
          ) : (
            <ul className="dlv-list" aria-label="Invoices">
              {items.map((d, i) => {
                const k = monthKey(d.date);
                const prev = items[i - 1];
                const line = facts(d);
                return (
                  <Fragment key={d.id}>
                    {(!prev || monthKey(prev.date) !== k) && (
                      <li className="dlv-month" aria-hidden="true">
                        {monthLabel(k)}
                      </li>
                    )}
                    {/* Ruling 433 (review point 50): the one invoice row (as Outstanding and
                        Documents); its own line is the delivery step. No amount: the delivery
                        read carries none, and none is made up. */}
                    <li className="dlv-card inv-row">
                      <span className="inv-doc">
                        <TypeChip code="IN" />
                        <span className="c-no">{d.number}</span>
                      </span>
                      <span className="inv-date">{formatDmy(d.date)}</span>
                      <span className="inv-status">
                        <StatusBadge badge={STATE[d.state]} />
                      </span>
                      {line && <span className="inv-line dlv-facts">{line}</span>}
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          )}
          <p className="mod-note">Shows what has already happened to each invoice.</p>
          <AsOf asOf={q.asOf} />
        </>
      )}
      <HelpCard />
    </section>
  );
}
