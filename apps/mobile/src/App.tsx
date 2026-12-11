import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { gestureRoot } from './native/optional';
import { setOnNetwork, setOnUpgradeRequired } from './api/client';
import { Home } from './Home';
import { BrandHome } from './brand/BrandHome';
import { setBrandView } from './brand/brandView';
import { LoginScreen } from './login/LoginScreen';
import { Button } from './login/ui';
import { UpgradeScreen } from './security/UpgradeScreen';
import { BusyScreen } from './security/BusyScreen';
import { BootScreen } from './security/BootScreen';
import { releaseSplash } from './security/splash';
import {
  applyUpdate,
  fetchNewer,
  mayApplyNow,
  returnMoment,
  type UpdateMoment,
} from './security/start-update';
import { orderingBusy } from './ordering/busy';
import { queryCache } from './offline/cache';
import { diskVault } from './offline/disk';
import { CONNECT_TO_CONTINUE } from './offline/freshness';
import { SessionProvider, useSession } from './session';
import { shortcutInbox } from './shortcuts';
import { setPendingNotice } from './push/pending';

import { appPush, pushCapable } from './push/push';
import { startTapFeed } from './push/tap-feed';
import { fontFamily, ink } from './theme';
import { WideFrame } from './ui/WideFrame';

// Ruling 396: the saved copies live in one encrypted file (attached before the session reads it).
queryCache.setStorage(diskVault);
// Any answer from the server means online; a call that could not reach it means offline.
setOnNetwork((reached) => queryCache.setOffline(!reached));

function Root() {
  const { state, epoch, reload } = useSession();
  // Plan 15 (Ruling 326): a tapped push (now, or the one that started the app) waits in memory
  // until a signed-in screen opens it. Only in a build that can do push.
  useEffect(() => {
    if (!pushCapable()) return;
    return startTapFeed(
      appPush,
      (cb) => {
        const sub = AppState.addEventListener('change', (st) => st === 'active' && cb());
        return () => sub.remove();
      },
      setPendingNotice,
    );
  }, []);
  // Ruling 542 (amended): never wait for an update; restart into a downloaded one at a safe moment.
  const updateReady = useRef(false);
  const status = useRef(state.status);
  const tryApply = (moment: UpdateMoment) => {
    if (updateReady.current && mayApplyNow(moment)) void applyUpdate();
  };
  useEffect(() => {
    void fetchNewer().then((ok) => {
      updateReady.current = ok;
      if (status.current === 'loading') tryApply('booting');
    });
    let awaySince: number | null = null;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') awaySince ??= Date.now();
      else if (st === 'active' && awaySince !== null) {
        const awayMs = Date.now() - awaySince;
        awaySince = null;
        const m = returnMoment(awayMs, status.current === 'signed_out');
        tryApply(m === 'came_back' && orderingBusy() ? 'in_use' : m);
      }
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (status.current === 'signed_out' && state.status === 'signed_in') tryApply('just_signed_in');
    status.current = state.status;
  }, [state.status]);
  const [fontsLoaded] = useFonts({
    [fontFamily.regular]: Inter_400Regular,
    [fontFamily.medium]: Inter_500Medium,
    [fontFamily.semibold]: Inter_600SemiBold,
    [fontFamily.bold]: Inter_700Bold,
  });
  // The native start-up screen comes down once there is a real screen to show (or after
  // SPLASH_MAX_MS on its own; the BootScreen below then looks the same and adds a spinner).
  const ready = fontsLoaded && state.status !== 'loading';
  useEffect(() => {
    if (ready) releaseSplash();
  }, [ready]);
  if (!fontsLoaded || state.status === 'loading') return <BootScreen />;
  if (state.status === 'busy')
    return <BusyScreen seconds={state.retryAfter} onRetry={() => void reload()} />;
  if (state.status === 'unreachable')
    return (
      <View style={s.boot}>
        <Text style={s.bootText}>myGroNext could not be reached. Check your connection.</Text>
        <Button label="Try again" onPress={() => void reload()} />
      </View>
    );
  if (state.status === 'needs_online')
    return (
      <View style={s.boot}>
        <Text style={s.bootText}>{CONNECT_TO_CONTINUE}</Text>
        <Button label="Try again" onPress={() => void reload()} />
      </View>
    );
  // `epoch` remounts each tree after a sign-out, so nothing from the last session survives.
  if (state.status === 'signed_out') {
    setBrandView(null);
    return <LoginScreen key={epoch} onSignedIn={() => void reload()} />;
  }
  // Owner 08-12-2026: a brand login gets its own small app (its brands' products only); set
  // before any screen reads, so a store read is never asked.
  const brand = state.me.brandView ?? null;
  setBrandView(brand);
  if (brand !== null) return <BrandHome key={`${epoch}-brand`} me={state.me} view={brand} />;
  return <Home key={`${epoch}-${state.me.firm.id}`} me={state.me} />;
}

/**
 * `shortcutUrl`: the deep link of an iOS quick action that cold-started the app (SceneDelegate,
 * plugins/app-shortcuts.ts); absent otherwise.
 */
export default function App({ shortcutUrl }: { shortcutUrl?: string }) {
  // App shortcuts (owner 23-11-2026): every way a quick action arrives goes into the inbox; the
  // signed-in Home opens it, so one that came while signed out opens after sign-in.
  useEffect(() => {
    shortcutInbox.put(shortcutUrl);
    Linking.getInitialURL()
      .then((u) => shortcutInbox.put(u))
      .catch(() => undefined);
    const link = Linking.addEventListener('url', (e) => shortcutInbox.put(e.url));
    return () => link.remove();
    // The launch prop is read once, at start.
  }, []);
  // Ruling 226: once the API says this app is too old, nothing else is shown until it is updated.
  const [upgrade, setUpgrade] = useState(false);
  useEffect(() => {
    setOnUpgradeRequired(() => {
      // The update screen replaces everything, the start-up screen too.
      releaseSplash();
      setUpgrade(true);
    });
    // Ruling 396: going to the background writes the saved copies now (not after the delay).
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') void queryCache.flush();
    });
    return () => {
      setOnUpgradeRequired(null);
      sub.remove();
    };
  }, []);
  // native feel wave 2: the gesture handler's root view where the build has it (for swipe rows and
  // a native stack later); an older build draws the app as before
  const GestureRoot = gestureRoot();
  const app = (
    <SafeAreaProvider>
      <WideFrame>
        {upgrade ? (
          <UpgradeScreen />
        ) : (
          <SessionProvider>
            <Root />
          </SessionProvider>
        )}
      </WideFrame>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
  return GestureRoot ? <GestureRoot style={s.root}>{app}</GestureRoot> : app;
}

const s = StyleSheet.create({
  root: { flex: 1 },
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: ink.white,
  },
  bootText: { fontFamily: fontFamily.regular, fontSize: 15, color: ink.ink2, textAlign: 'center' },
});
