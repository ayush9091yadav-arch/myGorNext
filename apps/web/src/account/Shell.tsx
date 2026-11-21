import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { SwitchFirmResponse, can, type Role } from '@mygronext/shared';
import { apiPost } from '../api/client';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import { useMe, useSession } from '../session';
import { Devices } from './Devices';
import { Documents } from './Documents';
import { Home } from './Home';
import { Ledger } from './Ledger';
import { NewDeviceBanner } from './NewDeviceBanner';
import { Outstanding } from './Outstanding';
import { clearAccountCache } from './useAccountQuery';
import './account.css';
import './pages.css';

type Page = 'home' | 'outstanding' | 'ledger' | 'documents' | 'devices';

const NAV: readonly { page: Page; label: string }[] = [
  { page: 'home', label: 'Home' },
  { page: 'outstanding', label: 'Outstanding' },
  { page: 'ledger', label: 'Ledger' },
  { page: 'documents', label: 'Documents' },
  { page: 'devices', label: 'Devices' },
];

const ROLE_NAME: Readonly<Record<Role, string>> = {
  owner: 'Owner',
  accounts: 'Accounts',
  purchaser: 'Purchaser',
  viewer: 'Viewer',
};

/** Pages this role may open; the ledger is for owner and accounts only. */
const allowed = (role: Role, p: Page) => p !== 'ledger' || can(role, 'ledger.view');

function pageFromHash(role: Role): Page {
  const h = window.location.hash.replace(/^#/, '');
  const hit = NAV.find((n) => n.page === h && n.page !== 'home');
  return hit && allowed(role, hit.page) ? hit.page : 'home';
}

/**
 * The signed-in frame: the light bar (logo, firm, Switch firm with 2+ firms, Log out on every
 * page), the account nav, the new-login banner, and the page. Account figures read through
 * `useAccountQuery` are held in memory only and dropped on firm switch and log out.
 */
export function Shell() {
  const me = useMe();
  const { reload, logout } = useSession();
  const [page, setPage] = useState<Page>(() => pageFromHash(me.role));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [leaving, setLeaving] = useState(false);

  const role = me.role;
  useEffect(() => {
    const on = () => setPage(pageFromHash(role));
    on(); // the role can change with a firm switch
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [role]);

  // On a phone the tab row scrolls sideways: keep the open page's tab in view.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const tab = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [page]);

  // Signed out by any route (log out, a 401 anywhere): nothing of this firm stays in memory.
  useEffect(() => () => clearAccountCache(), []);

  const go = (p: Page) => (e: MouseEvent) => {
    e.preventDefault();
    window.history.replaceState(null, '', p === 'home' ? '#' : `#${p}`);
    setPage(p);
  };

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

  const others = me.firms.filter((f) => f.id !== me.firm.id);
  const switchTo = async (firmId: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiPost('/me/firm', { firmId }, SwitchFirmResponse);
      clearAccountCache();
      setPicking(false);
      await reload();
    } catch {
      setError('The firm was not switched. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <header className="app-bar">
        <img className="bar-logo" src={logo} alt="myGroNext" width={148} height={26} />
        <div className="app-firm">
          <span className="app-firm-name">{me.firm.name}</span>
          {others.length > 0 && (
            <button
              type="button"
              className="firm-toggle"
              aria-expanded={picking}
              aria-controls="firm-pick"
              onClick={() => setPicking((v) => !v)}
            >
              Switch firm
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16">
                <path d="M5 8l5 5 5-5" />
              </svg>
            </button>
          )}
        </div>
        <button
          type="button"
          className="link app-logout"
          aria-busy={leaving ? 'true' : undefined}
          onClick={() => void doLogout()}
        >
          Log out
        </button>
      </header>
      <div className="app-alert" aria-live="assertive">
        {logoutError && (
          <p className="msg bad" role="alert">
            {logoutError}
          </p>
        )}
      </div>
      {picking && (
        <div className="firm-pick" id="firm-pick">
          <p className="label" id="firm-pick-label">
            Your firms
          </p>
          <ul className="firm-list" aria-labelledby="firm-pick-label">
            {me.firms.map((f) => {
              const current = f.id === me.firm.id;
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    className="firm-row"
                    aria-label={f.name}
                    aria-describedby={`firm-sub-${f.id}`}
                    aria-current={current ? 'true' : undefined}
                    disabled={busy || current}
                    onClick={() => void switchTo(f.id)}
                  >
                    <span className="firm-row-name">{f.name}</span>
                    <span className="firm-row-sub" id={`firm-sub-${f.id}`}>
                      {current ? 'Open now · ' : ''}
                      {ROLE_NAME[f.role]}
                    </span>
                    {current && (
                      <svg
                        className="tick"
                        aria-hidden="true"
                        viewBox="0 0 20 20"
                        width="18"
                        height="18"
                      >
                        <path d="M4.5 10.5l3.5 3.5 7.5-8" />
                      </svg>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {error && (
            <p className="msg bad" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      <nav className="app-nav" aria-label="Account" ref={navRef}>
        {NAV.filter((n) => allowed(role, n.page)).map((n) => (
          <a
            key={n.page}
            href={n.page === 'home' ? '#' : `#${n.page}`}
            aria-current={page === n.page ? 'page' : undefined}
            onClick={go(n.page)}
          >
            {n.label}
          </a>
        ))}
      </nav>
      <main className={page === 'devices' ? 'app-main' : 'app-main app-main-wide'}>
        <NewDeviceBanner />
        <div key={me.firm.id}>
          {page === 'devices' ? (
            <Devices />
          ) : page === 'outstanding' ? (
            <Outstanding />
          ) : page === 'ledger' ? (
            <Ledger />
          ) : page === 'documents' ? (
            <Documents />
          ) : (
            <Home />
          )}
        </div>
      </main>
    </div>
  );
}
