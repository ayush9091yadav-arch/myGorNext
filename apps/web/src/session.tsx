import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Me, busyWait, createEarlyRead, signedOutText } from '@mygronext/shared';
import { ApiError, apiGet, apiPost, setOnUnauthenticated } from './api/client';
import { z } from 'zod';
import { recordUsage, startUsageFlush, usage } from './usage';
import { dropPush, startPush } from './push/push';

type State =
  | { status: 'loading' }
  | { status: 'unreachable' }
  /** Review P0 point 63: /me refused as busy (429); try again after `retryAfter` seconds. */
  | { status: 'busy'; retryAfter: number }
  /** `reason`: the words for the sign-in screen when the server said why (review 09-12 L2). */
  | { status: 'signed_out'; reason?: string }
  | { status: 'signed_in'; me: Me };

interface Session {
  state: State;
  /** Bumped on every sign-out, so the signed-in tree remounts and drops what it held. */
  epoch: number;
  /** GET /v1/me again (after sign-in, a firm switch or a banner action). */
  reload(): Promise<void>;
  /**
   * POST /v1/auth/logout. Signed out (the login page) only on success or a 401; otherwise it
   * returns false and they stay in, because the session cookie may still be valid.
   */
  logout(): Promise<boolean>;
  /** The server already ended the session (log out everywhere, this device removed). */
  signedOut(reason?: string): void;
}

const Ctx = createContext<Session | null>(null);

/**
 * Sign-in speed (09-12-2026): `/me` for the new session, asked when the sign-in is done (the
 * login page's tick), not after it; the reload that follows uses this answer. Same call, same
 * cookie: only earlier.
 */
const earlyMe = createEarlyRead(() => apiGet('/me', Me));
export const prefetchMe = (): void => earlyMe.start();

/**
 * Who is signed in. On mount GET /v1/me decides: the shell, or the login page on 401.
 * Any 401 from any call while signed in drops all in-memory state and shows the login page.
 * On the login page itself a 401 is normal (a wrong code), so the hook ignores it there.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [epoch, setEpoch] = useState(0);
  const signedInRef = useRef(false);
  signedInRef.current = state.status === 'signed_in';

  /** The first `/me` of this page load: signed in then means a session resumed (Ruling 398). */
  const boot = useRef(true);

  const signedOut = useCallback((reason?: string) => {
    earlyMe.clear();
    usage.wipe();
    setState(reason === undefined ? { status: 'signed_out' } : { status: 'signed_out', reason });
    setEpoch((e) => e + 1);
  }, []);

  const reload = useCallback(async () => {
    try {
      const me = await (earlyMe.take() ?? apiGet('/me', Me));
      if (boot.current) recordUsage('session_resume');
      boot.current = false;
      setState({ status: 'signed_in', me });
      // Plan 15 (Ruling 313): what this browser holds, told to the API; nothing while push is off.
      void startPush(me.features);
    } catch (err) {
      boot.current = false;
      if (err instanceof ApiError && err.status === 401)
        signedOut(signedOutText(err.code) ?? undefined);
      // Not a 401: the session may be fine, so do not send them to the login page for it.
      else if (!signedInRef.current)
        setState(
          err instanceof ApiError && err.code === 'rate_limited'
            ? { status: 'busy', retryAfter: busyWait(err.details?.retryAfterSeconds) }
            : { status: 'unreachable' },
        );
    }
  }, [signedOut]);

  const logout = useCallback(async () => {
    // Ruling 312: this browser's subscription goes too (best effort, at most 2 s).
    await dropPush();
    try {
      await apiPost('/auth/logout', {}, z.unknown());
    } catch (err) {
      // A 401 means the session is already gone. A network error, 5xx or CSRF refusal means
      // the server may still honour the cookie: showing the login page would be a lie.
      if (!(err instanceof ApiError && err.status === 401)) return false;
    }
    signedOut();
    return true;
  }, [signedOut]);

  // Ruling 398: send usage events while signed in; back on the tab after 30 minutes away is a
  // session resumed.
  const signedIn = state.status === 'signed_in';
  useEffect(() => {
    if (!signedIn) return;
    const stop = startUsageFlush();
    let hiddenAt: number | null = null;
    const vis = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt !== null && Date.now() - hiddenAt >= 30 * 60_000) {
        recordUsage('session_resume');
        hiddenAt = null;
      } else hiddenAt = null;
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', vis);
    };
  }, [signedIn]);

  useEffect(() => {
    setOnUnauthenticated((code) => {
      if (signedInRef.current) signedOut(signedOutText(code) ?? undefined);
    });
    void reload();
    return () => setOnUnauthenticated(null);
  }, [reload, signedOut]);

  const value = useMemo(
    () => ({ state, epoch, reload, logout, signedOut }),
    [state, epoch, reload, logout, signedOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

/** The signed-in partner; only inside the shell. */
export function useMe(): Me {
  const { state } = useSession();
  if (state.status !== 'signed_in') throw new Error('useMe while signed out');
  return state.me;
}
