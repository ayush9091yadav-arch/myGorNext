import {
  LedgerResponse,
  OutstandingResponse,
  callUrl,
  can,
  formatDmy,
  ledgerTally,
  receiptsOf,
} from '@mygronext/shared';
import { useMe } from '../session';
import { thisFinancialYear } from './DateRange';
import { Devices } from './Devices';
import { formatAmount, formatInr } from './format';
import { Icon, type IconName } from './icons';
import { HelpCard, ROLE_NAME, SectionHeader, Short, Skeleton, TypeChip } from './ui';
import { useAccountQuery } from './useAccountQuery';

function Shortcut({ href, icon, label }: { href: string; icon: IconName; label: string }) {
  return (
    <li>
      <a className="pill-link" href={href}>
        <Icon name={icon} size={18} />
        {label}
      </a>
    </li>
  );
}

/**
 * Account, in the manner of a shopping app's "You" page (design 22-11-2026): who is signed in and
 * for which firm, shortcuts, this financial year's purchases, credits and payments (ledger roles,
 * up to yesterday), recent receipts and cheques in hand, the device list, and help. Never a
 * credit limit; no "Pay now".
 */
export function Account({ onSwitchFirm }: { onSwitchFirm?: () => void }) {
  const me = useMe();
  const mayLedger = can(me.role, 'ledger.view');
  const fy = thisFinancialYear(new Date(), 'yesterday');
  const ql = useAccountQuery(
    mayLedger ? `/ledger?from=${fy.from}&to=${fy.to}` : null,
    LedgerResponse,
  );
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const lines = ql.state === 'ok' ? ql.data?.lines : undefined;
  const tally = lines ? ledgerTally(lines) : null;
  const receipts = lines ? receiptsOf(lines, 3) : [];
  const cheques =
    qo.state === 'ok' ? (qo.data?.items.filter((i) => i.kind === 'cheque') ?? []) : [];

  return (
    <section className="page you" aria-labelledby="t-account">
      <div className="you-head">
        <span className="avatar avatar-lg" aria-hidden="true">
          {me.displayName
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase() ?? '')
            .join('')}
        </span>
        <div>
          <h1 id="t-account" className="page-title" tabIndex={-1}>
            Hello, {me.displayName}
          </h1>
          <p className="you-sub">
            {me.firm.name}, {ROLE_NAME[me.role]}. Signed in with mobile ending {me.mobileLast4}.
          </p>
        </div>
      </div>

      <ul className="pill-row" aria-label="Shortcuts">
        {mayLedger && <Shortcut href="#ledger" icon="statement" label="Statements" />}
        <Shortcut href="#documents" icon="documents" label="Documents" />
        <Shortcut href="#devices" icon="devices" label="Devices" />
        <Shortcut href={callUrl()} icon="phone" label="Help" />
      </ul>

      <div className="you-grid">
        {mayLedger && (
          <section className="mod" aria-labelledby="h-fy">
            <SectionHeader
              id="h-fy"
              title="This financial year"
              href="#ledger"
              linkLabel="Ledger"
            />
            {tally ? (
              <dl className="stat3">
                <div>
                  <dt>
                    <TypeChip code="IN" /> Purchases
                  </dt>
                  <dd>
                    <Short value={tally.purchases} />
                  </dd>
                </div>
                <div>
                  <dt>
                    <TypeChip code="CN" /> Credit notes and returns
                  </dt>
                  <dd>
                    <Short value={tally.credits} />
                  </dd>
                </div>
                <div>
                  <dt>
                    <TypeChip code="RCT" /> Payments
                  </dt>
                  <dd className="is-credit">
                    <Short value={tally.payments} />
                  </dd>
                </div>
              </dl>
            ) : (
              <Skeleton rows={2} className="skel-stat" />
            )}
            <p className="mod-note">
              {formatDmy(fy.from)} to {formatDmy(fy.to)}, including GST. The ledger runs up to
              yesterday.
            </p>
          </section>
        )}

        <section className="mod" aria-labelledby="h-pay">
          <SectionHeader
            id="h-pay"
            title="Your payments"
            href="#outstanding"
            linkLabel="Outstanding"
          />
          <ul className="nest-rail">
            {mayLedger && (
              <li className="nest-card">
                <h3 className="nest-title">Recent receipts</h3>
                {receipts.length === 0 ? (
                  <p className="nest-empty">{lines ? 'No receipts this year' : 'Loading…'}</p>
                ) : (
                  <ul className="nest-tiles">
                    {receipts.map((r, i) => (
                      <li key={`${r.number}-${i}`} className="nest-tile">
                        <Icon name="receipt" size={24} />
                        <span>
                          <b>{formatInr(r.credit)}</b>
                          <span className="nest-sub">
                            RCT {r.number}, {formatDmy(r.date)}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )}
            <li className="nest-card">
              <h3 className="nest-title">Cheques in hand</h3>
              {cheques.length === 0 ? (
                <p className="nest-empty">
                  {qo.state === 'ok' ? 'No cheques waiting to clear' : 'Loading…'}
                </p>
              ) : (
                <ul className="nest-tiles">
                  {cheques.slice(0, 3).map((c) => (
                    <li key={c.id} className="nest-tile">
                      <Icon name="cheque" size={24} />
                      <span>
                        <b>{formatAmount(c.open)}</b>
                        <span className="nest-sub">
                          No. {c.cheque?.number ?? c.number}
                          {c.cheque?.date ? `, ${formatDmy(c.cheque.date)}` : ''}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          </ul>
        </section>

        <Devices />

        <section className="mod" aria-labelledby="h-help">
          <SectionHeader id="h-help" title="Account and help" />
          <ul className="round-grid">
            {onSwitchFirm && (
              <li>
                <button type="button" onClick={onSwitchFirm}>
                  <span className="qa-circle" aria-hidden="true">
                    <Icon name="switch" size={22} />
                  </span>
                  Switch firm
                </button>
              </li>
            )}
            <li>
              <a href="#devices">
                <span className="qa-circle" aria-hidden="true">
                  <Icon name="devices" size={22} />
                </span>
                Devices
              </a>
            </li>
            <li>
              <a href={callUrl()}>
                <span className="qa-circle" aria-hidden="true">
                  <Icon name="phone" size={22} />
                </span>
                Call GroNext
              </a>
            </li>
          </ul>
          <HelpCard />
        </section>
      </div>
    </section>
  );
}
