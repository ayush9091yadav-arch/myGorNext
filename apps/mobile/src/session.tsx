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
import { AppState } from 'react-native';
import { Me, SESSION_ROTATED, busyWait, createEarlyRead, deliveryDraft } from '@mygronext/shared';
import {
  ApiError,
  apiGet,
  clearUnsureSwitch,
  setOnSessionRotated,
  setOnUnauthenticated,
  unsureSwitch,
} from './api/client';
import { setOnErased } from './account/erased';
import { forgetErasedLogin } from './account/forget-login';
import { clearPdfs } from './account/pdf';
import { openFirm, reopenSwitchedFirm } from './auth/firm-switch';
import { logout as logoutCall, retryPendingRevoke } from './auth/login-api';
import { tokenStore } from './auth/token-store';
import { queryCache, wipeOffline } from './offline/cache';
import { closeAdded } from './ordering/added-store';
import { offlineExpired, recheckDue } from './offline/freshness';
import { recordUsage, startUsageFlush, usage } from './usage';
import { clearPendingNotice } from './push/pending';
import { reportDeviceInfo } from './push/device-info';
import { forgetPushOnPhone, resyncPushOnForeground, setAppBadge, syncPush } from './push/push';

type State =
  | { status: 'loading' }
  | { status: 'unreachable' }
  /** Block-gaps ruling: offline with no saved copy younger than 48 h; no data is shown. */
  | { status: 'needs_online' }
  /** Review P0 point 63: /me refused as busy (429); try again after `retryAfter` seconds. */
  | { status: 'busy'; retryAfter: number }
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
 * Sign-in speed (09-12-2026): `/me` for the new session, asked as soon as the sign-in is done
 * (LoginScreen), while "You are signed in" shows; the reload after it uses this answer instead
 * of asking again. Same call, same bearer: only earlier.
 */
const earlyMe = createEarlyRead(() => apiGet('/me', Me));
export const prefetchMe = (): void => earlyMe.start();

