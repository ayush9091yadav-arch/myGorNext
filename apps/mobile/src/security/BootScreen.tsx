import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import mark from '../../assets/brand/splash-icon.png';
import { ink } from '../theme';

/** How long the app may take before the small spinner shows (a fast phone never sees it). */
export const BOOT_SPINNER_DELAY_MS = 700;

/** The size of the art, the same as the native start-up screen's (app.config.ts SPLASH). */
export const BOOT_MARK_SIZE = 288;

/**
 * Owner 07-12-2026 ("the first loading screen in old android phone"), then the native start-up
 * screen of 1.1.0: while the fonts load and the session is read, the app shows the full myGroNext
 * logo (amber "my" + the GroNext wordmark, owner 09-12-2026) on white, centred. It is the same picture, size and place as the native start-up
 * screen (expo-splash-screen, app.config.ts), which normally stays up until the app is ready;
 * this screen is what follows it on a slow start, so the two read as one. No text: the fonts
 * are not loaded yet. The spinner comes after BOOT_SPINNER_DELAY_MS, under the logo, and is
 * placed absolutely so the logo never moves.
 */
export function BootScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), BOOT_SPINNER_DELAY_MS);
    return () => clearTimeout(id);
  }, []);
  return (
    <View
      style={s.screen}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Opening myGroNext"
    >
      <View style={s.mark}>
        <Image source={mark} style={s.logo} resizeMode="contain" />
        <View style={s.spinner}>{slow && <ActivityIndicator color={ink.ink2} />}</View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.white,
  },
  // exactly the native start-up screen: the square art at 288 pt, in the middle of the window
  mark: { width: BOOT_MARK_SIZE, height: BOOT_MARK_SIZE },
  logo: { width: BOOT_MARK_SIZE, height: BOOT_MARK_SIZE },
  // in the art's empty space under the logo (about 15 pt below the middle), out of the layout,
  // so the logo does not move
  spinner: {
    position: 'absolute',
    top: BOOT_MARK_SIZE / 2 + 40,
    left: 0,
    right: 0,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
