import { useEffect, type ReactNode } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { MOTION, easeOut, nativeDriver, useAnimatedValue, useReduceMotionSafe } from './motion';

/**
 * Ruling 553: a rare moment arrives in order (Emil Kowalski's choreography: the lead first, the
 * rest a little after, gaps that shrink, at most five steps, all within 300 ms). Only on screens
 * seen now and then (an order request sent, an empty list), never on a list opened every day.
 * Each part rises 8 pt while it fades in; it can be tapped from the first frame (nothing waits).
 * Reduce Motion: no rise and no delay, a 150 ms fade. Without a renderer (the node tests) it is
 * its children as they were.
 */
export function Enter({
  index = 0,
  children,
  style,
}: {
  /** Its place in the moment: 0 leads; 4 and later share the last delay. */
  index?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  try {
    useEffect(() => {
      if (!v) return;
      const at = MOTION.stagger[Math.min(index, MOTION.stagger.length - 1)] ?? 0;
      const a = Animated.timing(v, {
        toValue: 1,
        duration: reduce ? 150 : MOTION.staggerMs,
        delay: reduce ? 0 : at,
        easing: easeOut(),
        useNativeDriver: nativeDriver(),
      });
      a.start();
      return () => {
        a.stop();
        v.setValue(1);
      };
    }, []);
  } catch {
    // no renderer
  }
  if (!v) return <>{children}</>;
  const rise = reduce
    ? []
    : [
        {
          translateY: v.interpolate({
            inputRange: [0, 1],
            outputRange: [MOTION.staggerRise, 0],
          }),
        },
      ];
  return <Animated.View style={[style, { opacity: v, transform: rise }]}>{children}</Animated.View>;
}

/**
 * A success mark that lands (an order request sent): from 0.9, never from nothing, on a soft
 * spring (damping ratio about 0.74: one small settle, no wobble; Emil Kowalski's bounce 0.1-0.3). Reduce Motion: a fade. Without a renderer it is its children.
 */
export function PopIn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const v = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  try {
    useEffect(() => {
      if (!v) return;
      const a = reduce
        ? Animated.timing(v, {
            toValue: 1,
            duration: 150,
            easing: easeOut(),
            useNativeDriver: nativeDriver(),
          })
        : Animated.spring(v, {
            toValue: 1,
            stiffness: 260,
            damping: 24,
            mass: 1,
            useNativeDriver: nativeDriver(),
          });
      a.start();
      return () => {
        a.stop();
        v.setValue(1);
      };
    }, []);
  } catch {
    // no renderer
  }
  if (!v) return <>{children}</>;
  const opacity = v.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, 1, 1],
    extrapolate: 'clamp',
  });
  const scale = reduce ? 1 : v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] });
  return (
    <Animated.View style={[style, { opacity, transform: [{ scale }] }]}>{children}</Animated.View>
  );
}
