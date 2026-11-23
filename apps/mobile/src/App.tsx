import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setOnUpgradeRequired } from './api/client';
import { Home } from './Home';
import { LoginScreen } from './login/LoginScreen';
import { Button } from './login/ui';
import { UpgradeScreen } from './security/UpgradeScreen';
import { SessionProvider, useSession } from './session';
import { setPendingNotice } from './push/pending';
import { appPush, pushCapable } from './push/push';
import { fontFamily, ink } from './theme';

function Root() {
  const { state, epoch, reload } = useSession();
  // Plan 15 (Ruling 326): a tapped push (now, or the one that started the app) waits in memory
  // until a signed-in screen opens it. Only in a build that can do push.
  useEffect(() => {
    if (!pushCapable()) return;
    void appPush.initialTap().then(
      (d) => d !== null && setPendingNotice(d),
      () => undefined,
    );
    return appPush.onTap(setPendingNotice);
  }, []);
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
    return () => setOnUpgradeRequired(null);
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
