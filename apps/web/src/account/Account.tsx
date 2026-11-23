import {
  OutstandingResponse,
  callUrl,
  can,
  formatDmy,
  OPENING_CHEQUES_LABEL,
} from '@mygronext/shared';
import { useMe } from '../session';
import { MyOrderIssues } from '../orders/OrderHelp';
import { useOrdering } from '../orders/cart';
import { Devices } from './Devices';
import { formatAmount } from './format';
import { Icon, type IconName } from './icons';
import { HelpCard, SectionHeader } from './ui';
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
 * for which firm, shortcuts, cheques in hand, the device list, and help. Never a credit limit; no
 * "Pay now". Ruling 399: no ledger part (no Statements shortcut, no year's tally from the ledger,
 * no receipts list).
 */
export function Account({ onSwitchFirm }: { onSwitchFirm?: () => void }) {
  const me = useMe();
  const { view: seesOrders } = useOrdering();
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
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
            {me.firm.name}. Signed in with mobile ending {me.mobileLast4}.
          </p>
        </div>
      </div>

      <ul className="pill-row" aria-label="Shortcuts">
        <Shortcut href="#documents" icon="documents" label="Documents" />
        {/* Ruling 400: every role's own Wish List. */}
        <Shortcut href="#wishlist" icon="heart" label="Your Wish List" />
        {can(me.role, 'letters.view') && <Shortcut href="#letters" icon="letter" label="Letters" />}
        {me.features.deliveries && <Shortcut href="#deliveries" icon="box" label="Deliveries" />}
        <Shortcut href="#devices" icon="devices" label="Devices" />
        <Shortcut href="#report" icon="help" label="Report a problem" />
        <Shortcut href={callUrl()} icon="phone" label="Call GroNext" />
        {onSwitchFirm && (
          <li>
            <button type="button" className="pill-link" onClick={onSwitchFirm}>
              <Icon name="switch" size={18} />
              Switch firm
            </button>
          </li>
        )}
      </ul>

      <div className="you-grid">
        <section className="mod" aria-labelledby="h-pay">
          <SectionHeader
            id="h-pay"
            title="Your payments"
            href="#outstanding"
            linkLabel="Outstanding"
          />
          <ul className="nest-rail">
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
                          {c.number === OPENING_CHEQUES_LABEL
                            ? c.number
                            : `No. ${c.cheque?.number ?? c.number}`}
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

        {/* Ruling 405: the firm's requests for help on orders (Owner and Purchaser). */}
        {seesOrders && <MyOrderIssues />}

        <Devices />

        <section className="mod" aria-labelledby="h-help">
          <SectionHeader id="h-help" title="Help" />
          <p className="team-text">
            Questions about a bill or a payment? Call us and we will sort it out.
          </p>
          <HelpCard />
        </section>
      </div>
    </section>
  );
}
