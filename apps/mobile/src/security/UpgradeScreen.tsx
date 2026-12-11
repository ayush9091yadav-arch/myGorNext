import { Image, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { fontFamily, r, t, TARGET } from '../theme';
import { useCallUrl } from '../contact';
import { pressedFx } from '../ui/ds';

/** The app's store page, or null when this build does not know it (Ruling 226). */
export function storeLink(
  os: string,
  androidPackage: string | undefined,
  iosAppStoreId: unknown,
): { label: string; url: string } | null {
  if (os === 'android' && androidPackage)
    return { label: 'Open Play Store', url: `market://details?id=${androidPackage}` };
  if (os === 'ios' && typeof iosAppStoreId === 'string' && /^\d{6,12}$/.test(iosAppStoreId))
    return { label: 'Open App Store', url: `itms-apps://apps.apple.com/app/id${iosAppStoreId}` };
  return null;
}

export const UPGRADE_TITLE = 'Update myGroNext';
export const UPGRADE_TEXT =
  'This version of the app is no longer supported. Update it to keep using myGroNext.';

/**
 * Shown in place of the whole app when the API answers 426 app_upgrade_required (Ruling 226):
 * the store button (when this build knows the store page) and Call GroNext. The session is kept
 * for after the update.
 */
export function UpgradeScreen() {
  const callUrl = useCallUrl();
  const insets = useSafeAreaInsets();
  const link = storeLink(
    Platform.OS,
    Constants.expoConfig?.android?.package,
    Constants.expoConfig?.extra?.['iosAppStoreId'],
  );
  return (
    <View style={[s.screen, { paddingTop: 48 + insets.top, paddingBottom: 24 + insets.bottom }]}>
      <Image
        source={logo}
        style={s.logo}
        accessible
        accessibilityRole="image"
        accessibilityLabel="myGroNext"
        resizeMode="contain"
      />
      <Text style={s.title} accessibilityRole="header">
        {UPGRADE_TITLE}
      </Text>
      <Text style={s.text}>{UPGRADE_TEXT}</Text>
      {link !== null && (
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(link.url)}
          style={({ pressed }) => [s.main, pressed && pressedFx]}
        >
          <Text style={s.mainText}>{link.label}</Text>
        </Pressable>
      )}
      {callUrl && (
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(callUrl)}
          style={({ pressed }) => [s.quiet, pressed && pressedFx]}
        >
          <Text style={s.quietText}>Call GroNext</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, gap: 16, backgroundColor: t.surface },
  logo: { height: 28, width: 158, marginBottom: 16 },
  title: { fontFamily: fontFamily.bold, fontSize: 22, color: t.ink900 },
  text: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 23, color: t.ink700 },
  main: {
    minHeight: TARGET,
    marginTop: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    backgroundColor: t.btnPrimary,
  },
  mainText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
  quiet: {
    minHeight: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.line300,
  },
  quietText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.ink900 },
});
