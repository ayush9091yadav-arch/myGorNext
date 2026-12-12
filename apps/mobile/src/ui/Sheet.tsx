import {
  createContext,
  useCallback,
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
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Pressable } from '../ui/Press';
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
 * - the dim behind a sheet FADES with the sheet's own travel (one source of truth: pulled half
 *   way down, the dim is half gone); before, `animationType="slide"` slid the grey scrim up too;
 * - the sheet travels its OWN measured height (or width, for a panel from the right) on the iOS /
 *   Vaul curve (`easeSheet`, 320 ms), so a short sheet is on screen from the first frame; nothing
 *   waits for it: the sheet's buttons work at once;
 * - every close (✕, Close, a row picked, a tap outside, Back, a drag) runs the sheet's logic AT
 *   ONCE and then plays the exit (200 ms): the caller wraps the sheet in `SheetPresence`, which
 *   keeps it on screen until its exit has played. A second Back or tap while it leaves does
 *   nothing (one `onRequestClose`, one "seen"), and the sheet takes no touch from the moment its
 *   exit starts;
 * - a finger drags it from its handle and head (the top 64 pt, measured where the panel really is
 *   on screen at each touch, so a keyboard or a status bar never moves the zone), 1:1; pulled up
 *   it gives a little (rubber band); let go it closes past 40% of its height or on a flick faster
 *   than 0.45 pt/ms (Vaul's), else it springs back;
 * - Reduce Motion: no slide and no spring, the sheet and its dim fade (150 ms in, 120 ms out); a
 *   drag still follows the finger (the person moves it) and goes back without a spring.
 *
 * `SheetModal` replaces `<Modal transparent animationType="slide">`; inside it, `SheetScrim`
 * replaces the full-screen dim View and `SheetPanel` the sheet's own View. Without a renderer (the
 * node tests call screens as plain functions) each is its plain View, so the trees read as before.
 */

/** A sheet kept on screen while it leaves (`SheetPresence`). */
interface Presence {
  leaving: boolean;
  /** The exit has played: the sheet may go. */
  done: () => void;
}
const PresenceCtx = createContext<Presence | null>(null);

