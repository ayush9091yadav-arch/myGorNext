import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { EASE_OUT_EXPO } from '../theme';

/** Reduce Motion (iOS) / Remove animations (Android), followed live. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => live && setReduced(v));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

export const easeOutExpo = Easing.bezier(...EASE_OUT_EXPO);

/**
 * A step's entrance: rises 12pt and fades in over 0.55 s (native driver). With reduced motion
 * it simply appears.
 */
export function useEntrance(reduced: boolean): {
  opacity: Animated.Value;
  translateY: Animated.Value;
} {
  const opacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reduced ? 0 : 12)).current;
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 550,
        easing: easeOutExpo,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 550,
        easing: easeOutExpo,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, translateY, reduced]);
  return { opacity, translateY };
}

/** The wrong-code shake: 0.36 s, native driver; nothing with reduced motion. */
export function shake(v: Animated.Value, reduced: boolean): void {
  if (reduced) return;
  const step = (to: number) =>
    Animated.timing(v, { toValue: to, duration: 60, easing: Easing.linear, useNativeDriver: true });
  Animated.sequence([step(-8), step(8), step(-6), step(6), step(-2), step(0)]).start();
}
