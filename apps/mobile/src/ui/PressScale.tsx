import { useState, type ComponentType } from 'react';
import {
  Animated,
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useShapeRipple, withLayer } from './Press';
import { MOTION, animateTo, pressTarget, useAnimatedValue, useReduceMotionSafe } from './motion';

/**
 * Ruling 547: a Pressable that sinks a little while pressed (to 0.97 for a button, 0.98 for a
 * card) and comes back when let go: 100 ms in, 150 ms out, ease-out, native driver. The tap acts
 * on release as before (nothing waits for the motion); the pressed colours stay as they were.
 * With Reduce Motion on it never scales. A drop-in for Pressable: same props, same style
 * function. Without a renderer (the node tests) it is the plain Pressable.
 */
export type PressScaleProps = PressableProps & {
  /** How far it sinks (default `MOTION.pressScale`; cards pass `MOTION.cardScale`). */
  scale?: number;
};

let animated: ComponentType<PressableProps> | null = null;
/** Made on first press-able render (never at import, so node tests need no Animated). */
function animatedPressable(): ComponentType<PressableProps> {
  animated ??= Animated.createAnimatedComponent(
    Pressable,
  ) as unknown as ComponentType<PressableProps>;
  return animated;
}

function usePressed(): [boolean, (v: boolean) => void] | null {
  try {
    return useState(false);
  } catch {
    return null;
  }
}

export function PressScale({ scale = MOTION.pressScale, ...props }: PressScaleProps) {
  const v = useAnimatedValue(1);
  const reduce = useReduceMotionSafe();
  const state = usePressed();
  // Android review 11-12-2026: a rounded control's ripple keeps to its corners
  const shape = useShapeRipple(
    props.style,
    // owner 12-12-2026: no grey press tint; the sink is the feedback (a control's own ripple stays)
    props.android_ripple,
    props.disabled === true,
  );
  if (!v || !state) return <Pressable {...props} />;
  const [pressed, setPressed] = state;
  const { style, children, onPressIn, onPressOut, ...rest } = props;
  const at: PressableStateCallbackType = { pressed } as PressableStateCallbackType;
  const own = typeof style === 'function' ? style(at) : style;
  const go = (down: boolean) => {
    const to = pressTarget(down, scale, reduce);
    if (to === null) v.setValue(1);
    else animateTo(v, to, down ? MOTION.pressInMs : MOTION.pressOutMs);
  };
  const AP = animatedPressable();
  return (
    <AP
      // native feel: the Material ripple on Android under the sink (iOS has the sink alone)
      {...rest}
      android_ripple={shape ? undefined : rest.android_ripple}
      onPressIn={(e: GestureResponderEvent) => {
        shape?.onPressIn(e);
        setPressed(true);
        go(true);
        onPressIn?.(e);
      }}
      onPressMove={(e: GestureResponderEvent) => {
        shape?.onPressMove(e);
        rest.onPressMove?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        shape?.onPressOut();
        setPressed(false);
        go(false);
        onPressOut?.(e);
      }}
      style={[own, { transform: [{ scale: v }] }] as unknown as StyleProp<ViewStyle>}
    >
      {withLayer(typeof children === 'function' ? children(at) : children, shape?.layer)}
    </AP>
  );
}
