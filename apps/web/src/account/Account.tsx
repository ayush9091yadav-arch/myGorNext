import { OutstandingResponse, can, formatDmy, OPENING_CHEQUES_LABEL } from '@mygronext/shared';
import { useState } from 'react';
import { useMe, useSession } from '../session';
import { MyOrderIssues } from '../orders/OrderHelp';
import { useOrdering } from '../orders/cart';
import { Devices } from './Devices';
import { useFirmSwitch } from './FirmSwitch';
import { formatAmount } from './format';
import { Icon, type IconName } from './icons';
import { HelpCard, SectionHeader } from './ui';
import { clearAccountCache, useAccountQuery } from './useAccountQuery';
import './phase4.css';

/** Ruling 430: a grouped row, a 32 px tinted icon circle, the label and a chevron. */
function Shortcut({ href, icon, label }: { href: string; icon: IconName; label: string }) {
  return (
    <li>
      <a className="you-link" href={href}>
        <span className="you-ic" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <span className="you-label">{label}</span>
        <Icon name="chevron" size={16} className="you-go" />
      </a>
    </li>
  );
}

/**
 * You (was Account; review P1 point 58), in the manner of a shopping app's "You" page (design
 * 22-11-2026): who is signed in and for which firm, the rows, cheques in hand, the device list,
 * help, and Log out last (Ruling 417). Review P1 point 59: the rows are Orders, Wish List,
 * Letters, Deliveries, Message settings, Devices and Report a problem, each as the role and the
 * features allow; no Documents (a tab), Call GroNext (in the band) or Switch firm (in the strip).
 * Never a credit limit; no "Pay now". Ruling 399: no ledger part (no Statements shortcut, no
 * year's tally from the ledger, no receipts list).
 */
export function Account() {
  const me = useMe();
  const { view: seesOrders } = useOrdering();
  const { logout } = useSession();
  const firms = useFirmSwitch();
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const qo = useAccountQuery('/account/outstanding', OutstandingResponse);
  const cheques =
    qo.state === 'ok' ? (qo.data?.items.filter((i) => i.kind === 'cheque') ?? []) : [];

  // Ruling 417: Log out lives here, at the end of You (as on the phone), not in the top band.
  const doLogout = async () => {
    if (leaving) return;
    setLeaving(true);
    setLogoutError('');
    const out = await logout();
    if (out) clearAccountCache();
    else {
      setLogoutError('You were not logged out. Try again.');
      setLeaving(false);
    }
  };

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

      <ul className="you-links" aria-label="Shortcuts">
        {seesOrders && <Shortcut href="#orders" icon="orders" label="Orders" />}
        {/* Ruling 400: every role's own Wish List. */}
        <Shortcut href="#wishlist" icon="heart" label="Wish List" />
        {can(me.role, 'letters.view') && <Shortcut href="#letters" icon="letter" label="Letters" />}
        {me.features.deliveries && <Shortcut href="#deliveries" icon="box" label="Deliveries" />}
        {me.features.messages && (
          <Shortcut href="#message-settings" icon="bell" label="Message settings" />
        )}
        <Shortcut href="#devices" icon="devices" label="Devices" />
        <Shortcut href="#report" icon="help" label="Report a problem" />
      </ul>

      <div className="you-grid">
        {/* Ruling 433 (review point 60): only when a cheque is waiting to clear */}
        {cheques.length > 0 && (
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
              </li>
            </ul>
          </section>
        )}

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

      <div className="you-logout">
        {/* Ruling 433 (Switch firm; amends Ruling 432(c)): above Log out, 2+ firms only */}
        {me.firms.length > 1 && firms && (
          <button type="button" className="you-switch" onClick={firms.open}>
            <span className="you-ic" aria-hidden="true">
              <Icon name="switch" size={18} />
            </span>
            <span className="you-switch-text">
              <span className="you-label">Switch firm</span>
              <span className="you-switch-sub">{me.firm.name}</span>
            </span>
            <Icon name="chevron" size={16} className="you-go" />
          </button>
        )}
        <button
          type="button"
          className="pill-link"
          aria-busy={leaving ? 'true' : undefined}
          onClick={() => void doLogout()}
        >
          <Icon name="logout" size={18} />
          Log out
        </button>
        {logoutError && (
          <p className="msg bad" role="alert">
            {logoutError}
          </p>
        )}
      </div>
    </section>
  );
}
