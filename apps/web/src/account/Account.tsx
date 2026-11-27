import {
  OrdersResponse,
  ORDER_STATE_LABELS,
  OutstandingResponse,
  can,
  formatDmy,
  OPENING_CHEQUES_LABEL,
} from '@mygronext/shared';
import { Photo, ProductCard } from '../catalogue/ProductCard';
import { RecentRows } from '../catalogue/RecentRows';
import { useCatalogueHome } from '../catalogue/useCatalogue';
import { useState } from 'react';
import { useMe, useSession } from '../session';
import { MyOrderIssues } from '../orders/OrderHelp';
import { useOrdering } from '../orders/cart';
import { Devices } from './Devices';
import { PartnerCard, useFirmSwitch } from './FirmSwitch';
import { formatAmount } from './format';
import { Icon } from './icons';
import { HelpCard, SectionHeader } from './ui';
import { clearAccountCache, useAccountQuery } from './useAccountQuery';
import './phase4.css';
import './you-fill.css';

/**
 * Ruling 430, amended by Ruling 452 (owner 26-11, "looks like AI slop"): a grouped row with the
 * label and a chevron; no tinted icon circle. The words are the row.
 */
function Shortcut({ href, label, sub }: { href: string; label: string; sub: string }) {
  return (
    <li>
      <a className="you-link" href={href}>
        <span className="you-label">
          {label}
          {/* owner 27-11: Amazon's "Your Account" tiles say what is behind each (a computer) */}
          <span className="you-tile-sub">{sub}</span>
        </span>
        <Icon name="chevron" size={16} className="you-go" />
      </a>
    </li>
  );
}

/**
 * Owner 27-11 ("looks empty"; the Amazon app's "Your Orders" rail on You): the newest orders as
 * photo tiles with their state, each opening its order. Nothing without orders.
 */
function OrdersRail() {
  const q = useAccountQuery('/orders', OrdersResponse);
  const items = q.state === 'ok' ? (q.data?.items ?? []) : [];
  if (items.length === 0) return null;
  return (
    <section className="mod rail-mod you-orders" aria-labelledby="h-you-orders">
      <SectionHeader id="h-you-orders" title="Your orders" href="#orders" />
      <ul className="you-or-rail" aria-label="Your orders">
        {items.slice(0, 8).map((o) => {
          const photo = o.preview?.find((l) => l.photoId)?.photoId ?? o.photos[0]?.id;
          return (
            <li key={o.id}>
              <a
                href={`#order/${o.id}`}
                aria-label={`Order ${o.ref}, ${ORDER_STATE_LABELS[o.state]}`}
              >
                <Photo id={photo} alt="" glyph="orders" />
                <span className="you-or-state">{ORDER_STATE_LABELS[o.state]}</span>
                <span className="you-or-day">{formatDmy(o.createdAt.slice(0, 10))}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Owner 27-11: Buy again and the recent rows under You, as the Amazon app's "You" page. */
function YouRails() {
  const home = useCatalogueHome();
  const again = home.state === 'ok' ? (home.data?.boughtBefore ?? []) : [];
  return (
    <>
      {again.length > 0 && (
        <section className="mod rail-mod" aria-labelledby="h-you-again">
          <SectionHeader id="h-you-again" title="Buy again" href="#bought" />
          <ul className="prail" aria-label="Buy again">
            {again.map((p) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </ul>
        </section>
      )}
      <RecentRows />
    </>
  );
}

/**
 * You (was Account; review P1 point 58), in the manner of a shopping app's "You" page (design
 * 22-11-2026): who is signed in and for which firm, the rows, cheques in hand, the device list,
 * help, and Log out last (Ruling 417). Review P1 point 59: the rows are Orders, Wish List,
 * Letters, Deliveries, Message settings, Devices and Report a problem, each as the role and the
 * features allow; no Documents (a tab) or Call GroNext (in the band); Switch Business Partner is the card under
 * the hello (Ruling 446).
 * Never a credit limit; no "Pay now". Ruling 399: no ledger part (no Statements shortcut, no
 * year's tally from the ledger, no receipts list).
 */
export function Account() {
  const me = useMe();
  const { view: seesOrders } = useOrdering();
  const { logout } = useSession();
  const firms = useFirmSwitch();
  const multi = me.firms.length > 1;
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
            {!multi && `${me.firm.name}. `}Signed in with mobile ending {me.mobileLast4}.
          </p>
        </div>
      </div>
      {/* Ruling 446 (amends 433(i)): the Business Partner card under the hello, 2+ only */}
      {multi && firms && <PartnerCard me={me} onOpen={firms.open} />}

      <ul className="you-links" aria-label="Shortcuts">
        {seesOrders && (
          <Shortcut href="#orders" label="Orders" sub="Track orders, buy again, ask for help" />
        )}
        {/* Ruling 400: every role's own Wish List. */}
        <Shortcut href="#wishlist" label="Wish List" sub="Products you saved for later" />
        {can(me.role, 'letters.view') && (
          <Shortcut href="#letters" label="Letters" sub="Notes and price changes from GroNext" />
        )}
        {me.features.deliveries && (
          <Shortcut href="#deliveries" label="Deliveries" sub="Where your invoiced goods are" />
        )}
        {me.features.messages && (
          <Shortcut
            href="#message-settings"
            label="Message settings"
            sub="Which messages you get"
          />
        )}
        <Shortcut href="#devices" label="Devices" sub="Where you are signed in" />
        <Shortcut href="#report" label="Report a problem" sub="Tell GroNext what went wrong" />
      </ul>

      <div className="you-grid you-grid-2">
        <div className="you-col">
          {seesOrders && <OrdersRail />}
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

          <section className="mod" aria-labelledby="h-help">
            <SectionHeader id="h-help" title="Help" />
            <p className="team-text">
              Questions about a bill or a payment? Call us and we will sort it out.
            </p>
            <HelpCard />
          </section>
        </div>

        <Devices />
      </div>

      <YouRails />

      <div className="you-logout">
        {/* Ruling 452: a plain white row, as the shortcuts above */}
        <button
          type="button"
          className="you-out"
          aria-busy={leaving ? 'true' : undefined}
          onClick={() => void doLogout()}
        >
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
