import { AccountSummaryResponse, can } from '@mygronext/shared';
import { useMe } from '../session';
import { Amount } from './Amount';
import { AccountNotice, AsOf } from './AsOf';
import { TotalOutstandingLabel } from './Outstanding';
import { useAccountQuery } from './useAccountQuery';

/**
 * Home: the partner's account at a glance. Outstanding (the email's total, cheques in hand
 * included, Ruling R15), Overdue and Due in 7 days only; never a credit limit. A credit balance
 * reads "₹x Cr" with Overdue ₹0.00 (Ruling 83). The firm's name is in the bar (Ruling R17).
 */
/** A row's chevron (phone rows only; hidden on wider screens). */
function Chevron() {
  return (
    <svg className="chev" aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
      <path d="M8 5l5 5-5 5" />
    </svg>
  );
}

export function Home() {
  const me = useMe();
  const q = useAccountQuery('/account/summary', AccountSummaryResponse);
  const s = q.state === 'ok' ? q.data : undefined;

  return (
    <section className="page-sec acct" aria-labelledby="t-home">
      <h1 id="t-home" className="acct-title" tabIndex={-1}>
        Account summary
      </h1>
      <AccountNotice q={q} />
      {s && q.asOf && (
        <>
          <section aria-label="Account figures">
            <dl className="figs">
              <div className="fig fig-lead">
                <dt className="fig-label">
                  <TotalOutstandingLabel />
                </dt>
                <dd className="fig-value">
                  <Amount value={s.outstanding} drcr />
                </dd>
              </div>
              <div className="fig">
                <dt className="fig-label">Overdue</dt>
                <dd className="fig-value">
                  <Amount value={s.overdue} />
                </dd>
              </div>
              <div className="fig">
                <dt className="fig-label">Due in 7 days</dt>
                <dd className="fig-value">
                  <Amount value={s.dueIn7} />
                </dd>
              </div>
            </dl>
          </section>
          <AsOf asOf={q.asOf} />
        </>
      )}
      <ul className="acct-links">
        <li>
          <a href="#outstanding">
            View outstanding
            <Chevron />
          </a>
        </li>
        {can(me.role, 'ledger.view') && (
          <li>
            <a href="#ledger">
              View ledger
              <Chevron />
            </a>
          </li>
        )}
        <li>
          <a href="#documents">
            View documents
            <Chevron />
          </a>
        </li>
      </ul>
    </section>
  );
}
