import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { SwitchFirmResponse, callUrl, can, type Role } from '@mygronext/shared';
import { apiPost } from '../api/client';
import logo from '../assets/brand/mygronext-lockup-light.svg';
import { useMe, useSession } from '../session';
import { Account } from './Account';
import { Documents } from './Documents';
import { Home } from './Home';
import { Icon, type IconName } from './icons';
import { Ledger } from './Ledger';
import { NewDeviceBanner } from './NewDeviceBanner';
import { Outstanding } from './Outstanding';
import { ROLE_NAME } from './ui';
import { clearAccountCache } from './useAccountQuery';
import './app.css';

export type Page = 'home' | 'outstanding' | 'ledger' | 'documents' | 'account';

const NAV: readonly { page: Page; label: string; icon: IconName }[] = [
  { page: 'home', label: 'Home', icon: 'home' },
  { page: 'outstanding', label: 'Outstanding', icon: 'dues' },
  { page: 'ledger', label: 'Ledger', icon: 'ledger' },
  { page: 'documents', label: 'Documents', icon: 'documents' },
  { page: 'account', label: 'Account', icon: 'account' },
];

/** What a document number search may hold (the API's DocumentsQuery `q`). */
const NUMBER_RE = /^[0-9A-Za-z/-]{1,20}$/;

/** Pages this role may open; the ledger is for owner and accounts only. */
const allowed = (role: Role, p: Page) => p !== 'ledger' || can(role, 'ledger.view');

