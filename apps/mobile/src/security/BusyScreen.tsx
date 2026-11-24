import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { busyCountdown } from '@mygronext/shared';
import logo from '../../assets/brand/mygronext-lockup-light.png';
import { fontFamily, r, t, TARGET } from '../theme';

/**
 * Review P0 point 63: /me was refused as busy (429). The band and the logo stay, the words say
 * the server is busy (never "check the network": the phone is online), a countdown runs
 * to the next try and the yellow Try again asks at once.
 */
export function BusyScreen({ seconds, onRetry }: { seconds: number; onRetry: () => void }) {
  const insets = useSafeAreaInsets();
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    const id = setInterval(() => setLeft((n) => Math.max(n - 1, 0)), 1000);
    return () => clearInterval(id);
  }, [seconds]);
  useEffect(() => {
    if (left === 0) onRetry();
  }, [left, onRetry]);
  return (
    <View style={s.screen}>
      <View style={[s.band, { paddingTop: 10 + insets.top }]}>
        <Image
          source={logo}
          style={s.logo}
          accessible
          accessibilityRole="image"
          accessibilityLabel="myGroNext"
          resizeMode="contain"
        />
      </View>
      <View style={s.body}>
        <Text style={s.text} accessibilityRole="text" accessibilityLiveRegion="polite">
          {busyCountdown(left)}
        </Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={s.main}>
          <Text style={s.mainText}>Try again</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.floor },
  band: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  logo: { width: 132, height: 23 },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  text: {
    fontFamily: fontFamily.regular,
    fontSize: 16,
    lineHeight: 22,
    color: t.ink900,
    textAlign: 'center',
  },
  main: {
    minHeight: TARGET,
    minWidth: 160,
    paddingHorizontal: 20,
    borderRadius: r.pill,
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainText: { fontFamily: fontFamily.semibold, fontSize: 16, color: t.btnText },
});
