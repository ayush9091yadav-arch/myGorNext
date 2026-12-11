import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, View, type StyleProp, type ViewStyle } from 'react-native';
import { MOTION, easeOut, nativeDriver, useAnimatedValue, useReduceMotionSafe } from './motion';
import { usePresence } from './Sheet';

/**
 * Ruling 553: a toast (the store-switch "Now ordering for …", "Added to cart") arrives as Sonner's
 * do on a phone: it rises 16 pt from the bottom edge while it fades in (300 ms, strong ease-out)
 * and leaves the same way, a little quicker (220 ms). Nothing waits for it and it never takes a
 * tap. Reduce Motion: a fade only (150 ms), no rise. Without a renderer (the node tests) it is
 * its children as they were.
 */
export function ToastIn({
  show: wanted = true,
  children,
  style,
  from = 'bottom',
  interactive = false,
}: {
  /** Always 'none': a toast never takes a touch (said here so a reader of the tree sees it). */
  pointerEvents?: 'none';
  show?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Native feel: an iOS banner comes down from the top; a snackbar rises from the bottom. */
  from?: 'top' | 'bottom';
  /** Native feel: a snackbar or banner with an action takes a tap on itself (not around it). */
  interactive?: boolean;
}) {
  const touch = interactive ? 'box-none' : 'none';
  const v = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  // inside a SheetPresence (the Added-to-cart toast): it plays its exit when taken away
  const presence = usePresence();
  const show = wanted && !(presence?.leaving ?? false);
  let kept: { current: ReactNode } | null = null;
  let gone: [boolean, (b: boolean) => void] | null = null;
  try {
    kept = useRef<ReactNode>(children);
    gone = useState(!show);
  } catch {
    kept = null;
  }
  if (show && kept) kept.current = children;
  try {
    useEffect(() => {
      if (!v || !gone) return;
      const setGone = gone[1];
      if (show) setGone(false);
      const a = Animated.timing(v, {
        toValue: show ? 1 : 0,
        duration: reduce ? 150 : show ? MOTION.toastInMs : MOTION.toastOutMs,
        easing: easeOut(),
        useNativeDriver: nativeDriver(),
      });
      a.start(({ finished }) => {
        if (finished && !show) {
          setGone(true);
          if (presence?.leaving) presence.done();
        }
      });
      return () => a.stop();
    }, [show]);
  } catch {
    // no renderer
  }
  if (!v || !kept || !gone)
    return show ? (
      <View style={style} pointerEvents={touch}>
        {children}
      </View>
    ) : null;
  if (!show && gone[0]) return null;
  const rise = reduce
    ? []
    : [
        {
          translateY: v.interpolate({
            inputRange: [0, 1],
            outputRange: [from === 'top' ? -MOTION.toastRise : MOTION.toastRise, 0],
          }),
        },
      ];
  return (
    <Animated.View pointerEvents={touch} style={[style, { opacity: v, transform: rise }]}>
      {show ? children : kept.current}
    </Animated.View>
  );
}
