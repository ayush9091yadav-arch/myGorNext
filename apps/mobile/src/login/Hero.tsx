import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Linking,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { callUrl } from '@mygronext/shared';
import logoOnDark from '../../assets/gronext-logo-on-dark.png';
import { fontFamily, ink, TARGET } from '../theme';
import { dragFactor, swipeResult } from './logic';
import { easeOutExpo } from './motion';
import { useLoginSlides } from './slides';

/**
 * The number step's hero on phones (direction F): black ground with a yellow glow, the
 * white-text logo, a Help pill that calls GroNext, and the slides. No auto-rotate: the partner
 * swipes (the slide follows at 0.6x, 0.25x past either end) or taps a dot. A new slide enters
 * 48pt from the side and fades in (native driver); with reduced motion it just changes.
 */
export function Hero({ reduced }: { reduced: boolean }) {
  const insets = useSafeAreaInsets();
  const slides = useLoginSlides();
  const [index, setIndex] = useState(0);
  const width = useRef(0);
  const x = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const state = useRef({ index: 0, count: slides.length, reduced });
  state.current = { index, count: slides.length, reduced };

  useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [slides.length, index]);

  const go = (next: number, from: number) => {
    const dir = next > from ? 1 : -1;
    setIndex(next);
    if (state.current.reduced) {
      x.setValue(0);
      opacity.setValue(1);
      return;
    }
    x.setValue(48 * dir);
    opacity.setValue(0);
    Animated.parallel([
      Animated.timing(x, { toValue: 0, duration: 550, easing: easeOutExpo, useNativeDriver: true }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 450,
        easing: easeOutExpo,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_e, g) => {
          const { index: i, count } = state.current;
          x.setValue(g.dx * dragFactor(g.dx, i, count));
        },
        onPanResponderRelease: (_e, g) => {
          const { index: i, count } = state.current;
          const next = swipeResult(g.dx, width.current, i, count);
          if (next !== i) go(next, i);
          else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(x, { toValue: 0, useNativeDriver: true }).start();
        },
      }),
    // Created once; it reads the live index and count through `state`.
    [],
  );

  const current = slides[Math.min(index, slides.length - 1)];
  const headTop = Math.max(76, insets.top + 66);

  return (
    <View
      style={s.hero}
      onLayout={(e: LayoutChangeEvent) => {
        width.current = e.nativeEvent.layout.width;
      }}
    >
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="100%" rx="80%" ry="70%">
            <Stop offset="0" stopColor="#FECC00" stopOpacity={0.16} />
            <Stop offset="0.45" stopColor="#F7A70B" stopOpacity={0.05} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#glow)" />
      </Svg>

      <View
        style={[s.slides, { top: headTop - 20 }]}
        {...pan.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={current?.alt}
        accessibilityValue={{ text: `Slide ${index + 1} of ${slides.length}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const next = e.nativeEvent.actionName === 'increment' ? index + 1 : index - 1;
          if (next >= 0 && next < slides.length) go(next, index);
        }}
      >
        {current && (
          <Animated.View style={[s.slide, { opacity, transform: [{ translateX: x }] }]}>
            <Image
              source={current.source}
              style={s.picture}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
          </Animated.View>
        )}
        {/* Side edges fade to black (6%) so a short or wide hero shows no seam. */}
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
          <Defs>
            <LinearGradient id="edgeL" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#000" stopOpacity={1} />
              <Stop offset="1" stopColor="#000" stopOpacity={0} />
            </LinearGradient>
            <LinearGradient id="edgeR" x1="1" y1="0" x2="0" y2="0">
              <Stop offset="0" stopColor="#000" stopOpacity={1} />
              <Stop offset="1" stopColor="#000" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="6%" height="100%" fill="url(#edgeL)" />
          <Rect x="94%" y="0" width="6%" height="100%" fill="url(#edgeR)" />
        </Svg>
      </View>

      <Image
        source={logoOnDark}
        style={[s.logo, { top: Math.max(20, insets.top + 10), left: 20 + insets.left }]}
        resizeMode="contain"
        accessibilityLabel="GroNext"
      />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Help, call GroNext"
        onPress={() => void Linking.openURL(callUrl())}
        style={({ pressed }) => [
          s.pill,
          { top: Math.max(12, insets.top), right: 12 + insets.right },
          pressed && s.pillPressed,
        ]}
      >
        <Text style={s.pillText}>Help</Text>
      </Pressable>

      {slides.length > 1 && (
        <View style={s.dots}>
          {slides.map((sl, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`Slide ${i + 1} of ${slides.length}`}
              accessibilityState={{ selected: i === index }}
              onPress={() => i !== index && go(i, index)}
              style={s.dotHit}
            >
              <View style={[s.dot, i === index && s.dotOn]} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  hero: { flex: 1, backgroundColor: ink.heroBg, overflow: 'hidden' },
  slides: { position: 'absolute', left: 0, right: 0, bottom: 16 },
  slide: { flex: 1, justifyContent: 'flex-end' },
  picture: { width: '100%', height: '100%' },
  logo: { position: 'absolute', width: 112, height: 28 },
  pill: {
    position: 'absolute',
    minHeight: TARGET,
    borderRadius: 22,
    paddingHorizontal: 20,
    backgroundColor: ink.pill,
    justifyContent: 'center',
  },
  pillPressed: { backgroundColor: '#2A2A2A' },
  pillText: { fontFamily: fontFamily.semibold, fontSize: 15, color: ink.white },
  dots: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    flexDirection: 'row',
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.42)',
    paddingHorizontal: 4,
  },
  dotHit: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: 'rgba(255,255,255,0.55)' },
  dotOn: { width: 7 * 2.6, backgroundColor: ink.white },
});
