import type { Ref } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { bleedRight, scrollPadRight } from './layout';
import { useRightInset } from './useLayout';

/**
 * Ruling 478: backgrounds run to the screen edge under the right safe area (the open Duo's status
 * column) while content stays inside it. Screens sit in a layer padded by the inset (StackView);
 * a white band uses `Band` (or `useBleed`) to reach the edge again, and a scroller uses
 * `EdgeScroll`. With no inset (a phone) every one of these is its plain View / ScrollView.
 */
export function useBleed(): (style?: StyleProp<ViewStyle>) => StyleProp<ViewStyle> {
  const inset = useRightInset();
  return (style) => {
    const b = bleedRight(inset, StyleSheet.flatten(style) ?? undefined);
    return b ? [style, b] : style;
  };
}

/**
 * For a bar placed absolutely at the foot of a screen (left 0, right 0): its right edge goes out
 * `inset` to the screen edge and its right padding grows by the same, so its content stays put.
 */
export function useEdgePad(): (base: StyleProp<ViewStyle>) => StyleProp<ViewStyle> {
  const inset = useRightInset();
  return (base) => {
    const pad = scrollPadRight(inset, StyleSheet.flatten(base) ?? undefined);
    return pad === null ? undefined : { right: -inset, paddingRight: pad };
  };
}

/** A View whose background reaches the screen edge (its content stays where it was). */
export function Band({ style, ...rest }: ViewProps) {
  const bleed = useBleed();
  return <View {...rest} style={bleed(style)} />;
}

/**
 * A ScrollView whose frame reaches the screen edge: the page background and a rail's cards run
 * under the safe area, and its content is padded so nothing rests there at rest.
 */
export function EdgeScroll({
  style,
  contentContainerStyle,
  ...rest
}: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) {
  const inset = useRightInset();
  const pad = scrollPadRight(inset, StyleSheet.flatten(contentContainerStyle) ?? undefined);
  return (
    <ScrollView
      {...rest}
      style={inset > 0 ? [style, { marginRight: -inset }] : style}
      contentContainerStyle={
        pad === null ? contentContainerStyle : [contentContainerStyle, { paddingRight: pad }]
      }
    />
  );
}
