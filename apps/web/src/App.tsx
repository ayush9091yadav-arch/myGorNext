import { lazy, Suspense } from 'react';
import { isPrivacyPath } from './privacy/paths';
import { isTermsPath } from './terms/paths';
import { isDeleteAccountPath } from './delete-account/paths';
import { LoginPage } from './login/LoginPage';
import { BusyScreen } from './account/BusyScreen';
import { prefetchMe, SessionProvider, useSession } from './session';
import { loadShell } from './account/load-shell';

// Login speed (07-12-2026): the signed-in shell (catalogue, orders, documents ...) and the three
// public pages are not part of the sign-in screen's download. They load when first needed, so
// the sign-in screen ships about a third of the script it used to.
const Shell = lazy(() => loadShell().then((m) => ({ default: m.Shell })));
/** Sign-in speed (09-12-2026): fetched while the partner waits for the WhatsApp code. */
const preloadShell = () => void loadShell().catch(() => undefined);
const PrivacyPolicyPage = lazy(() =>
  import('./privacy/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })),
);
const TermsPage = lazy(() => import('./terms/TermsPage').then((m) => ({ default: m.TermsPage })));
const PublicDeleteAccountPage = lazy(() =>
  import('./delete-account/PublicDeleteAccountPage').then((m) => ({
    default: m.PublicDeleteAccountPage,
  })),
);

const boot = <div className="boot" aria-busy="true" />;

function Root() {
  const { state, epoch, reload } = useSession();
  if (state.status === 'loading') return boot;
  if (state.status === 'busy')
    return <BusyScreen seconds={state.retryAfter} onRetry={() => void reload()} />;
  if (state.status === 'unreachable')
    return (
      <div className="app busy-page">
        <main className="boot busy-main">
          <p>myGroNext could not be reached. Check your connection.</p>
          <button type="button" className="btn primary" onClick={() => void reload()}>
            <span className="btn-label">Try again</span>
          </button>
        </main>
      </div>
    );
  // `epoch` remounts each tree after a sign-out, so nothing from the last session survives.
  if (state.status === 'signed_out')
    return (
      <LoginPage
        key={epoch}
        notice={state.reason}
        onDone={() => void reload()}
        onCodeStep={preloadShell}
        onSignedIn={prefetchMe}
      />
    );
  return (
    <Suspense fallback={boot}>
      <Shell key={`${epoch}-${state.me.firm.id}`} />
    </Suspense>
  );
}

export function App() {
  // The public privacy policy needs no session: nginx serves privacy.html at /privacy; any other
  // way the portal's index.html is reached on that path ("/privacy/") shows the same page.
  const path = window.location.pathname;
  if (isPrivacyPath(path))
    return (
      <Suspense fallback={boot}>
        <PrivacyPolicyPage />
      </Suspense>
    );
  // The public terms of use (owner 03-12-2026), the same way: terms.html at /terms.
  if (isTermsPath(path))
    return (
      <Suspense fallback={boot}>
        <TermsPage />
      </Suspense>
    );
  // Ruling 507: the public delete-account page, the same way (nginx serves delete-account.html).
  if (isDeleteAccountPath(path))
    return (
      <Suspense fallback={boot}>
        <PublicDeleteAccountPage />
      </Suspense>
    );
  return (
    <SessionProvider>
      <Root />
    </SessionProvider>
  );
}
