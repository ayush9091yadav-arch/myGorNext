import { useEffect, useRef, useState, type ComponentRef, type Ref } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Press';
import { fontFamily, t, TARGET } from '../theme';
import { foldNext } from '../ui/motion';
import { createUndoSlot, undoName, type Removed } from './cart-undo';

/**
 * Ruling 547, amended by Ruling 551 (owner 09-12-2026: "the undo is in black which looks out of
 * place"): the cart's Undo, hook-free, as Amazon shows it. In the removed line's slot a plain
 * white row: "<name> was removed from your cart." and an **Undo** link (44 pt). No fill, no
 * timer, nothing floating. `bare`: no divider (the row alone over the empty cart).
 */
export function UndoRowView({
  removed,
  onUndo,
  bare = false,
  rowRef,
}: {
  removed: Removed;
  onUndo: () => void;
  bare?: boolean;
  /** The screen measures the row to keep it in view (Ruling 551). */
  rowRef?: Ref<ComponentRef<typeof View>>;
}) {
  return (
    <View ref={rowRef} style={[u.row, bare && u.bare]} testID="undo-row">
      <Text
        style={u.text}
        numberOfLines={2}
        accessibilityLabel={`${removed.name} was removed from your cart.`}
      >
        <Text style={u.name}>{undoName(removed)}</Text> was removed from your cart.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Undo, put ${removed.name} back in the cart`}
        onPress={onUndo}
        style={u.btn}
      >
        {({ pressed }) => <Text style={[u.link, pressed && u.linkOn]}>Undo</Text>}
      </Pressable>
    </View>
  );
}

/**
 * The latest removal for a screen (Ruling 551): no timer; it goes on Undo, on the next change of
 * the list of lines, or when the screen goes. Every show and fold is a LayoutAnimation (none with
 * Reduce Motion, nor on the web build).
 */
export function useUndoSlot(): {
  removed: Removed | null;
  offer: (r: Removed) => void;
  take: () => Removed | null;
  clear: () => void;
} {
  const [removed, setRemoved] = useState<Removed | null>(null);
  const slot = useRef<ReturnType<typeof createUndoSlot> | null>(null);
  const live = useRef(true);
  slot.current ??= createUndoSlot((r) => {
    // leaving: nothing animates and no state is set after the screen went
    if (!live.current) return;
    foldNext();
    setRemoved(r);
  });
  const s = slot.current;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      s.clear();
    };
  }, [s]);
  return { removed, offer: s.offer, take: s.take, clear: s.clear };
}

const u = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
    minHeight: 56,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  bare: { borderBottomWidth: 0 },
  text: { flex: 1, fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: t.ink700 },
  name: { fontFamily: fontFamily.medium, color: t.ink900 },
  btn: {
    minHeight: TARGET,
    minWidth: TARGET,
    paddingHorizontal: 12,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  link: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 20, color: t.link },
  linkOn: { color: t.linkPressed },
});
