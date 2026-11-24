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
      <main className="boot">
        <p>myGroNext could not be reached. Check your connection.</p>
        <button type="button" className="btn primary" onClick={() => void reload()}>
          Try again
        </button>
      </main>
    );
  // `epoch` remounts each tree after a sign-out, so nothing from the last session survives.
  if (state.status === 'signed_out') return <LoginPage key={epoch} onDone={() => void reload()} />;
  return <Shell key={`${epoch}-${state.me.firm.id}`} />;
}

export function App() {
  return (
    <SessionProvider>
      <Root />
    </SessionProvider>
  );
}
