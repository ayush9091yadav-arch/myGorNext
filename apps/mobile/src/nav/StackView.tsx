import { TabScroll } from '../ui/tabTop';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  type GestureResponderEvent,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useContentWidth, useRightInset } from '../ui/useLayout';
import { easeOut, easeSheet } from '../ui/motion';
import {
  canGoBack,
  claimOnMove,
  claimOnScroll,
  deepestBack,
  moveTouch,
  shouldCompleteBack,
  stackChange,
  startTouch,
  swipeIntent,
  swipeProgress,
  tabFadeFor,
  transitionFor,
  type BackEntry,
  type EdgeTouch,
  type SwipeIntent,
} from './stack';

/** One screen on a stack. `lazy`: mounted only while it shows (on top, or revealed under it). */
export interface Layer {
  key: string;
  node: ReactNode;
  lazy?: boolean;
}

/** The StackViews inside the open screen register here (see `deepestBack`). */
const BackContext = createContext<Set<BackEntry> | null>(null);

/** The root of the back registry (Home): Android Back asks it first. */
export function useBackRoot() {
  return useRef(backRoot()).current;
}

function backRoot() {
  const root = new Set<BackEntry>();
  return {
    root,
    Provider: BackContext.Provider,
    /** Back on the deepest open stack that can go back; false when none can. */
    back: () => {
      const e = deepestBack(root);
      if (!e) return false;
      e.back();
      return true;
    },
  };
}

/** Reduce Motion (iOS) / Remove animations (Android), followed while the app runs. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (live) setReduce(v);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * Read when a motion starts (not at load, so node tests need no Easing). Ruling 553: a push or a
 * pop takes the iOS sheet / Vaul curve (fast start, long soft landing); a swipe released part way
 * and the tab fade settle on the strong ease-out (Emil Kowalski's curves).
 */
const ease = () => easeOut();
const pushEase = () => easeSheet();

/**
 * Ruling 388: a stack of screens with native-feeling motion. Every layer stays mounted (hidden
 * under the top, so its scroll is kept) unless it is `lazy`. A push slides the new screen in from
 * the right over the old one, which shifts 30% left under a light dim; a pop reverses it. A drag
 * from the left edge moves the top screen with the finger and reveals the one under it; past 35%
 * of the width, or a flick, it goes back, otherwise it snaps back. Reduce Motion: instant swaps.
 * The owner of the state keeps it: `onBack` pops it, and the change of keys drives the motion.
 */