/** `#devices` (older links and the Devices shortcut) opens Account at its devices section. */
function pageFromHash(role: Role): Page {
  const h = window.location.hash.replace(/^#/, '');
  if (h === 'devices') return 'account';
  const hit = NAV.find((n) => n.page === h && n.page !== 'home');
  return hit && allowed(role, hit.page) ? hit.page : 'home';
}

/** Initials for the account avatar: "Partner One" -> "PO". */
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'Me';

/**
 * The signed-in frame (design 22-11-2026): a flat band with the logo, the document search, a call
 * to GroNext, the account menu and a visible Log out on every page (security design); the firm
 * strip with Switch firm (2+ firms); the five sections as a tab row in the band on a computer and
 * a bottom tab bar on a phone (one nav element). Account figures read through `useAccountQuery`
 * are held in memory only and dropped on firm switch and log out.
 */
export function Shell() {
  const me = useMe();
  const { reload, logout } = useSession();
  const [page, setPage] = useState<Page>(() => pageFromHash(me.role));
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [search, setSearch] = useState('');
  const [docQuery, setDocQuery] = useState<{ q: string; n: number }>({ q: '', n: 0 });
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const role = me.role;
  useEffect(() => {
    const on = () => {
      setPage(pageFromHash(role));
      setMenu(false);
    };
    on(); // the role can change with a firm switch
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [role]);

  // A new page starts at the top; #devices goes to the devices section.
  useEffect(() => {
    if (window.location.hash === '#devices')
      document.getElementById('devices')?.scrollIntoView?.({ block: 'start' });
    else window.scrollTo?.({ top: 0 });
  }, [page]);

  // Signed out by any route (log out, a 401 anywhere): nothing of this firm stays in memory.
  useEffect(() => () => clearAccountCache(), []);

  // The account menu closes on Escape or a click outside.
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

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

  const term = search.trim();
  const termOk = term === '' || NUMBER_RE.test(term);
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    if (!termOk) return;
    setDocQuery((d) => ({ q: term, n: d.n + 1 }));
    window.history.replaceState(null, '', '#documents');
    setPage('documents');
  };
  const focusSearch = () => searchRef.current?.focus();

  return (
    <div className="app">
      <header className="band">
        <div className="band-in">
          <a className="band-logo" href="#" onClick={go('home')}>
            <img src={logo} alt="myGroNext" width={132} height={23} />
          </a>
          <form className="search" role="search" onSubmit={onSearch}>
            <label className="sr-only" htmlFor="doc-search">
              Search IN, CN or GR number
            </label>
            <Icon name="search" size={20} className="search-ic" />
            <input
              ref={searchRef}
              id="doc-search"
              type="search"
              enterKeyHint="search"
              placeholder="Search IN / CN / GR number"
              autoComplete="off"
              spellCheck={false}
              maxLength={20}
              value={search}
              aria-invalid={!termOk || undefined}
              aria-describedby={termOk ? undefined : 'doc-search-err'}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="submit" className="search-go">
              Search
            </button>
            {!termOk && (
              <p id="doc-search-err" className="search-err" role="alert">
                Use letters, numbers, / or - only.
              </p>
            )}
          </form>
          <a className="band-call" href={callUrl()}>
            <Icon name="phone" size={20} />
            <span className="band-call-text">Call GroNext</span>
          </a>
          <div className="acct-menu" ref={menuRef}>
            <button
              type="button"
              className="acct-btn"
              aria-expanded={menu}
              aria-controls="acct-menu"
              onClick={() => setMenu((v) => !v)}
            >
              <span className="avatar" aria-hidden="true">
                {initials(me.displayName)}
              </span>
              <span className="acct-btn-text">
                <span className="acct-hello">Hello, {me.displayName.split(/\s+/)[0]}</span>
                <span className="acct-label">Account</span>
              </span>
              <Icon name="down" size={16} />
            </button>
            {menu && (
              <ul className="menu" id="acct-menu" aria-label="Account menu">
                <li>
                  <a href="#account">
                    <Icon name="account" size={20} />
                    Your account
                  </a>
                </li>
                <li>
                  <a href="#devices">
                    <Icon name="devices" size={20} />
                    Devices
                  </a>
                </li>
                <li>
                  <a href={callUrl()}>
                    <Icon name="phone" size={20} />
                    Call GroNext
                  </a>
                </li>
              </ul>
            )}
          </div>
          <button
            type="button"
            className="band-logout"
            aria-busy={leaving ? 'true' : undefined}
            onClick={() => void doLogout()}
          >
            Log out
          </button>
        </div>
        <div className="firm-strip">
          <div className="firm-strip-in">
            <Icon name="building" size={18} />
            <p className="firm-now">
              <span className="firm-name">{me.firm.name}</span>
              <span className="firm-role">{ROLE_NAME[role]}</span>
            </p>
            {others.length > 0 && (
              <button
                type="button"
                className="firm-toggle"
                aria-expanded={picking}
                aria-controls="firm-pick"
                onClick={() => setPicking((v) => !v)}
              >
                Switch firm
                <Icon name="down" size={16} />
              </button>
            )}
          </div>
          {picking && (
            <div className="firm-pick" id="firm-pick">
              <p className="firm-pick-label" id="firm-pick-label">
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
                        {current && <Icon name="check" size={18} className="tick" />}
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
        </div>
        <nav className="tabbar" aria-label="Account">
          <ul>
            {NAV.filter((n) => allowed(role, n.page)).map((n) => (
              <li key={n.page}>
                <a
                  href={n.page === 'home' ? '#' : `#${n.page}`}
                  aria-current={page === n.page ? 'page' : undefined}
                  onClick={go(n.page)}
                >
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="app-alert" aria-live="assertive">
        {logoutError && (
          <p className="msg bad" role="alert">
            {logoutError}
          </p>
        )}
      </div>
      <main className="main">
        <NewDeviceBanner />
        <div key={me.firm.id}>
          {page === 'account' ? (
            <Account onSwitchFirm={others.length > 0 ? () => setPicking(true) : undefined} />
          ) : page === 'outstanding' ? (
            <Outstanding />
          ) : page === 'ledger' ? (
            <Ledger />
          ) : page === 'documents' ? (
            <Documents key={docQuery.n} initialQuery={docQuery.q} />
          ) : (
            <Home onFind={focusSearch} />
          )}
        </div>
      </main>
    </div>
  );
}
