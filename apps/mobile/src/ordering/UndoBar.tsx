import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { fontFamily, t, TARGET } from '../theme';
import { MOTION, animateTo, useAnimatedValue, useReduceMotionSafe } from '../ui/motion';
import { createUndoSlot, undoText, type Removed } from './cart-undo';

/**
 * Ruling 547: the cart's Undo bar, hook-free: "Removed <short name>" and an Undo button, dark
 * like a phone's own snackbar, at the foot of the cart (over the tab bar's top edge, never over
 * it). `rise`: its entrance (null: it simply shows, as with Reduce Motion).
 */
export function UndoBarView({
  removed,
  onUndo,
  bottom,
  left = 8,
  right = 8,
  rise = null,
}: {
  removed: Removed;
  onUndo: () => void;
  bottom: number;
  left?: number;
  right?: number;
  rise?: Animated.Value | null;
}) {
  const place = { bottom, left, right };
  const body = (
    <>
      <Text style={u.text} numberOfLines={1}>
        {undoText(removed)}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Undo, put ${removed.name} back in the cart`}
        onPress={onUndo}
        hitSlop={4}
        style={({ pressed }) => [u.btn, pressed && u.btnOn]}
      >
        <Text style={u.btnText}>Undo</Text>
      </Pressable>
    </>
  );
  if (!rise)
    return (
      <View style={[u.bar, place]} accessibilityLiveRegion="polite" testID="undo-bar">
        {body}
      </View>
    );
  return (
    <Animated.View
      style={[
        u.bar,
        place,
        {
          opacity: rise,
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          ],
        },
      ]}
      accessibilityLiveRegion="polite"
      testID="undo-bar"
    >
      {body}
    </Animated.View>
  );
}

/** The bar with its entrance; rises in 180 ms (none with Reduce Motion). */
export function UndoBar(props: {
  removed: Removed;
  onUndo: () => void;
  bottom: number;
  left?: number;
  right?: number;
}) {
  const reduce = useReduceMotionSafe();
  const rise = useAnimatedValue(reduce ? 1 : 0);
  const key = props.removed;
  useEffect(() => {
    if (!rise) return;
    if (reduce) rise.setValue(1);
    else {
      rise.setValue(0);
      animateTo(rise, 1, MOTION.undoInMs);
    }
  }, [rise, reduce, key]);
  return <UndoBarView {...props} rise={reduce ? null : rise} />;
}

/** The latest removal for a screen, cleared after 5 s and when the screen goes. */
export function useUndoSlot(): {
  removed: Removed | null;
  offer: (r: Removed) => void;
  take: () => Removed | null;
  clear: () => void;
} {
  const [removed, setRemoved] = useState<Removed | null>(null);
  const slot = useRef<ReturnType<typeof createUndoSlot> | null>(null);
  slot.current ??= createUndoSlot(setRemoved);
  const s = slot.current;
  useEffect(() => () => s.clear(), [s]);
  return { removed, offer: s.offer, take: s.take, clear: s.clear };
}

const u = StyleSheet.create({
  bar: {
    position: 'absolute',
    zIndex: 60,
    elevation: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 6,
    borderRadius: 8,
    backgroundColor: t.ink900,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  text: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, color: '#FFFFFF' },
  btn: {
    minHeight: TARGET,
    minWidth: TARGET,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  btnOn: { backgroundColor: 'rgba(255,255,255,0.12)' },
  btnText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.gold400 },
});
