import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  MOTION,
  easeOut,
  nativeDriver,
  reduceMotionNow,
  useAnimatedValue,
  useReduceMotionSafe,
} from './motion';

/**
 * Ruling 553 (review idea 3): a progress bar's fill grows from where it was to where it is now
 * (from empty when it first shows), so the bar explains the progress instead of just showing it.
 * A scheme bar is seen now and then, never in a tight loop (Emil Kowalski's frequency rule), and
 * nothing waits for it. Reduce Motion: the fill is simply at its value. Without a renderer (the
 * node tests) it is the plain View with its % width, as before.
 */
export function BarFill({
  fraction,
  style,
}: {
  /** 0 to 1. */
  fraction: number;
  style?: StyleProp<ViewStyle>;
}) {
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const v = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  try {
    useEffect(() => {
      if (!v) return;
      if (reduce || reduceMotionNow()) {
        v.setValue(f);
        return;
      }
      // width is a layout value: React Native animates it in JS (a 6 pt bar, cheap)
      const a = Animated.timing(v, {
        toValue: f,
        duration: MOTION.fillMs,
        easing: easeOut(),
        useNativeDriver: false,
      });
      a.start();
      return () => a.stop();
    }, [v, f, reduce]);
  } catch {
    // no renderer
  }
  if (!v) return <View style={[style, { width: `${f * 100}%` }]} />;
  const width = v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return <Animated.View style={[style, { width }]} />;
}

/**
 * Ruling 553 (review idea 2): a button's words that change after a tap ("Add to cart" → "Adding…"
 * → "Added ✓") cross-fade in place, rising 3 pt, in 150 ms; the button keeps its size and acts at
 * once. Keyed by `swap`: only a change of words moves. Reduce Motion: they simply change.
 */
export function SwapIn({ swap, children }: { swap: string; children: ReactNode }) {
  const v = useAnimatedValue(1);
  const reduce = useReduceMotionSafe();
  let first: { current: boolean } | null = null;
  try {
    first = useRef(true);
    useEffect(() => {
      if (!v || !first) return;
      if (first.current) {
        first.current = false;
        return;
      }
      if (reduce || reduceMotionNow()) return;
      v.setValue(0);
      const a = Animated.timing(v, {
        toValue: 1,
        duration: MOTION.swapMs,
        easing: easeOut(),
        useNativeDriver: nativeDriver(),
      });
      a.start();
      return () => {
        a.stop();
        v.setValue(1);
      };
    }, [swap]);
  } catch {
    // no renderer
  }
  if (!v) return <>{children}</>;
  const translateY = v.interpolate({ inputRange: [0, 1], outputRange: [3, 0] });
  return (
    <Animated.View style={{ opacity: v, transform: reduce ? [] : [{ translateY }] }}>
      {children}
    </Animated.View>
  );
}