interface SheetMotion {
  /** The sheet's offset from its resting place (pt), 0 = open; down (or right) is positive. */
  y: Animated.Value;
  /** 0 = gone, 1 = shown: the dim and the sheet's opacity with Reduce Motion. */
  shown: Animated.Value;
  reduce: boolean;
  /** The panel's measured travel (its height, or its width from the right); 0 until measured. */
  size: number;
  setSize: (n: number) => void;
  closing: boolean;
  /** Counts the times the sheet came to rest after its entrance (the panel then measures itself). */
  settled: number;
  /** A close from the sheet itself (tap outside, Back, drag): once only, then the exit plays. */
  requestClose: (fn: () => void, velocity?: number) => void;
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

/**
 * Whether a touch that started at `y0` (pt from the top of the screen) is on a sheet's drag zone,
 * given where the panel's top really is (measured at the touch) and the zone's depth (pure, tested).
 */
export function inDragZone(y0: number, panelTop: number | null, depth: number): boolean {
  if (panelTop === null) return false;
  return y0 >= panelTop - 4 && y0 - panelTop <= depth;
}

/** The dim's opacity for a sheet `offset` pt below its resting place (pure, tested). */
export function dimAt(offset: number, size: number): number {
  if (size <= 0) return offset <= 0 ? 1 : 0;
  return Math.min(1, Math.max(0, 1 - offset / size));
}

/**
 * Keeps a sheet (or a toast) on screen after `show` turns false, until its exit has played
 * (Framer Motion's AnimatePresence, in a few lines). While it leaves, it shows what it last
 * showed, so the caller may write `{open && <Sheet …/>}` inside it as before. Without a renderer
 * it is `show && children`.
 */
export function SheetPresence({ show, children }: { show: boolean; children: ReactNode }) {
  const kept = useSafe(() => useRef<ReactNode>(null), null);
  const showRef = useSafe(() => useRef(show), null);
  const mountedState = useSafe(() => useState(show), null);
  const done = useSafe(
    () =>
      useCallback(() => {
        if (showRef && !showRef.current) mountedState?.[1](false);
      }, []),
    null,
  );
  if (showRef) showRef.current = show;
  if (show && kept) kept.current = children;
  useSafe(
    () =>
      useEffect(() => {
        if (show) {
          mountedState?.[1](true);
          return;
        }
        // a sheet whose exit never reports (none was shown) still goes
        const tm = setTimeout(() => done?.(), 700);
        return () => clearTimeout(tm);
      }, [show]),
    undefined,
  );
  const ctx = useSafe(
    () => useMemo<Presence | null>(() => (done ? { leaving: !show, done } : null), [show, done]),
    null,
  );
  if (!kept || !mountedState || !ctx) return show ? <>{children}</> : null;
  if (!show && !mountedState[0]) return null;
  return <PresenceCtx.Provider value={ctx}>{show ? children : kept.current}</PresenceCtx.Provider>;
}

/** Whether the sheet or toast around is leaving (inside a `SheetPresence`), and its `done`. */
export function usePresence(): Presence | null {
  return useSafe(() => useContext(PresenceCtx), null);
}

/** The modal around a bottom sheet: no slide of its own (the scrim fades, the panel slides). */
export function SheetModal({
  onRequestClose,
  children,
  visible = true,
  statusBarTranslucent,
}: {
  onRequestClose: () => void;
  children: ReactNode;
  /** Shown; inside a `SheetPresence` its `show` drives this too. */
  visible?: boolean;
  /** Android: the dim runs under the status bar (a full-height panel needs it). */
  statusBarTranslucent?: boolean;
}) {
  const presence = usePresence();
  const open = visible && !(presence?.leaving ?? false);
  const reduce = useReduceMotionSafe();
  const y = useAnimatedValue(0);
  const shown = useAnimatedValue(0);
  const { height } = useSafe(() => useWindowDimensions(), { height: 844, width: 390 } as {
    height: number;
    width: number;
  });
  const far = Math.max(height, 400);
  const sizeState = useSafe(() => useState(0), null);
  const size = sizeState?.[0] ?? 0;
  const closingState = useSafe(() => useState(!open), null);
  const closing = closingState?.[0] ?? false;
  const presentState = useSafe(() => useState(open), null);
  const settledState = useSafe(() => useState(0), null);
  const settle = () => settledState?.[1]((n) => n + 1);
  const r = useSafe(
    () =>
      useRef({
        closing: !open,
        entered: false,
        velocity: 0,
        size: 0,
        placed: false,
      }),
    null,
  );
  if (y && r && !r.current.placed) {
    // the first frame: below the screen, until the panel is measured
    r.current.placed = true;
    y.setValue(reduce ? 0 : far);
  }

  const enter = useSafe(
    () =>
      useCallback(() => {
        if (!y || !shown || !r) return;
        r.current.entered = true;
        if (reduceMotionNow() || reduce) {
          y.setValue(0);
          Animated.timing(shown, {
            toValue: 1,
            duration: 150,
            easing: easeOut(),
            useNativeDriver: nativeDriver(),
          }).start(settle);
          return;
        }
        shown.setValue(1);
        Animated.timing(y, {
          toValue: 0,
          duration: MOTION.sheetInMs,
          easing: easeSheet(),
          useNativeDriver: nativeDriver(),
        }).start(settle);
      }, [y, shown, reduce]),
    () => undefined,
  );

  const setSize = useSafe(
    () =>
      useCallback(
        (n: number) => {
          if (!r || !y || n <= 0) return;
          const first = r.current.size === 0;
          r.current.size = n;
          sizeState?.[1](n);
          // S1: the first measure starts the entrance from the panel's own height
          if (first && !r.current.closing && !r.current.entered) {
            if (!reduce && !reduceMotionNow()) y.setValue(n);
            enter();
          }
        },
        [enter, reduce],
      ),
    () => undefined,
  );

  // opening (and opening again while leaving)
  useSafe(
    () =>
      useEffect(() => {
        if (!r || !open) return;
        r.current.closing = false;
        closingState?.[1](false);
        presentState?.[1](true);
        if (r.current.size > 0) enter();
        else {
          // no panel reported its size (none in the tree): come up from the window's height
          const tm = setTimeout(() => {
            if (r.current.size === 0 && !r.current.closing) enter();
          }, 80);
          return () => clearTimeout(tm);
        }
      }, [open]),
    undefined,
  );

  // leaving: the exit plays, then the presence lets the sheet go
  useSafe(
    () =>
      useEffect(() => {
        if (!r || !y || !shown || open) return;
        r.current.closing = true;
        closingState?.[1](true);
        if (!r.current.entered) {
          presentState?.[1](false);
          presence?.done();
          return;
        }
        const reduced = reduceMotionNow() || reduce;
        const to = r.current.size || far;
        const ms = reduced ? 120 : MOTION.sheetOutMs;
        const velocity = r.current.velocity;
        r.current.velocity = 0;
        const move = reduced
          ? Animated.timing(shown, {
              toValue: 0,
              duration: ms,
              easing: easeOut(),
              useNativeDriver: nativeDriver(),
            })
          : velocity > 0
            ? Animated.spring(y, {
                toValue: to,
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
                toValue: to,
                duration: ms,
                easing: easeOut(),
                useNativeDriver: nativeDriver(),
              });
        // the sheet never lingers on a stalled animation: at most the motion's time
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          r.current.entered = false;
          presentState?.[1](false);
          presence?.done();
        };
        const timer = setTimeout(finish, ms + 100);
        move.start(() => {
          clearTimeout(timer);
          finish();
        });
        return () => clearTimeout(timer);
      }, [open]),
    undefined,
  );

