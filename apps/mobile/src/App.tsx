import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setOnNetwork, setOnUpgradeRequired } from './api/client';
import { Home } from './Home';
import { LoginScreen } from './login/LoginScreen';
import { Button } from './login/ui';
import { UpgradeScreen } from './security/UpgradeScreen';
import { queryCache } from './offline/cache';
import { diskVault } from './offline/disk';
import { SessionProvider, useSession } from './session';
import { fontFamily, ink } from './theme';

// Ruling 396: the saved copies live in one encrypted file (attached before the session reads it).
queryCache.setStorage(diskVault);
// Any answer from the server means online; a call that could not reach it means offline.
setOnNetwork((reached) => queryCache.setOffline(!reached));

function Root() {
  const { state, epoch, reload } = useSession();
  const [fontsLoaded] = useFonts({
    [fontFamily.regular]: Inter_400Regular,
    [fontFamily.medium]: Inter_500Medium,
    [fontFamily.semibold]: Inter_600SemiBold,
    [fontFamily.bold]: Inter_700Bold,
  });
  if (!fontsLoaded || state.status === 'loading')
    return (
      <View style={s.boot}>
        <ActivityIndicator color={ink.ink} />
      </View>
    );
  if (state.status === 'unreachable')
    return (
      <View style={s.boot}>
        <Text style={s.bootText}>
          The partner portal could not be reached. Check your connection.
        </Text>
        <Button label="Try again" onPress={() => void reload()} />
      </View>
    );
  // `epoch` remounts each tree after a sign-out, so nothing from the last session survives.
  if (state.status === 'signed_out')
    return <LoginScreen key={epoch} onSignedIn={() => void reload()} />;
  return <Home key={`${epoch}-${state.me.firm.id}`} me={state.me} />;
}

export default function App() {
  // Ruling 226: once the API says this app is too old, nothing else is shown until it is updated.
  const [upgrade, setUpgrade] = useState(false);
  useEffect(() => {
    setOnUpgradeRequired(() => setUpgrade(true));
    // Ruling 396: going to the background writes the saved copies now (not after the delay).
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') void queryCache.flush();
    });
    return () => {
      setOnUpgradeRequired(null);
      sub.remove();
    };
  }, []);
  return (
    <SafeAreaProvider>
      {upgrade ? (
        <UpgradeScreen />
      ) : (
        <SessionProvider>
          <Root />
        </SessionProvider>
      )}
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: ink.white,
  },
  bootText: { fontFamily: fontFamily.regular, fontSize: 15, color: ink.ink2, textAlign: 'center' },
});