export function StackView({
  layers,
  onBack,
  gestureEnabled = true,
}: {
  layers: readonly Layer[];
  onBack: () => void;
  /** Off while a sheet or picker is open over the screen. */
  gestureEnabled?: boolean;
}) {
  const width = useContentWidth();
  // Ruling 478: the stack runs out to the screen edge under the right safe area; each screen is
  // padded by the inset again, so only its backgrounds reach the edge (0 on a phone).
  const inset = useRightInset();
  const reduce = useReduceMotion();
  const tr = transitionFor(reduce, Platform.OS);
  const progress = useRef(new Animated.Value(0)).current;
  const parent = useContext(BackContext);
  const children = useRef(new Set<BackEntry>()).current;

  const [prev, setPrev] = useState<readonly Layer[]>(layers);
  const [departing, setDeparting] = useState<Layer | null>(null);
  const [anim, setAnim] = useState<{ change: 'push' | 'pop'; n: number } | null>(null);
  const [gesture, setGesture] = useState(false);
  // Set when a swipe already took the screen off: the pop that follows is not animated again.
  const [swiped, setSwiped] = useState(false);

  // A change of keys, seen while rendering so a popped screen is never unmounted before it leaves.
  const sig = layers.map((l) => l.key).join('\n');
  if (sig !== prev.map((l) => l.key).join('\n')) {
    const change = stackChange(
      prev.map((l) => l.key),
      layers.map((l) => l.key),
    );
    setPrev(layers);
    setSwiped(false);
    if (tr.kind === 'slide' && !swiped && (change === 'push' || change === 'pop')) {
      setDeparting(change === 'pop' ? (prev[prev.length - 1] ?? null) : null);
      // Placed before the first frame, so a pushed screen never flashes in place.
      progress.stopAnimation();
      progress.setValue(change === 'push' ? 1 : 0);
      setAnim((a) => ({ change, n: (a?.n ?? 0) + 1 }));
    } else {
      setDeparting(null);
      setAnim(null);
    }
  }

  useLayoutEffect(() => {
    if (!anim) return;
    progress.stopAnimation();
    progress.setValue(anim.change === 'push' ? 1 : 0);
    const a = Animated.timing(progress, {
      toValue: anim.change === 'push' ? 0 : 1,
      duration: tr.duration,
      easing: pushEase(),
      useNativeDriver: true,
    });
    a.start(({ finished }) => {
      if (!finished) return;
      setDeparting(null);
      setAnim(null);
    });
    return () => a.stop();
    // The animation runs once per change (n), not on every render.
  }, [anim?.n]);

  const canBack = canGoBack(layers.length);
  const live = useRef({ canBack, swipe: false, width, onBack, duration: tr.duration });
  useLayoutEffect(() => {
    live.current = {
      canBack,
      swipe: canGoBack(layers.length, gestureEnabled) && anim === null && !gesture && !swiped,
      width,
      onBack,
      duration: tr.duration || 200,
    };
  });

  // Registered with the stack around this one (only while this one is in its top screen).
  const entry = useRef<BackEntry>({
    canBack: () => live.current.canBack,
    back: () => live.current.onBack(),
    children,
  }).current;
  useEffect(() => {
    if (!parent) return;
    parent.add(entry);
    return () => {
      parent.delete(entry);
    };
  }, [parent, entry]);

  // Ruling 412: the touch from its start (PanResponder's x0 is 0 until a grant), so the edge rule
  // holds. Ruling 449: a touch that started in the edge is held from its first scroll whatever its
  // direction (`claimOnScroll`), and the screen moves only once it is a back swipe (`intent`).
  const touch = useRef<EdgeTouch | null>(null);
  const intent = useRef<SwipeIntent>('pending');
  const mayClaim = () => live.current.swipe && deepestBack(children) === null;
  // The back swipe starts: the screen follows the finger and the one under it shows.
  const decide = () => {
    if (intent.current !== 'pending') return;
    intent.current = swipeIntent(touch.current);
    if (intent.current !== 'back') return;
    progress.stopAnimation();
    progress.setValue(0);
    setGesture(true);
  };
  const settle = (toValue: 0 | 1, ms: number, done: () => void) =>
    Animated.timing(progress, {
      toValue,
      duration: ms,
      easing: ease(),
      useNativeDriver: true,
    }).start(done);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (e) => {
        touch.current = startTouch(
          e.nativeEvent.touches.length,
          e.nativeEvent.pageX,
          e.nativeEvent.pageY,
        );
        return false;
      },
      onMoveShouldSetPanResponderCapture: (e) => {
        touch.current = moveTouch(touch.current, e.nativeEvent.pageX, e.nativeEvent.pageY);
        return mayClaim() && claimOnMove(touch.current);
      },
      onPanResponderGrant: () => {
        intent.current = 'pending';
        decide();
      },
      onPanResponderMove: (e, g) => {
        touch.current = moveTouch(touch.current, e.nativeEvent.pageX, e.nativeEvent.pageY);
        decide();
        if (intent.current === 'back') progress.setValue(swipeProgress(g.dx, live.current.width));
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_e, g) => {
        const was = intent.current;
        intent.current = 'pending';
        touch.current = null;
        // A held scroll (or a drag that never became a swipe): nothing moved, nothing to undo.
        if (was !== 'back') return;
        const { width: w, duration } = live.current;
        const p = swipeProgress(g.dx, w);
        if (shouldCompleteBack(g.dx, g.vx, w)) {
          settle(1, Math.max(120, duration * (1 - p)), () => {
            setSwiped(true);
            setGesture(false);
            live.current.onBack();
            // When Back changed nothing (the keys stayed), the screen comes back in place.
            requestAnimationFrame(() => {
              setSwiped(false);
              progress.setValue(0);
            });
          });
        } else {
          settle(0, Math.max(120, duration * p), () => setGesture(false));
        }
      },
      onPanResponderTerminate: () => {
        const was = intent.current;
        intent.current = 'pending';
        touch.current = null;
        if (was === 'back') settle(0, 150, () => setGesture(false));
      },
    }),
  ).current;

  const all = departing ? [...layers, departing] : layers;
  const top = all.length - 1;
  const moving = anim !== null || gesture || swiped;
  // A scroll negotiates the touch too (React Native's responder system): asked of the stack first.
  const onScrollCapture = (e: GestureResponderEvent) =>
    e.touchHistory.numberActiveTouches === 1 && mayClaim() && claimOnScroll(touch.current);
  return (
    <View
      style={inset > 0 ? [s.fill, { marginRight: -inset }] : s.fill}
      {...pan.panHandlers}
      {...({ onScrollShouldSetResponderCapture: onScrollCapture } as object)}
    >
      {all.map((l, i) => {
        const isTop = i === top;
        const isUnder = moving && i === top - 1;
        if (!isTop && !isUnder && l.lazy) return null;
        return (
          <Animated.View
            key={l.key}
            pointerEvents={isTop ? 'auto' : 'none'}
            importantForAccessibility={isTop ? 'auto' : 'no-hide-descendants'}
            accessibilityElementsHidden={!isTop}
            style={[
              s.layer,
              inset > 0 && { paddingRight: inset },
              !isTop && !isUnder && s.hidden,
              isTop &&
                moving && [
                  s.edge,
                  {
                    transform: [
                      {
                        translateX: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0, width + inset],
                        }),
                      },
                    ],
                  },
                ],
              isUnder && {
                transform: [
                  {
                    translateX: progress.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-tr.parallax * width, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <BackContext.Provider value={isTop ? children : null}>{l.node}</BackContext.Provider>
            {isUnder && tr.dim > 0 && (
              <Animated.View
                pointerEvents="none"
                style={[
                  s.dim,
                  { opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) },
                  { backgroundColor: `rgba(0,0,0,${tr.dim})` },
                ]}
              />
            )}
          </Animated.View>
        );
      })}
    </View>
  );
}

