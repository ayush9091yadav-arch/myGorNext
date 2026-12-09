import type { ReactNode } from 'react';
import { Animated, View } from 'react-native';
import { useOpenProgress } from './motion';

/**
 * Ruling 547: a fold's chevron turning with the fold (200 ms, ease-out, native driver) instead of
 * jumping; with Reduce Motion on it jumps as before. `closed` / `open`: its angle each way
 * ("90deg" points down, "-90deg" up). Without a renderer (node tests) a plain View at the angle.
 */
export function Turn({
  open,
  closed: from,
  opened: to,
  children,
}: {
  open: boolean;
  closed: string;
  opened: string;
  children: ReactNode;
}) {
  const p = useOpenProgress(open);
  if (!p) return <View style={{ transform: [{ rotate: open ? to : from }] }}>{children}</View>;
  const rotate = p.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}
