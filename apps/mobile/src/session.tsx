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
import { Me } from '@mygronext/shared';
import { ApiError, apiGet, setOnUnauthenticated } from './api/client';
import { clearPdfs } from './account/pdf';
import { openFirm } from './auth/firm-switch';
import { logout as logoutCall } from './auth/login-api';
import { tokenStore } from './auth/token-store';
import { clearPendingNotice } from './push/pending';
import { syncPush } from './push/push';

type State =
  | { status: 'loading' }
  | { status: 'unreachable' }
  | { status: 'signed_out' }
  | { status: 'signed_in'; me: Me };

interface Session {
  state: State;
  /** Bumped on every sign-out and firm switch, so the signed-in tree remounts and drops what it held. */
  epoch: number;
  reload(): Promise<void>;
  /** True when logged out; false when the server could not be told (the session stays). */
  logout(): Promise<boolean>;
  /**
   * Open another firm (Ruling 136). True when switched: the signed-in tree is already gone and
   * comes back on the new firm (or as "could not be reached" with Try again). False when not.
   */
  switchFirm(firmId: string): Promise<boolean>;
}

const Ctx = createContext<Session | null>(null);

/**
 * Who is signed in. With no session token: the login screen. With one: GET /v1/me decides.
 * Any 401 while signed in (the client already dropped the token) shows the login screen and
 * drops all in-memory state. On the login screen a 401 is normal (a wrong code), so the hook
 * ignores it there.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [epoch, setEpoch] = useState(0);
  const signedInRef = useRef(false);
  signedInRef.current = state.status === 'signed_in';

  const signedOut = useCallback(() => {
    // Ruling 135: no PDF of this session stays in the phone's cache.
    clearPdfs();
    setState({ status: 'signed_out' });
    setEpoch((e) => e + 1);
  }, []);

  const reload = useCallback(async () => {
    if (!(await tokenStore.getSession())) {
      signedOut();
      return;
    }
    try {
      const me = await apiGet('/me', Me);
      setState({ status: 'signed_in', me });
      // Plan 15 (Ruling 313): this phone's token, told to the API; nothing while push is off.
      if (me.features.push) void syncPush();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) signedOut();
      // Not a 401: the session may be fine, so do not send them to the login screen for it.
      else if (!signedInRef.current) setState({ status: 'unreachable' });
    }
  }, [signedOut]);

  const logout = useCallback(async () => {
    const out = await logoutCall();
    if (out) {
      // Plan 15 (Ruling 319): a tapped notice waits through a sign-in (a cold start without a
      // session, or an expired one), but never outlives a log out.
      clearPendingNotice();
      signedOut();
    }
    return out;
  }, [signedOut]);

  const switchFirm = useCallback(
    (firmId: string) =>
      openFirm(firmId, {
        drop: () => {
          // Not signed in until `/me` answers for the new firm; a failed read then shows
          // "could not be reached" instead of the old firm's screens.
          signedInRef.current = false;
          setState({ status: 'loading' });
          setEpoch((e) => e + 1);
        },
        reload,
      }),
    [reload],
  );

  useEffect(() => {
    setOnUnauthenticated(() => {
      if (signedInRef.current) signedOut();
    });
    clearPdfs(); // anything an earlier run left behind
    void reload();
    return () => setOnUnauthenticated(null);
  }, [reload, signedOut]);

  const value = useMemo(
    () => ({ state, epoch, reload, logout, switchFirm }),
    [state, epoch, reload, logout, switchFirm],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}
