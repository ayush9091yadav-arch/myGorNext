import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { t } from '../theme';
import {
  MOTION,
  easeOut,
  easeSheet,
  nativeDriver,
  reduceMotionNow,
  useAnimatedValue,
  useReduceMotionSafe,
} from './motion';

/**
 * Ruling 553: the bottom sheets move as one (Emil Kowalski's Vaul drawer, built on React Native's
 * own Animated and PanResponder, JS only):
 *
 * - the dim behind a sheet FADES in while the sheet slides up (before, React Native's
 *   `animationType="slide"` slid the grey scrim up with the sheet, a grey wall rising);
 * - the sheet comes up on the iOS / Vaul curve (`easeSheet`, 320 ms); nothing waits for it: the
 *   sheet's buttons work from the first frame;
 * - a tap outside or Back takes it down a little quicker (220 ms) and then closes it; the dim
 *   stops catching taps at once;
 * - it follows a finger 1:1 from its handle and head (the top 64 pt), pulled up it gives a little
 *   (rubber band), and let go it closes when dragged 40% of its height or flicked down
 *   (faster than 0.11 pt/ms), else it springs back;
 * - Reduce Motion: no slide and no spring, the sheet and its dim fade in 150 ms; a drag still
 *   follows the finger (the person moves it).
 *
 * `SheetModal` replaces `<Modal transparent animationType="slide">`; inside it, `SheetScrim`
 * replaces the full-screen dim View and `SheetPanel` the sheet's own View. `useSheetClose(fn)`
 * gives the animated close for a tap outside. Without a renderer (the node tests call screens as
 * plain functions) each is its plain View and the close is `fn` itself, so the trees and the tests
 * read as before.
 */

interface SheetMotion {
  /** The sheet's offset from its resting place (pt), 0 = open. */
  y: Animated.Value;
  /** 0 = gone, 1 = shown: the dim and (with Reduce Motion) the sheet's opacity. */
  shown: Animated.Value;
  reduce: boolean;
  /** The window's height: where the sheet waits below the screen. */
  far: number;
  closing: boolean;
  close: (then: () => void, velocity?: number) => void;
  setClosing: (v: boolean) => void;
}

const SheetCtx = createContext<SheetMotion | null>(null);

function useSafe<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** Where a sheet goes on release (pure, tested): 'close' past 40% or on a downward flick. */
export function sheetRelease(dy: number, vy: number, height: number): 'close' | 'back' {
  if (height <= 0) return 'back';
  if (dy > height * MOTION.sheetCloseShare) return 'close';
  if (vy > MOTION.sheetFlick && dy > 0) return 'close';
  return 'back';
}

/** Past the top, the sheet gives less the further it is pulled (Apple's rubber band, c 0.55). */
export function rubberBand(over: number, dim: number, c = 0.55): number {
  if (dim <= 0) return 0;
  return (over * dim * c) / (dim + c * Math.abs(over));
}

/** The modal around a bottom sheet: no slide of its own (the scrim fades, the panel slides). */
export function SheetModal({
  onRequestClose,
  children,
  visible = true,
}: {
  onRequestClose: () => void;
  children: ReactNode;
  visible?: boolean;
}) {
  const reduce = useReduceMotionSafe();
  const y = useAnimatedValue(0);
  const shown = useAnimatedValue(0);
  const { height } = useSafe(() => useWindowDimensions(), { height: 844, width: 390 } as {
    height: number;
    width: number;
  });
  const closingState = useSafe(() => useState(false), [false, () => undefined] as const);
  const [closing, setClosing] = closingState;
  const far = Math.max(height, 400);
  const started = useSafe(() => useRef(false), { current: false });
  if (y && shown && !started.current) {
    started.current = true;
    y.setValue(reduce ? 0 : far);
  }
  useSafe(
    () =>
      useEffect(() => {
        if (!y || !shown || !visible) return;
        setClosing(false);
        if (reduceMotionNow() || reduce) {
          y.setValue(0);
          Animated.timing(shown, {
            toValue: 1,
            duration: 150,
            easing: easeOut(),
            useNativeDriver: nativeDriver(),
          }).start();
          return;
        }
        Animated.parallel([
          Animated.timing(y, {
            toValue: 0,
            duration: MOTION.sheetInMs,
            easing: easeSheet(),
            useNativeDriver: nativeDriver(),
          }),
          Animated.timing(shown, {
            toValue: 1,
            duration: MOTION.sheetInMs,
            easing: easeOut(),
            useNativeDriver: nativeDriver(),
          }),
        ]).start();
      }, [visible]),
    undefined,
  );
  const ctx = useSafe(
    () =>
      useMemo<SheetMotion | null>(() => {
        if (!y || !shown) return null;
        return {
          y,
          shown,
          reduce,
          far,
          closing,
          setClosing,
          close: (then, velocity = 0) => {
            setClosing(true);
            const r = reduceMotionNow() || reduce;
            const ms = r ? 120 : MOTION.sheetOutMs;
            const moves: Animated.CompositeAnimation[] = [
              Animated.timing(shown, {
                toValue: 0,
                duration: ms,
                easing: easeOut(),
                useNativeDriver: nativeDriver(),
              }),
            ];
            if (!r)
              moves.push(
                velocity > 0
                  ? Animated.spring(y, {
                      toValue: far,
                      velocity,
                      stiffness: 438.6,
                      damping: 41.9,
                      mass: 1,
                      overshootClamping: true,
                      restDisplacementThreshold: 2,
                      restSpeedThreshold: 2,
                      useNativeDriver: nativeDriver(),
                    })
                  : Animated.timing(y, {
                      toValue: far,
                      duration: ms,
                      easing: easeOut(),
                      useNativeDriver: nativeDriver(),
                    }),
              );
            // the close itself never waits on a stalled animation: at most the motion's time
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              then();
            };
            const timer = setTimeout(finish, ms + 120);
            Animated.parallel(moves).start(() => {
              clearTimeout(timer);
              finish();
            });
          },
        };
      }, [y, shown, reduce, far, closing]),
    null,
  );
  const back = () => (ctx ? ctx.close(onRequestClose) : onRequestClose());
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={back}>
      <SheetCtx.Provider value={ctx}>{children}</SheetCtx.Provider>
    </Modal>
  );
}

