import { AccountSummaryResponse, can } from '@mygronext/shared';
import { useMe } from '../session';
import { AccountNotice, AsOf } from './AsOf';
import { formatAmount, formatDrCr } from './format';
import { useAccountQuery } from './useAccountQuery';

/**
 * Home: the partner's account at a glance. Outstanding, Overdue and Due in 7 days only; never a
 * credit limit. A credit balance reads "₹x Cr" with Overdue ₹0.00 (Ruling 83).
 */
export function Home() {
  const me = useMe();
  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const s = q.state === 'ok' ? q.data : undefined;

  return (
    <section className="page-sec acct" aria-labelledby="t-home">
      <h1 id="t-home" className="acct-title" tabIndex={-1}>
        {me.firm.name}
      </h1>
      <AccountNotice q={q} />
      {s && q.asOf && (
        <>
          <section aria-label="Account summary">
            <dl className="figs">
              <div className="fig fig-lead">
                <dt className="fig-label">Outstanding</dt>
                <dd className="fig-value">{formatDrCr(s.outstanding)}</dd>
              </div>
              <div className="fig">
                <dt className="fig-label">Overdue</dt>
                <dd className="fig-value">{formatAmount(s.overdue)}</dd>
              </div>
              <div className="fig">
                <dt className="fig-label">Due in 7 days</dt>
                <dd className="fig-value">{formatAmount(s.dueIn7)}</dd>
              </div>
            </dl>
          </section>
          <AsOf asOf={q.asOf} />
        </>
      )}
      <ul className="acct-links">
        <li>
          <a href="#outstanding">View outstanding</a>
        </li>
        {can(me.role, 'ledger.view') && (
          <li>
            <a href="#ledger">View ledger</a>
          </li>
        )}
        <li>
          <a href="#documents">View documents</a>
        </li>
      </ul>
    </section>
  );
}
