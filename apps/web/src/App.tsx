import { PrivacyPolicyPage, isPrivacyPath } from './privacy/PrivacyPolicyPage';
import { TermsPage, isTermsPath } from './terms/TermsPage';
import {
  PublicDeleteAccountPage,
  isDeleteAccountPath,
} from './delete-account/PublicDeleteAccountPage';
import { LoginPage } from './login/LoginPage';
import { Shell } from './account/Shell';
import { BusyScreen } from './account/BusyScreen';
import { SessionProvider, useSession } from './session';

function Root() {
  const { state, epoch, reload } = useSession();
  if (state.status === 'loading') return <div className="boot" aria-busy="true" />;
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
  if (state.status === 'signed_out') return <LoginPage key={epoch} onDone={() => void reload()} />;
  return <Shell key={`${epoch}-${state.me.firm.id}`} />;
}

export function App() {
  // The public privacy policy needs no session: nginx serves privacy.html at /privacy; any other
  // way the portal's index.html is reached on that path ("/privacy/") shows the same page.
  if (isPrivacyPath(window.location.pathname)) return <PrivacyPolicyPage />;
  // The public terms of use (owner 03-12-2026), the same way: terms.html at /terms.
  if (isTermsPath(window.location.pathname)) return <TermsPage />;
  // Ruling 507: the public delete-account page, the same way (nginx serves delete-account.html).
  if (isDeleteAccountPath(window.location.pathname)) return <PublicDeleteAccountPage />;
  return (
    <SessionProvider>
      <Root />
    </SessionProvider>
  );
}
