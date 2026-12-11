import { useCallback, useContext, useEffect, useRef, type Ref } from 'react';
import { TabScroll, registerTop } from './tabTop';
import {
  FlatList,
  ScrollView,
  type FlatListProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { bleedRight, scrollPadRight } from './layout';
import { setPageScrolled, useBottomInset, useRightInset, useStatusCorner } from './useLayout';

/**
 * Ruling 478: backgrounds run to the screen edge under the right safe area (the open Duo's status
 * column) while content stays inside it. Screens sit in a layer padded by the inset (StackView);
 * a white band uses `Band` (or `useBleed`) to reach the edge again, and a scroller uses
 * `EdgeScroll`. With no inset (a phone) every one of these is its plain View / ScrollView.
 */
export function useBleed(): (style?: StyleProp<ViewStyle>) => StyleProp<ViewStyle> {
  const inset = useRightInset();
  return (style) => {
    const flat = StyleSheet.flatten(style) ?? undefined;
    // redesign 09-12: a card (rounded, inset from the edges) is not a band; it stays inside the
    // safe area with both corners showing, so it never runs under the right inset
    if (typeof flat?.borderRadius === 'number' && flat.borderRadius > 0) return style;
    const b = bleedRight(inset, flat);
    return b ? [style, b] : style;
  };
}

/**
 * For a bar placed absolutely at the foot of a screen (left 0, right 0): its right edge goes out
 * `inset` to the screen edge and its right padding grows by the same, so its content stays put.
 */
export function useEdgePad(): (base: StyleProp<ViewStyle>) => StyleProp<ViewStyle> {
  const inset = useRightInset();
  const bottom = useBottomInset();
  return (base) => {
    const flat = StyleSheet.flatten(base) ?? undefined;
    const pad = scrollPadRight(inset, flat);
    const side = pad === null ? null : { right: -inset, paddingRight: pad };
    if (bottom <= 0) return side ?? undefined;
    // Ruling 490: the bar reaches the window's foot; its content stays above the home indicator
    const own = Number(flat?.paddingBottom ?? flat?.paddingVertical ?? flat?.padding ?? 0);
    return { ...(side ?? {}), paddingBottom: own + bottom };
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
export function EdgeScroll(props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) {
  const ref = useTopRef(props.horizontal !== true, props.ref, (n) =>
    (n as ScrollViewInstance | null)?.scrollTo?.({ y: 0, animated: true }),
  );
  return <ScrollView {...useEdgeScrollProps(props)} ref={ref} />;
}

/**
 * Native feel: a vertical page scroller inside a tab registers "to the top" for a tap on the open
 * tab (ui/tabTop). Forwards the caller's own ref. Without a renderer it is the caller's ref.
 */
function useTopRef<N>(
  vertical: boolean,
  own: Ref<N> | undefined,
  top: (node: unknown) => void,
): Ref<N> | undefined {
  try {
    const tab = useContext(TabScroll);
    const node = useRef<unknown>(null);
    useEffect(
      () => (tab !== null && vertical ? registerTop(tab, () => top(node.current)) : undefined),
      [tab, vertical],
    );
    return useCallback(
      (n: N | null) => {
        node.current = n;
        if (typeof own === 'function') own(n);
        else if (own && typeof own === 'object') (own as { current: N | null }).current = n;
      },
      [own],
    );
  } catch {
    return own;
  }
}

/**
 * Deep review F9: `EdgeScroll` as a virtualised list (FlatList), for the long lists (Documents,
 * Outstanding, Notifications): only the rows near the screen are drawn. The same edge rules.
 */
export function EdgeList<T>(props: FlatListProps<T> & { ref?: Ref<FlatList<T>> }) {
  const ref = useTopRef(props.horizontal !== true, props.ref, (n) =>
    (n as FlatList<T> | null)?.scrollToOffset?.({ offset: 0, animated: true }),
  );
  return <FlatList {...useEdgeScrollProps(props)} ref={ref} />;
}

/** The edge rules of a page scroller (EdgeScroll, EdgeList) applied to its props. */
function useEdgeScrollProps<P extends ScrollViewProps>({
  style,
  contentContainerStyle,
  onScroll,
  scrollEventThrottle,
  ...rest
}: P): P {
  // Ruling 496: on the folded Duo a page scroller reports whether it is scrolled (the shell then
  // caps the strip beside the status column, and clears the flag when the page changes)
  const column = useStatusCorner();
  const vertical = rest.horizontal !== true;
  const watch = column > 0 && vertical;
  const inset = useRightInset();
  const bottom = useBottomInset();
  const flat = StyleSheet.flatten(contentContainerStyle) ?? undefined;
  const pad = scrollPadRight(inset, flat);
  // Ruling 490: on the rail the scroller reaches the window's foot; its end stays above the
  // home indicator
  // Ruling 511: only a vertical page scroller; a sideways rail or chip row padded by the inset left
  // an empty band under it (Orders, Documents, grids, Outstanding)
  const foot =
    bottom > 0 && vertical
      ? {
          paddingBottom:
            Number(flat?.paddingBottom ?? flat?.paddingVertical ?? flat?.padding ?? 0) + bottom,
        }
      : null;
  return {
    // native feel (owner 11-12-2026): a sideways row stops quickly after a flick, as native
    // carousels do (a row may still pass its own)
    ...(vertical ? null : { decelerationRate: 'fast' as const }),
    ...rest,
    onScroll: watch
      ? (e: NativeSyntheticEvent<NativeScrollEvent>) => {
          setPageScrolled(
            e.nativeEvent.contentOffset.y > 4,
            (e.nativeEvent as { target?: unknown }).target ?? e.currentTarget,
          );
          onScroll?.(e);
        }
      : onScroll,
    scrollEventThrottle: watch ? (scrollEventThrottle ?? 32) : scrollEventThrottle,
    style: inset > 0 ? [style, { marginRight: -inset }] : style,
    contentContainerStyle:
      pad === null && foot === null
        ? contentContainerStyle
        : [contentContainerStyle, pad === null ? null : { paddingRight: pad }, foot],
  } as P;
}
