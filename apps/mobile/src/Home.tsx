import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Me } from '@mygronext/shared';
import { PORTAL_ORIGIN } from './api/client';
import { Bar } from './login/Bar';
import { Button, Lede, LinkButton, Msg, Title } from './login/ui';
import { useSession } from './session';
import { fontFamily, light } from './theme';

/**
 * The signed-in placeholder until the home-screen task: the firm, a visible Log out, and the
 * device list, which is web-only in the pilot (cut list), so the app opens it in the browser.
 */
export function Home({ me }: { me: Me }) {
  const insets = useSafeAreaInsets();
  const { logout } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const doLogout = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const out = await logout();
    if (!out) {
      setError('You were not logged out. Try again.');
      setBusy(false);
    }
  };

  return (
    <View style={s.screen}>
      <Bar />
      <ScrollView
        contentContainerStyle={[
          s.body,
          {
            paddingLeft: 20 + insets.left,
            paddingRight: 20 + insets.right,
            paddingBottom: 24 + insets.bottom,
          },
        ]}
      >
        <Title>{me.firm.name}</Title>
        <Lede>Signed in as {me.displayName}.</Lede>
        {me.newDevice && (
          <View style={s.banner} accessibilityRole="alert">
            <Text style={s.bannerText}>
              New login on <Text style={s.bold}>{me.newDevice.label}</Text>. If it was not you, log
              it out from Your devices.
            </Text>
          </View>
        )}
        <LinkButton
          role="link"
          label="Your devices (opens the partner portal)"
          onPress={() => void Linking.openURL(`${PORTAL_ORIGIN}/#devices`)}
        />
        <Msg text={error} bad />
        <Button kind="act" label="Log out" busy={busy} onPress={() => void doLogout()} />
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: light.bg },
  body: { paddingTop: 24 },
  banner: {
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: light.noteEdge,
    backgroundColor: light.noteBg,
    marginBottom: 12,
  },
  bannerText: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21, color: light.text },
  bold: { fontFamily: fontFamily.semibold },
});