/** Who is signed in, as saved for this session (the app opens offline on it). */
const ME_KEY = '/me';
function savedMe(): Me | null {
  const r = Me.safeParse(queryCache.peek(ME_KEY)?.data);
  return r.success ? r.data : null;
}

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
  /** Push is offered to the signed-in person (the foreground re-sync reads it). */
  const pushOfferedRef = useRef(false);
  pushOfferedRef.current = state.status === 'signed_in' && state.me.features.push;
  signedInRef.current = state.status === 'signed_in';
  /** Signed in on the saved copy of `/me` (no connection at start): read it again once online. */
  const brandSession = useRef(false);
  const fromSaved = useRef(false);
  /** The first `/me` since the app started: signed in then is a session resumed (Ruling 398). */
  const boot = useRef(true);
  /**
   * Bug hunt 09-12-2026 (H1): counts every `/me` read, every firm switch and every sign-out. A
   * `/me` read keeps the number it started with; when its answer comes back and the number has
   * moved on (the store was switched meanwhile, or a newer read started), the answer is dropped.
   * Before, a slow `/me` of the old store could put the old store back over the new bearer (a
   * late 200) or show the login screen (a late 401).
   */
  const seq = useRef(0);
  /** The keychain could not be read (the phone was locked): `/me` is asked again on return. */
  const keychainWait = useRef(false);
  /** The person's stores as last known: Ruling 543's recovery asks the lost switch again for them. */
  const firmIds = useRef<string[]>([]);

  const signedOut = useCallback(() => {
    earlyMe.clear();
    // Ruling 135: no PDF of this session stays in the phone's cache.
    clearPdfs();
    // Ruling 396: nor any saved copy (memory, the encrypted file and its key); Ruling 398: nor
    // any unsent usage event.
    usage.wipe();
    void wipeOffline();
    deliveryDraft.clear(); // Ruling 402: the delivery choice (memory) goes too
    closeAdded(); // an "Added to cart" sheet left open belongs to the session that is over
    clearUnsureSwitch();
    seq.current += 1; // a `/me` answer still on its way is not this session's any more
    setState({ status: 'signed_out' });
    setEpoch((e) => e + 1);
  }, []);

  const reload = useCallback(async () => {
    void retryPendingRevoke(); // L5: a revoke queued by a log out done offline
    const mine = (seq.current += 1);
    const held = await tokenStore.sessionState();
    if (mine !== seq.current) return;
    // Bug hunt M1: a keychain that cannot be read (the phone is locked) is not "no session".
    // Nobody is signed out and nothing is wiped; `/me` is asked again when the app is back.
    keychainWait.current = held.state === 'unavailable';
    if (held.state === 'unavailable') return;
    if (held.state === 'none') {
      boot.current = false;
      signedOut();
      return;
    }
    try {
      const me = await (earlyMe.take() ?? apiGet('/me', Me));
      // The store was switched, or a newer read started, while this one was out: not ours.
      if (mine !== seq.current) return;
      // Ruling 455: the admin asked every partner's cache to be cleared (once a session): drop
      // the PDFs and every saved copy, and remount an open tree so each screen loads fresh.
      // The session and the trusted device stay.
      if (me.clearCache === true) {
        clearPdfs();
        await wipeOffline();
        if (signedInRef.current) setEpoch((e) => e + 1);
      }
      queryCache.set(ME_KEY, { data: me });
      queryCache.markContact(); // the 48-hour offline limit counts from this answer
      fromSaved.current = false;
      if (boot.current) recordUsage('session_resume');
      boot.current = false;
      firmIds.current = me.firms.map((f) => f.id);
      setState({ status: 'signed_in', me });
      // A brand login (owner 08-12-2026) has no store phone to register and its session may not
      // call the push or device routes (403): neither runs for it.
      brandSession.current = (me.brandView ?? null) !== null;
      // Plan 15 (Ruling 313): this phone's token, told to the API; nothing while push is off.
      if (me.features.push && !brandSession.current) void syncPush();
      // Push reach (owner 08-12-2026): which build and notification state this phone has.
      if (!brandSession.current) void reportDeviceInfo();
    } catch (err) {
      if (mine !== seq.current) return; // superseded: neither its 401 nor its error is ours
      if (err instanceof ApiError && err.code === 'network') queryCache.setOffline(true);
      // Ruling 543: "replaced" is not "ended". The client has already asked the session to get
      // the lost switch answered again (`recover` below); the outcome of that decides.
      if (err instanceof ApiError && err.status === 401) {
        if (err.code !== SESSION_ROTATED && unsureSwitch() === null) signedOut();
      }
      // Block-gaps ruling: opened on saved copies, still offline, and the last contact is now past
      // 48 hours: drop to the "connect" screen (the copies stay encrypted on disk, unshown).
      else if (
        signedInRef.current &&
        err instanceof ApiError &&
        err.code === 'network' &&
        offlineExpired(queryCache.lastContactAt(), Date.now())
      )
        setState({ status: 'needs_online' });
      // Not a 401: the session may be fine, so do not send them to the login screen for it.
      else if (!signedInRef.current) {
        // Ruling 396: no connection, but this session's saved copy of who is signed in: open
        // the app on the saved copies (the offline bar says so). Never on another session's.
        const saved = err instanceof ApiError && err.code === 'network' ? savedMe() : null;
        fromSaved.current = saved !== null;
        if (saved && boot.current) recordUsage('session_resume');
        boot.current = false;
        const offlineNoCopy = err instanceof ApiError && err.code === 'network';
        setState(
          saved
            ? { status: 'signed_in', me: saved }
            : err instanceof ApiError && err.code === 'rate_limited'
              ? { status: 'busy', retryAfter: busyWait(err.details?.retryAfterSeconds) }
              : // Offline and no saved copy may be shown (none, or past 48 h): ask for a connection.
                offlineNoCopy
                ? { status: 'needs_online' }
                : { status: 'unreachable' },
        );
      }
    }
  }, [signedOut]);

  const logout = useCallback(async () => {
    // Security review L5: the phone is wiped and signed out even when the server cannot be reached.
    const out = await logoutCall();
    if (out) {
      // Plan 15 (Ruling 319): a tapped notice waits through a sign-in (a cold start without a
      // session, or an expired one), but never outlives a log out.
      clearPendingNotice();
      signedOut();
      void setAppBadge(0); // Ruling 458: the app icon count goes with the session
      void forgetPushOnPhone(); // Ruling 541: even an offline log out stops pushes to this phone
    }
    return out;
  }, [signedOut]);

  /** The old firm's tree and everything it held go, at once (a switch, or a switch recovered). */
  const drop = useCallback(() => {
    earlyMe.clear();
    // Ruling 396: the old firm's saved copies go with its tree (Ruling 398: and its events).
    usage.wipe();
    void wipeOffline();
    deliveryDraft.clear(); // Ruling 402: the delivery choice (memory) goes too
    closeAdded(); // an "Added to cart" sheet of the old firm must not show over the new firm's cart
    // A `/me` read of the old firm still on its way is dropped when it answers (`seq`).
    seq.current += 1;
    // Not signed in until `/me` answers for the new firm; a failed read then shows
    // "could not be reached" instead of the old firm's screens.
    signedInRef.current = false;
    setState({ status: 'loading' });
    setEpoch((e) => e + 1);
  }, []);

  /**
   * One switch at a time: a second one waits for the first (a push tap for a third store while a
   * switch is running is then not lost; it runs from the new store). Home's own guard stops a
   * double tap from asking for the same switch twice.
   */
  const switching = useRef<Promise<unknown>>(Promise.resolve());
  const switchFirm = useCallback(
    (firmId: string) => {
      const run = switching.current.then(() => openFirm(firmId, { drop, reload }));
      switching.current = run.catch(() => undefined);
      return run;
    },
    [drop, reload],
  );

  /**
   * Ruling 543: the server says the bearer this phone holds was replaced by a firm switch, and
   * the phone never got the new one (the switch's answer was lost, or the app was asleep). Ask
   * that switch again; when it answers, the phone lands on the firm it had switched to, signed
   * in. Only when the server says the session is really over is the person signed out.
   */
  const recovering = useRef(false);
  const recover = useCallback(async () => {
    if (recovering.current) return;
    recovering.current = true;
    try {
      const known =
        firmIds.current.length > 0 ? firmIds.current : (savedMe()?.firms ?? []).map((f) => f.id);
      const out = await reopenSwitchedFirm(known, { drop, reload });
      if (out === 'ended') {
        await tokenStore.clear().catch(() => undefined);
        signedOut();
      }
    } finally {
      recovering.current = false;
    }
  }, [drop, reload, signedOut]);

  // Ruling 398: send usage events while signed in (every 30 s, once online, when the app goes
  // to the background); back after 30 minutes in the background is a session resumed.
  const signedIn = state.status === 'signed_in';
  useEffect(() => {
    if (!signedIn) return;
    const stop = startUsageFlush();
    let awayAt: number | null = null;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') {
        awayAt = Date.now();
        if (!queryCache.getStatus().offline) void usage.flush();
      } else if (st === 'active') {
        if (awayAt !== null && Date.now() - awayAt >= 30 * 60_000) recordUsage('session_resume');
        awayAt = null;
        if (pushOfferedRef.current && !brandSession.current) void resyncPushOnForeground();
        if (!brandSession.current) void reportDeviceInfo(); // throttled: not twice in 30 minutes
        // Block-gaps ruling: back in the foreground with no contact for 5 minutes: ask `/me`
        // again. A blocked person gets a 401 there, which wipes the phone.
        if (recheckDue(queryCache.lastContactAt(), Date.now())) void reload();
      }
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [signedIn, reload]);

  useEffect(() => {
    setOnUnauthenticated(() => {
      if (signedInRef.current) signedOut();
    });
    setOnSessionRotated(() => void recover());
    // Bug hunt M1: the keychain could not be read when `/me` was due (a locked phone): ask again
    // when the app is in front, where it can be.
    const unlocked = AppState.addEventListener('change', (st) => {
      if (st === 'active' && keychainWait.current) void reload();
    });
    // Security review L5: an approved deletion wipes the phone at once (copies, both tokens).
    setOnErased(() => {
      clearPendingNotice();
      void setAppBadge(0);
      void forgetErasedLogin();
    });
    clearPdfs(); // anything an earlier run left behind
    // Ruling 396: the saved copies first (they open only for this session), then `/me`.
    void queryCache.hydrate().finally(() => void reload());
    // Opened offline on the saved copy: once any read gets through, ask `/me` again.
    const off = queryCache.subscribeStatus(() => {
      if (fromSaved.current && !queryCache.getStatus().offline) {
        fromSaved.current = false;
        void reload();
      }
    });
    return () => {
      off();
      unlocked.remove();
      setOnSessionRotated(null);
      setOnUnauthenticated(null);
      setOnErased(null);
    };
  }, [reload, signedOut, recover]);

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