/** The animated close for a tap outside the sheet; `fn` itself without a sheet or a renderer. */
export function useSheetClose(fn: () => void): () => void {
  const ctx = useSafe(() => useContext(SheetCtx), null);
  if (!ctx) return fn;
  return () => {
    if (ctx.closing) return;
    ctx.close(fn);
  };
}

/** The full-screen dim: its colour fades in and out; taps pass through once it is closing. */
export function SheetScrim({
  style,
  children,
}: {
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const ctx = useSafe(() => useContext(SheetCtx), null);
  if (!ctx) return <View style={style}>{children}</View>;
  const flat = StyleSheet.flatten(style) ?? {};
  const { backgroundColor, ...rest } = flat;
  return (
    <View style={rest} pointerEvents={ctx.closing ? 'none' : 'auto'}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: backgroundColor ?? 'transparent', opacity: ctx.shown },
        ]}
      />
      {children}
    </View>
  );
}

/** The top of the sheet that a finger may drag (the handle and the head). */
const DRAG_AREA = 64;

/**
 * The sheet itself: slides up into place, follows a drag from its top 64 pt, and shows a small
 * handle. `onClose` is what a drag that closes it calls (the sheet's own close).
 */
export function SheetPanel({
  style,
  children,
  onClose,
  accessibilityViewIsModal,
  handle = true,
  testID,
}: {
  style: StyleProp<ViewStyle>;
  children: ReactNode;
  onClose: () => void;
  accessibilityViewIsModal?: boolean;
  /** The small grey handle at the top centre (a drag affordance); off where a head fills it. */
  handle?: boolean;
  testID?: string;
}) {
  const ctx = useSafe(() => useContext(SheetCtx), null);
  const heightRef = useSafe(() => useRef(0), { current: 0 });
  const topRef = useSafe(() => useRef(0), { current: 0 });
  const live = useSafe(() => useRef({ ctx, onClose }), { current: { ctx, onClose } });
  live.current = { ctx, onClose };
  const pan = useSafe(
    () =>
      useMemo(
        () =>
          PanResponder.create({
            onMoveShouldSetPanResponder: (_e, g) => {
              const c = live.current.ctx;
              if (!c || c.closing) return false;
              const inHead = g.y0 - topRef.current <= DRAG_AREA;
              return inHead && Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx);
            },
            onPanResponderGrant: () => live.current.ctx?.y.stopAnimation(),
            onPanResponderMove: (e, g) => {
              const c = live.current.ctx;
              if (!c || e.nativeEvent.touches.length > 1) return;
              c.y.setValue(g.dy >= 0 ? g.dy : rubberBand(g.dy, heightRef.current || 400));
            },
            onPanResponderRelease: (_e, g) => {
              const c = live.current.ctx;
              if (!c) return;
              if (sheetRelease(g.dy, g.vy, heightRef.current) === 'close') {
                c.close(live.current.onClose, Math.max(0, g.vy) * 1000);
                return;
              }
              Animated.spring(c.y, {
                toValue: 0,
                velocity: g.vy * 1000,
                stiffness: 438.6,
                damping: 33.5,
                mass: 1,
                restDisplacementThreshold: 0.5,
                restSpeedThreshold: 0.5,
                useNativeDriver: nativeDriver(),
              }).start();
            },
            onPanResponderTerminate: () => {
              const c = live.current.ctx;
              if (!c) return;
              Animated.timing(c.y, {
                toValue: 0,
                duration: 200,
                easing: easeOut(),
                useNativeDriver: nativeDriver(),
              }).start();
            },
          }),
        [],
      ),
    null,
  );
  if (!ctx || !pan) {
    return (
      <View style={style} accessibilityViewIsModal={accessibilityViewIsModal} testID={testID}>
        {children}
      </View>
    );
  }
  const onLayout = (e: LayoutChangeEvent) => {
    heightRef.current = e.nativeEvent.layout.height;
    topRef.current = ctx.far - e.nativeEvent.layout.height;
  };
  const motion = ctx.reduce
    ? { opacity: ctx.shown, transform: [{ translateY: ctx.y }] }
    : { transform: [{ translateY: ctx.y }] };
  return (
    <Animated.View
      style={[style, motion]}
      onLayout={onLayout}
      accessibilityViewIsModal={accessibilityViewIsModal}
      testID={testID}
      {...pan.panHandlers}
    >
      {handle && <View style={h.handle} pointerEvents="none" />}
      {children}
    </Animated.View>
  );
}

const h = StyleSheet.create({
  handle: {
    position: 'absolute',
    top: 6,
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.line300,
    zIndex: 1,
  },
});

/** The dimmed area above a sheet: a tap there closes the sheet (animated inside a SheetModal). */
export function SheetOutside({
  style,
  onClose,
  accessibilityLabel = 'Close',
}: {
  style: StyleProp<ViewStyle>;
  onClose: () => void;
  accessibilityLabel?: string;
}) {
  const close = useSheetClose(onClose);
  return <Pressable accessibilityLabel={accessibilityLabel} style={style} onPress={close} />;
}