  const requestClose = useSafe(
    () =>
      useCallback(
        (fn: () => void, velocity = 0) => {
          if (!r) {
            fn();
            return;
          }
          // S7: once only (a double Back, a tap while it leaves)
          if (r.current.closing) return;
          r.current.closing = true;
          r.current.velocity = velocity;
          closingState?.[1](true);
          if (presence) {
            // the logic now; the exit follows as the caller takes the sheet away
            fn();
            return;
          }
          // no presence around (a caller not converted): play the exit, then close
          const reduced = reduceMotionNow() || reduce;
          const ms = reduced ? 120 : MOTION.sheetOutMs;
          let called = false;
          const call = () => {
            if (called) return;
            called = true;
            fn();
          };
          setTimeout(call, ms + 100);
          if (y && shown)
            (reduced
              ? Animated.timing(shown, {
                  toValue: 0,
                  duration: ms,
                  easing: easeOut(),
                  useNativeDriver: nativeDriver(),
                })
              : Animated.timing(y, {
                  toValue: r.current.size || far,
                  duration: ms,
                  easing: easeOut(),
                  useNativeDriver: nativeDriver(),
                })
            ).start(call);
        },
        [presence, reduce, far],
      ),
    (fn: () => void) => fn(),
  );

  const settled = settledState?.[0] ?? 0;
  const ctx = useSafe(
    () =>
      useMemo<SheetMotion | null>(() => {
        if (!y || !shown) return null;
        return { y, shown, reduce, size, setSize, closing, settled, requestClose };
      }, [y, shown, reduce, size, setSize, closing, settled, requestClose]),
    null,
  );
  const back = () => (ctx ? ctx.requestClose(onRequestClose) : onRequestClose());
  const present = presentState?.[0] ?? visible;
  return (
    <Modal
      visible={present}
      transparent
      animationType="none"
      onRequestClose={back}
      statusBarTranslucent={statusBarTranslucent}
    >
      <SheetCtx.Provider value={ctx}>{children}</SheetCtx.Provider>
    </Modal>
  );
}

/** The animated close for a tap outside the sheet; `fn` itself without a sheet or a renderer. */
export function useSheetClose(fn: () => void): () => void {
  const ctx = useSafe(() => useContext(SheetCtx), null);
  if (!ctx) return fn;
  return () => ctx.requestClose(fn);
}

