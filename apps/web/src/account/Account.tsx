import {
  OutstandingResponse,
  callUrl,
  can,
  formatDmy,
  OPENING_CHEQUES_LABEL,
} from '@mygronext/shared';
import { useState } from 'react';
import { useMe, useSession } from '../session';
import { MyOrderIssues } from '../orders/OrderHelp';
import { useOrdering } from '../orders/cart';
import { Devices } from './Devices';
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
 * Account, in the manner of a shopping app's "You" page (design 22-11-2026): who is signed in and
 * for which firm, shortcuts, cheques in hand, the device list, help, and Log out last (Ruling 417). Never a credit limit; no
 * "Pay now". Ruling 399: no ledger part (no Statements shortcut, no year's tally from the ledger,
 * no receipts list).
 */
export function Account({ onSwitchFirm }: { onSwitchFirm?: () => void }) {
  const me = useMe();
  const { view: seesOrders } = useOrdering();
  const { logout } = useSession();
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
            <button type="button" className="you-link" onClick={onSwitchFirm}>
              <span className="you-ic" aria-hidden="true">
                <Icon name="switch" size={18} />
              </span>
              <span className="you-label">Switch firm</span>
              <Icon name="chevron" size={16} className="you-go" />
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

      <div className="you-logout">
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
