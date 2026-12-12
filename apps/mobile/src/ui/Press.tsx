import { useRef, type ReactNode } from 'react';
import {
  Platform,
  Pressable as RNPressable,
  StyleSheet,
  View,
  processColor,
  type GestureResponderEvent,
  type PressableAndroidRippleConfig,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { loadViewCommands, type ViewCommands } from './viewCommands';

/**
 * Native feel, wave 1 (owner 11-12-2026, "feel like the Flipkart app"): every pressable gives the
 * platform's own feedback.
 *
 * - Android: the Material ripple (a 10% ink state layer drawn over the control, so it shows on the
 *   orange buttons too). A control that sets its own `android_ripple` keeps it.
 * - iOS (and the app's web build): the UIKit highlight, the control dims while held. A control
 *   that already draws its pressed state (a style function, as with `pressedFx`) keeps its own.
 *
 * Android review (owner 11-12-2026, "not the component's shape"): React Native draws
 * `android_ripple` with a square mask and never clips it to `borderRadius`, so a rounded button,
 * tile or chip showed a grey rectangle. A control whose style has a corner radius now draws the
 * ripple in a layer of its own, clipped to the same corners (`ShapeRipple`); square controls keep
 * React Native's ripple.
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

const RADIUS_KEYS = [
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderTopStartRadius',
  'borderTopEndRadius',
  'borderBottomStartRadius',
  'borderBottomEndRadius',
] as const;

type Corners = Partial<Record<(typeof RADIUS_KEYS)[number], number>>;

const flat = (style: PressableProps['style']): ViewStyle => {
  const at = typeof style === 'function' ? style({ pressed: false }) : style;
  return (StyleSheet.flatten(at as StyleProp<ViewStyle>) ?? {}) as ViewStyle;
};

/**
 * The corners a control's ripple must keep to: its style's radii (at rest), or null for a square
 * control (React Native's own ripple is right there). Pure, for tests.
 */
export function rippleCorners(style: PressableProps['style']): Corners | null {
  const f = flat(style) as Record<string, unknown>;
  const out: Corners = {};
  let round = false;
  for (const k of RADIUS_KEYS) {
    const v = f[k];
    if (typeof v === 'number' && v > 0) {
      out[k] = v;
      round = true;
    }
  }
  return round ? out : null;
}

let commands: ViewCommands | null | undefined;
/** The host View's ripple commands; loaded on first use (none on the web). */
function viewCommands(): ViewCommands | null {
  if (commands === undefined) commands = loadViewCommands();
  return commands;
}

type RippleConfig = PressableAndroidRippleConfig;

/** A control that wants no ripple at all (it draws its own, as the Android tab bar does). */
export const NO_RIPPLE: PressableAndroidRippleConfig = { color: 'transparent' };

/**
 * The native ripple description (as React Native's Pressable sends it). Android review
 * 11-12-2026: a key the native side reads as a number must be left out when unset, never null:
 * `rippleRadius: null` threw in ReactDrawableHelper (getDouble on null) and took the app down on
 * its first screen. Pure, for tests.
 */
export function rippleNative(ripple: RippleConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: 'RippleAndroid',
    color: processColor(ripple.color ?? RIPPLE.color),
    borderless: false,
  };
  if (typeof ripple.radius === 'number') out['rippleRadius'] = ripple.radius;
  if (typeof ripple.alpha === 'number') out['alpha'] = ripple.alpha;
  return out;
}

/**
 * A rounded control's Android ripple: a layer over the control, clipped to its corners, whose
 * pressed state follows the press (hotspot at the finger). Null when it cannot apply (not Android,
 * a square control, a borderless ripple, no renderer, or the host commands are missing), and the
 * control keeps React Native's ripple.
 */
export function useShapeRipple(
  style: PressableProps['style'],
  ripple: RippleConfig | null | undefined,
  disabled: boolean,
  /** A fixed spot for the ripple to start from (a tab's indicator: its centre). */
  hotspot?: { x: number; y: number },
): {
  layer: ReactNode;
  onPressIn: (e: GestureResponderEvent) => void;
  onPressMove: (e: GestureResponderEvent) => void;
  onPressOut: () => void;
} | null {
  let ref: { current: unknown } | null = null;
  try {
    ref = useRef<unknown>(null);
  } catch {
    return null;
  }
  if (Platform.OS !== 'android' || disabled || !ripple || ripple === NO_RIPPLE || ripple.borderless)
    return null;
  const corners = rippleCorners(style);
  const cmd = corners ? viewCommands() : null;
  if (!corners || !cmd) return null;
  const r = ref;
  const f = flat(style);
  const bw = typeof f.borderWidth === 'number' ? f.borderWidth : 0;
  // the layer sits inside the border, so its corners are the radius less the border
  const inner: Corners = {};
  for (const [k, v] of Object.entries(corners)) inner[k as keyof Corners] = Math.max(0, v - bw);
  const native = rippleNative(ripple);
  const layer = (
    <View
      key="shape-ripple"
      pointerEvents="none"
      collapsable={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, inner, { overflow: 'hidden' }]}
    >
      <View
        ref={(v: unknown) => {
          r.current = v;
        }}
        collapsable={false}
        style={StyleSheet.absoluteFill}
        {...({ nativeForegroundAndroid: native } as object)}
      />
    </View>
  );
  const at = (e: GestureResponderEvent) => {
    const v = r.current;
    if (!v) return;
    if (hotspot) cmd.hotspotUpdate(v, hotspot.x, hotspot.y);
    else cmd.hotspotUpdate(v, e.nativeEvent.locationX ?? 0, e.nativeEvent.locationY ?? 0);
  };
  return {
    layer,
    onPressIn: (e) => {
      at(e);
      if (r.current) cmd.setPressed(r.current, true);
    },
    onPressMove: at,
    onPressOut: () => {
      if (r.current) cmd.setPressed(r.current, false);
    },
  };
}

/** Children with a layer drawn over them (a children function keeps its pressed state). */
export function withLayer(children: PressableProps['children'], layer: ReactNode) {
  if (!layer) return children;
  return typeof children === 'function' ? (
    (s: PressableStateCallbackType) => (
      <>
        {children(s)}
        {layer}
      </>
    )
  ) : (
    <>
      {children}
      {layer}
    </>
  );
}

function FeelPressable(props: PressableProps) {
  const p = feelProps(props);
  const shape = useShapeRipple(p.style, p.android_ripple, p.disabled === true);
  if (p.android_ripple === NO_RIPPLE) return <RNPressable {...p} android_ripple={undefined} />;
  if (!shape) return <RNPressable {...p} />;
  return (
    <RNPressable
      {...p}
      android_ripple={undefined}
      onPressIn={(e) => {
        shape.onPressIn(e);
        p.onPressIn?.(e);
      }}
      onPressMove={(e) => {
        shape.onPressMove(e);
        p.onPressMove?.(e);
      }}
      onPressOut={(e) => {
        shape.onPressOut();
        p.onPressOut?.(e);
      }}
    >
      {withLayer(p.children, shape.layer)}
    </RNPressable>
  );
}

export const Pressable: typeof RNPressable =
  typeof RNPressable === 'string' || RNPressable === undefined
    ? RNPressable
    : (FeelPressable as unknown as typeof RNPressable);
