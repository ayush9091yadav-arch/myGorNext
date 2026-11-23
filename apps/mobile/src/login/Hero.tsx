import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderHandlers,
} from 'react-native';
import { nextSlide, SLIDE_ASPECT } from '@mygronext/shared';
import { fontFamily, ink, TARGET } from '../theme';
import { dragFactor, shownSlide, slideAutoDelay, swipeResult } from './logic';
import { easeOutExpo } from './motion';
import { BUNDLED_SLIDES, slideKey, useLoginSlides, type Slide } from './slides';

/**
 * The number step's visual (Ruling 392): real catalogue photos and real myGroNext screens in a
 * box of the pictures' ratio (1080 x 900, so nothing jumps while one loads), the headline as
 * real text under it, and dots. It moves on every 4 s; a finger on it pauses it, the app in the
 * background stops it, and with Reduce Motion it never moves by itself. Swipe (the slide
 * follows at 0.6x, 0.25x past either end) or tap a dot. `frame` comes from loginLayout().
 */
export function Hero({ reduced, frame }: { reduced: boolean; frame: number }) {
  const slides = useLoginSlides();
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [away, setAway] = useState(AppState.currentState !== 'active');
  /** Served pictures that failed to load (12c M2): their position shows the bundled slide. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const x = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const state = useRef({ index: 0, count: slides.length, reduced, width: 0 });
  state.current = { ...state.current, index, count: slides.length, reduced };

  useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [slides.length, index]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setAway(s !== 'active'));
    return () => sub.remove();
  }, []);

  const go = (next: number, from: number) => {
    const dir = next > from ? 1 : -1;
    setIndex(next);
    if (state.current.reduced) {
      x.setValue(0);
      opacity.setValue(1);
      return;
    }
    x.setValue(32 * dir);
    opacity.setValue(0);
    Animated.parallel([
      Animated.timing(x, { toValue: 0, duration: 500, easing: easeOutExpo, useNativeDriver: true }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 400,
        easing: easeOutExpo,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const delay = slideAutoDelay({ count: slides.length, reduced, paused: held, hidden: away });
  useEffect(() => {
    if (delay === null) return;
    const id = setTimeout(() => {
      const { index: i, count } = state.current;
      go(nextSlide(Math.min(i, count - 1), count), -1);
    }, delay);
    return () => clearTimeout(id);
    // `go` reads the live state; the timer restarts on every slide change.
  }, [delay, index]);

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
          const { index: i, count, width } = state.current;
          const next = swipeResult(g.dx, width, i, count);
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

  const at = Math.min(index, slides.length - 1);
  const served = slides[at];
  const current = served && shownSlide(served, at, failed, BUNDLED_SLIDES, slideKey);
  if (!current) return null;
  return (
    <HeroView
      slide={current}
      index={at}
      count={slides.length}
      frame={frame}
      panHandlers={pan.panHandlers}
      x={x}
      opacity={opacity}
      onHold={setHeld}
      onWidth={(w) => {
        state.current.width = w;
      }}
      onDot={(i) => i !== at && go(i, at)}
      onError={() => {
        const k = slideKey(current);
        if (k !== null) setFailed((f) => (f.has(k) ? f : new Set(f).add(k)));
      }}
    />
  );
}

interface ViewProps {
  slide: Slide;
  index: number;
  count: number;
  /** The picture box's height in points; its width is frame x 1.2. */
  frame: number;
  panHandlers?: GestureResponderHandlers;
  x?: Animated.Value;
  opacity?: Animated.Value;
  onHold?(held: boolean): void;
  onWidth?(w: number): void;
  onDot(i: number): void;
  onError?(): void;
}

/** The band as drawn (no state, so a test can read it): fixed box, headline text, dots. */
export function HeroView({
  slide,
  index,
  count,
  frame,
  panHandlers,
  x,
  opacity,
  onHold,
  onWidth,
  onDot,
  onError,
}: ViewProps) {
  const width = Math.round(frame * SLIDE_ASPECT);
  return (
    <View style={s.band}>
      <View
        {...panHandlers}
        onTouchStart={() => onHold?.(true)}
        onTouchEnd={() => onHold?.(false)}
        onTouchCancel={() => onHold?.(false)}
        onLayout={(e) => onWidth?.(e.nativeEvent.layout.width)}
        style={[s.frame, { width, height: frame }]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={slide.alt}
        accessibilityValue={{ text: `Slide ${index + 1} of ${count}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const next = e.nativeEvent.actionName === 'increment' ? index + 1 : index - 1;
          if (next >= 0 && next < count) onDot(next);
        }}
      >
        <Animated.View
          style={[s.fill, x && opacity ? { opacity, transform: [{ translateX: x }] } : null]}
        >
          <Image
            source={slide.source}
            style={s.picture}
            resizeMode="contain"
            onError={onError}
            accessibilityIgnoresInvertColors
          />
        </Animated.View>
      </View>
      {/* The headline is real text (sharp, translatable); the box above already says it. */}
      <Text
        style={s.head}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {slide.alt}
      </Text>
      {count > 1 && (
        <View style={s.dots}>
          {Array.from({ length: count }, (_, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`Slide ${i + 1} of ${count}`}
              accessibilityState={{ selected: i === index }}
              onPress={() => onDot(i)}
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
  band: { alignItems: 'center' },
  frame: { borderRadius: 16, overflow: 'hidden', backgroundColor: '#F5F5F5' },
  fill: { flex: 1 },
  picture: { width: '100%', height: '100%' },
  head: {
    marginTop: 10,
    height: 24,
    fontFamily: fontFamily.semibold,
    fontSize: 17,
    lineHeight: 24,
    letterSpacing: -0.2,
    color: ink.ink,
    textAlign: 'center',
  },
  dots: { flexDirection: 'row', alignItems: 'center', height: 24, marginTop: 2 },
  // 44pt targets that overhang the 24pt row, as on the web.
  dotHit: {
    width: TARGET,
    height: TARGET,
    marginVertical: -10,
    marginHorizontal: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#CFCFCF' },
  // The current dot is stretched into an amber pill (scaleX 2.6), as on the web.
  dotOn: { backgroundColor: '#F8A90D', transform: [{ scaleX: 2.6 }] },
});