/** The full-screen dim: it follows the sheet's travel; nothing in it takes a touch once closing. */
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
  // S8: one source of truth: the dim is the sheet's position (Reduce Motion: its fade)
  const opacity = ctx.reduce
    ? ctx.shown
    : ctx.size > 0
      ? ctx.y.interpolate({
          inputRange: [0, ctx.size],
          outputRange: [1, 0],
          extrapolate: 'clamp',
        })
      : ctx.shown;
  return (
    <View style={rest} pointerEvents={ctx.closing ? 'none' : 'auto'}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: backgroundColor ?? 'transparent', opacity },
        ]}
      />
      {children}
    </View>
  );
}

/** A host view's `measure` (React Native and react-native-web). */
interface Measurable {
  measure?: (
    cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void,
  ) => void;
}

/** The top of the sheet that a finger may drag (the handle and the head). */
const DRAG_AREA = 64;

/**
 * Owner 12-12-2026 (Switch store: "swipe up and down is not working"): a sheet whose list fits
 * without scrolling can be dragged from anywhere on it, like an iOS sheet; one whose list scrolls
 * keeps the drag on its head so the list scrolls. `SheetScroll` reports whether it fits.
 */
const SheetFitCtx = createContext<{ current: boolean } | null>(null);

/** Whether a list fits its box (pure, tested): content no taller than the box (1 pt slack). */
export function listFits(content: number, box: number): boolean {
  return box > 0 && content <= box + 1;
}

/**
 * A sheet's ScrollView: when its content fits it does not scroll (so a native scroll view never
 * takes the touch) and tells the sheet it may be dragged from anywhere.
 */
export function SheetScroll(props: ScrollViewProps & { children?: ReactNode }) {
  const fit = useSafe(() => useContext(SheetFitCtx), null);
  const [box, setBox] = useSafe(() => useState(0), [0, () => {}] as const);
  const [content, setContent] = useSafe(() => useState(0), [0, () => {}] as const);
  const fits = listFits(content, box);
  if (fit) fit.current = fits;
  useSafe(
    () =>
      useEffect(
        () => () => {
          if (fit) fit.current = false;
        },
        [fit],
      ),
    undefined,
  );
  return (
    <ScrollView
      {...props}
      scrollEnabled={props.scrollEnabled !== false && !fits}
      onLayout={(e) => {
        setBox(e.nativeEvent.layout.height);
        props.onLayout?.(e);
      }}
      onContentSizeChange={(w, hgt) => {
        setContent(hgt);
        props.onContentSizeChange?.(w, hgt);
      }}
    />
  );
}

/**
 * The sheet itself: slides into place by its own size, follows a drag from its top 64 pt (a panel
 * from the right: a sideways swipe anywhere), and shows a small handle. `onClose` is what a drag
 * that closes it calls (the sheet's own close).
 */
