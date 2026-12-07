import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { ink } from '../theme';

/** How long the app may take before the small spinner shows (a fast phone never sees it). */
export const BOOT_SPINNER_DELAY_MS = 700;

/**
 * Owner 07-12-2026 ("the first loading screen in old android phone"): while the fonts load and
 * the session is read, the app shows the myGroNext logo on white, centred, instead of a bare
 * grey spinner on a blank page. White matches the window an older Android shows before the
 * app starts, so the start reads as one screen. No text: the fonts are not loaded yet. The
 * spinner only comes after BOOT_SPINNER_DELAY_MS, under the logo.
 */
export function BootScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), BOOT_SPINNER_DELAY_MS);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={s.screen} accessible accessibilityRole="progressbar" accessibilityLabel="Opening myGroNext">
      <Image source={logo} style={s.logo} resizeMode="contain" />
      <View style={s.spinner}>{slow && <ActivityIndicator color={ink.ink2} />}</View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: ink.white,
  },
  // the lockup art is 420 x 74 at @3x: 160 pt wide keeps it sharp on a 2.6x Android screen
  logo: { width: 160, height: 28 },
  // a fixed slot, so the logo does not move when the spinner appears
  spinner: { height: 28, marginTop: 28, justifyContent: 'center' },
});
