import { useEffect, useState, type MouseEvent } from 'react';
import { SwitchFirmResponse } from '@mygronext/shared';
import { apiPost } from '../api/client';
import logo from '../assets/gronext-logo.png';
import { useMe, useSession } from '../session';
import { Devices } from './Devices';
import { NewDeviceBanner } from './NewDeviceBanner';
import './account.css';

type Page = 'home' | 'devices';
const pageFromHash = (): Page => (window.location.hash === '#devices' ? 'devices' : 'home');

/**
 * The signed-in frame: the white bar (logo, firm, Switch firm with 2+ firms, Log out on every
 * page), the new-login banner, and the page. Home is a placeholder until the home-screen task.
 */
export function Shell() {
  const me = useMe();
  const { reload, logout } = useSession();
  const [page, setPage] = useState<Page>(pageFromHash);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const on = () => setPage(pageFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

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
    if (!out) {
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
        <img className="bar-logo" src={logo} alt="GroNext" width={122} height={30} />
        <div className="app-firm">
          <span className="app-firm-name">{me.firm.name}</span>
          {others.length > 0 && (
            <button
              type="button"
              className="link"
              aria-expanded={picking}
              aria-controls="firm-pick"
              onClick={() => setPicking((v) => !v)}
            >
              Switch firm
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
          <p className="label">Open another firm</p>
          {others.map((f) => (
            <button
              key={f.id}
              type="button"
              className="btn act"
              disabled={busy}
              onClick={() => void switchTo(f.id)}
            >
              {f.name}
            </button>
          ))}
          {error && (
            <p className="msg bad" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      <nav className="app-nav" aria-label="Account">
        <a href="#" aria-current={page === 'home' ? 'page' : undefined} onClick={go('home')}>
          Home
        </a>
        <a
          href="#devices"
          aria-current={page === 'devices' ? 'page' : undefined}
          onClick={go('devices')}
        >
          Your devices
        </a>
      </nav>
      <main className="app-main">
        <NewDeviceBanner />
        {page === 'devices' ? (
          <Devices />
        ) : (
          <section className="page-sec" aria-labelledby="t-home">
            <h1 id="t-home" className="title" tabIndex={-1}>
              {me.firm.name}
            </h1>
            <p className="lede">Signed in as {me.displayName}.</p>
          </section>
        )}
      </main>
    </div>
  );
}