/** A bottom tab change: a quick fade from half (120 ms), never a slide; none with Reduce Motion. */
const TAB_FADE_FROM = 0.5;
export function TabFade({ tab, children }: { tab: string; children: ReactNode }) {
  const reduce = useReduceMotion();
  const inset = useRightInset();
  const opacity = useRef(new Animated.Value(1)).current;
  const [shown, setShown] = useState(tab);
  const ms = tabFadeFor(reduce);
  if (shown !== tab) {
    setShown(tab);
    // Ruling 553: from half, not from nothing (a tab change is done 100+ times a day: no blank
    // flash, only enough to soften the swap).
    if (ms > 0) opacity.setValue(TAB_FADE_FROM);
  }
  useLayoutEffect(() => {
    if (ms === 0) {
      opacity.setValue(1);
      return;
    }
    const a = Animated.timing(opacity, {
      toValue: 1,
      duration: ms,
      easing: ease(),
      useNativeDriver: true,
    });
    // Owner 11-12-2026 (iPhone): a page opened from Home (brand, category) stayed "a bit greyed":
    // the page re-renders while it loads, and a fade cut short left it at half. Whatever stops the
    // fade, the page always ends fully shown.
    a.start(() => opacity.setValue(1));
    return () => {
      a.stop();
      opacity.setValue(1);
    };
  }, [shown, ms, opacity]);
  // Ruling 478: as the stack, out to the edge and padded by the inset again.
  return (
    <Animated.View
      style={[s.fill, inset > 0 && { marginRight: -inset, paddingRight: inset }, { opacity }]}
    >
      {/* native feel: the tab's page scrollers register for "tap the open tab: to the top" */}
      <TabScroll.Provider value={tab}>{children}</TabScroll.Provider>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  hidden: { display: 'none' },
  dim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  /** The shadow along the left edge of a screen sliding over another (iOS). */
  edge: {
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: -2, height: 0 },
  },
});
