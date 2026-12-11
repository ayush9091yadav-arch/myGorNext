import {
  Platform,
  Pressable as RNPressable,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/**
 * Native feel, wave 1 (owner 11-12-2026, "feel like the Flipkart app"): every pressable gives the
 * platform's own feedback.
 *
 * - Android: the Material ripple (a 10% ink state layer drawn over the control, so it shows on the
 *   orange buttons too). A control that sets its own `android_ripple` keeps it.
 * - iOS (and the app's web build): the UIKit highlight, the control dims while held. A control
 *   that already draws its pressed state (a style function, as with `pressedFx`) keeps its own.
 *
 * A drop-in for React Native's Pressable (same props, ref as a prop). Without a renderer (the
 * node tests, where Pressable is the host string) it is that Pressable itself, so trees read the
 * same.
 */
export const RIPPLE = { color: 'rgba(15,17,17,0.10)', foreground: true } as const;

/** The iOS highlight: the control dims to this while held (UIKit buttons dim much the same). */
export const HIGHLIGHT: ViewStyle = { opacity: 0.62 };

/** The props with the platform's press feedback added (pure: for tests and PressScale). */
export function feelProps(p: PressableProps, os: string = Platform.OS): PressableProps {
  if (p.disabled === true) return p;
  if (os === 'android')
    return p.android_ripple === undefined ? { ...p, android_ripple: RIPPLE } : p;
  if (typeof p.style === 'function' || p.style === undefined) return p;
  const own = p.style;
  return {
    ...p,
    style: ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> =>
      pressed ? [own, HIGHLIGHT] : own,
  };
}

function FeelPressable(props: PressableProps) {
  return <RNPressable {...feelProps(props)} />;
}

export const Pressable: typeof RNPressable =
  typeof RNPressable === 'string' || RNPressable === undefined
    ? RNPressable
    : (FeelPressable as unknown as typeof RNPressable);