export function SheetPanel({
  style,
  children,
  onClose,
  accessibilityViewIsModal,
  handle = true,
  edge = 'bottom',
  dragArea = DRAG_AREA,
  testID,
}: {
  style: StyleProp<ViewStyle>;
  children: ReactNode;
  onClose: () => void;
  accessibilityViewIsModal?: boolean;
  /** The small grey handle at the top centre (a drag affordance); off where a head fills it. */
  handle?: boolean;
  /** A bottom sheet, or (a wide window's Added to cart) a full-height panel from the right. */
  edge?: 'bottom' | 'right';
  /**
   * How deep from the top a finger may drag the sheet (default 64 pt: the handle and the head).
   * A sheet whose whole fixed head sits above its scroller passes that head's height (Android
   * review 11-12-2026: the Added-to-cart sheet).
   */
  dragArea?: number;
  testID?: string;
}) {
  const ctx = useSafe(() => useContext(SheetCtx), null);
  const viewRef = useSafe(() => useRef<Measurable | null>(null), { current: null });
  const startRef = useSafe(() => useRef(0), { current: 0 });
  const fitRef = useSafe(() => useRef(false), { current: false });
  /**
   * `measure` gives the panel's top in the same frame as a touch's pageY (the Modal's root), so
   * a status bar, a keyboard lifting the panel or a wide window never shifts the drag zone.
   */
  const measureTop = (el: Measurable | null | undefined) =>
    (el ?? viewRef.current)?.measure?.((_x, _y, _w, _h, _px, top) => {
      if (Number.isFinite(top)) topRef.current = top;
    });
  const topRef = useSafe(() => useRef<number | null>(null), { current: null });
  const live = useSafe(() => useRef({ ctx, onClose, edge, dragArea }), {
    current: { ctx, onClose, edge, dragArea },
  });
  live.current = { ctx, onClose, edge, dragArea };
  const pan = useSafe(
    () =>
      useMemo(
        () =>
          PanResponder.create({
            // B3: where the panel really is, measured at each touch (a keyboard lifts it, an
            // Android status bar shifts the Modal's origin); never claims the touch here
            onStartShouldSetPanResponderCapture: (e) => {
              startRef.current = e.nativeEvent.pageY;
              // the last known top serves until this fresh measure is back (a frame at most)
              measureTop((e as unknown as { currentTarget?: Measurable }).currentTarget);
              return false;
            },
            onMoveShouldSetPanResponder: (_e, g) => {
              const c = live.current.ctx;
              if (!c || c.closing) return false;
              if (live.current.edge === 'right') return g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy);
              // (g.y0 is only set once a responder is granted: the start is kept above)
              // a list that fits: the whole sheet drags (Infinity: anywhere below its top)
              const depth = fitRef.current ? Infinity : live.current.dragArea;
              return (
                inDragZone(startRef.current, topRef.current, depth) &&
                Math.abs(g.dy) > 8 &&
                Math.abs(g.dy) > Math.abs(g.dx)
              );
            },
            onPanResponderGrant: () => live.current.ctx?.y.stopAnimation(),
            onPanResponderMove: (e, g) => {
              const c = live.current.ctx;
              if (!c || e.nativeEvent.touches.length > 1) return;
              const d = live.current.edge === 'right' ? g.dx : g.dy;
              c.y.setValue(d >= 0 ? d : rubberBand(d, c.size || 400));
            },
            onPanResponderRelease: (_e, g) => {
              const c = live.current.ctx;
              if (!c) return;
              const right = live.current.edge === 'right';
              const d = right ? g.dx : g.dy;
              const v = right ? g.vx : g.vy;
              if (sheetRelease(d, v, c.size) === 'close') {
                c.requestClose(live.current.onClose, Math.max(0, v) * 1000);
                return;
              }
              if (c.reduce || reduceMotionNow()) {
                // Reduce Motion: back without a spring
                Animated.timing(c.y, {
                  toValue: 0,
                  duration: 120,
                  easing: easeOut(),
                  useNativeDriver: nativeDriver(),
                }).start();
                return;
              }
              Animated.spring(c.y, {
                toValue: 0,
                velocity: v * 1000,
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
  useSafe(
    () =>
      useEffect(() => {
        if (ctx && ctx.settled > 0) measureTop(null);
      }, [ctx?.settled]),
    undefined,
  );
  if (!ctx || !pan) {
    return (
      <View style={style} accessibilityViewIsModal={accessibilityViewIsModal} testID={testID}>
        {children}
      </View>
    );
  }
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    // kept for measuring once the sheet is in place (a measure includes the slide's offset)
    const el = (e as unknown as { currentTarget?: Measurable }).currentTarget;
    if (el?.measure) viewRef.current = el;
    // moved while in place (a keyboard lifting it): its new top at once
    if (ctx.settled > 0) measureTop(el);
    ctx.setSize(edge === 'right' ? width : height);
  };
  const move = edge === 'right' ? { translateX: ctx.y } : { translateY: ctx.y };
  const motion = ctx.reduce ? { opacity: ctx.shown, transform: [move] } : { transform: [move] };
  return (
    <Animated.View
      ref={viewRef as never}
      style={[style, motion]}
      onLayout={onLayout}
      accessibilityViewIsModal={accessibilityViewIsModal}
      pointerEvents={ctx.closing ? 'none' : 'auto'}
      testID={testID}
      {...pan.panHandlers}
    >
      {handle && edge === 'bottom' && <View style={h.handle} pointerEvents="none" />}
      <SheetFitCtx.Provider value={fitRef}>{children}</SheetFitCtx.Provider>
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
