import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Easing, LayoutAnimation, Platform } from 'react-native';

/**
 * Ruling 547: the app's small motions (owner 09-12-2026), one place for their timings. Each is
 * short, starts at once and never holds a tap or a screen change back: the tap acts on touch, the
 * motion only follows. With Reduce Motion (iOS) / Remove animations (Android) on there is no
 * scale, slide or layout motion at all (the cart's Undo bar still shows, without its slide).
 * JS only (React Native's own Animated and LayoutAnimation, native driver where it exists): no
 * native module, so it ships as an over-the-air update. See docs/design-tokens.md "Motion".
 */
export const MOTION = {
  /** A button pressed: down to 0.97 in 100 ms, back in 150 ms. */
  pressScale: 0.97,
  /** A tappable card (bigger, so it moves less): 0.98. */
  cardScale: 0.98,
  pressInMs: 100,
  pressOutMs: 150,
  /** The tab bar's teal bar sliding to the new tab. */
  tabMs: 200,
  /** A fold opening or closing (height) and its chevron turning. */
  foldMs: 200,
  /** The cart count badge: up to 1.2 in 110 ms, back in 170 ms. */
  popScale: 1.2,
  popUpMs: 110,
  popDownMs: 170,
  /** The cart's Undo bar: how long it stays, and its rise. */
  undoMs: 5000,
  undoInMs: 180,
} as const;

/** Every motion here ends gently (ease-out); read when a motion starts, never at load. */
export const easeOut = () => Easing.out(Easing.cubic);

/** The native driver where there is one (the web build animates in JS). */
export const nativeDriver = (): boolean => Platform.OS !== 'web';

// ---------------------------------------------------------------- Reduce Motion, followed live

let reduced = false;
let started = false;
const listeners = new Set<() => void>();
const setReduced = (v: boolean) => {
  if (v === reduced) return;
  reduced = v;
  listeners.forEach((l) => l());
};

/** One subscription to the system setting for the whole app, made on first use. */
function follow(): void {
  if (started) return;
  started = true;
  try {
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => setReduced(v === true))
      .catch(() => undefined);
    AccessibilityInfo.addEventListener('reduceMotionChanged', (v: boolean) =>
      setReduced(v === true),
    );
  } catch {
    // no AccessibilityInfo (a node test): motion stays on
  }
}

/** Reduce Motion as of now (for a motion started from a handler). */
export function reduceMotionNow(): boolean {
  follow();
  return reduced;
}

const subscribe = (l: () => void) => {
  follow();
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => reduced;

/** Reduce Motion, re-rendering when the person changes it. */
export function useReduceMotionLive(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Tests only: start over (no subscription, motion on). */
export function resetMotionForTest(): void {
  started = false;
  reduced = false;
  listeners.clear();
}

// ---------------------------------------------------------------- the decisions (pure)

/** Where a press takes the scale: down on press-in, back to 1 on press-out; none when reduced. */
export function pressTarget(pressed: boolean, scale: number, reduce: boolean): number | null {
  if (reduce) return null;
  return pressed ? scale : 1;
}

/**
 * The tab bar's teal bar: where it starts on a change of tab (the old tab's place, as an offset
 * from the new one), or null when it simply appears (same tab, first show, reduced motion).
 */
export function tabSlideFrom(
  prev: number | null,
  next: number,
  step: number,
  reduce: boolean,
): number | null {
  if (reduce || prev === null || prev === next || prev < 0 || next < 0 || step <= 0) return null;
  return (prev - next) * step;
}

/**
 * The cart count badge pops when its number changes while it shows (a first show on opening the
 * app does not, nor a badge going away); never with reduced motion. Only this badge counts: no
 * money figure is ever animated.
 */
export function badgePops(
  prev: string | null | undefined,
  next: string | null,
  reduce: boolean,
): boolean {
  return !reduce && prev !== undefined && next !== null && prev !== next;
}

/** LayoutAnimation's settings for a fold (null: no motion). */
export function foldConfig(
  reduce: boolean,
): Parameters<typeof LayoutAnimation.configureNext>[0] | null {
  if (reduce) return null;
  return {
    duration: MOTION.foldMs,
    create: { type: 'easeOut', property: 'opacity' },
    update: { type: 'easeOut' },
    delete: { type: 'easeOut', property: 'opacity' },
  };
}

/**
 * Call just before a fold's state changes (its open or close): the next layout moves to its new
 * height instead of jumping. Nothing waits for it: the change itself happens at once.
 */
export function foldNext(): void {
  const c = foldConfig(reduceMotionNow());
  if (!c) return;
  try {
    LayoutAnimation.configureNext(c);
  } catch {
    // no LayoutAnimation (a node test, or a web build without it): the fold simply jumps
  }
}

// ---------------------------------------------------------------- hooks (null outside a render)

/**
 * An Animated value kept for the component, or null when there is no renderer (the node tests
 * call components as plain functions). Hooks are always called in the same order in a real
 * render; only a test, which has none, takes the null path.
 */
export function useAnimatedValue(initial: number): Animated.Value | null {
  try {
    const ref = useRef<Animated.Value | null>(null);
    if (ref.current === null) ref.current = new Animated.Value(initial);
    return ref.current;
  } catch {
    return null;
  }
}

/** Reduce Motion in a component, false when there is no renderer. */
export function useReduceMotionSafe(): boolean {
  try {
    return useReduceMotionLive();
  } catch {
    return false;
  }
}

/** Animates `v` to `to` (ease-out, native driver where there is one). */
export function animateTo(v: Animated.Value, to: number, ms: number): void {
  Animated.timing(v, {
    toValue: to,
    duration: ms,
    easing: easeOut(),
    useNativeDriver: nativeDriver(),
  }).start();
}

/**
 * A value that turns from 0 (closed) to 1 (open) as `open` changes, for a chevron; jumps when
 * reduced. Null without a renderer.
 */
export function useOpenProgress(open: boolean): Animated.Value | null {
  const v = useAnimatedValue(open ? 1 : 0);
  const reduce = useReduceMotionSafe();
  try {
    useEffect(() => {
      if (!v) return;
      if (reduce) v.setValue(open ? 1 : 0);
      else animateTo(v, open ? 1 : 0, MOTION.foldMs);
    }, [v, open, reduce]);
  } catch {
    return null;
  }
  return v;
}
