import type { ReactNode } from 'react';
import { Modal, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { backIcon } from '../ui/platform';
import { Pressable } from '../ui/Press';
import { READABLE_MAX, centrePad, contentWidth, readableCapped, statusCorner } from '../ui/layout';
import { Icon } from '../account/icons';
import { fontFamily, homeHero, t, TARGET } from '../theme';
import { WideFrame } from '../ui/WideFrame';
import { pressedFx } from '../ui/ds';

/**
 * Ruling 439 (owner 25-11-2026, "full screen like amazon"): the search as its own screen, as in
 * Amazon's app. React Native's own Modal (no new dependency) covers Home and the tab bar; Android
 * Back closes it (`onRequestClose`). On top, in the search band's colours: the back arrow, the box
 * (focused, so the keyboard is up) and clear (×, only with text); under it the search panel fills
 * the white screen. Hook-free: the insets come from the caller.
 */
export function SearchScreen({
  value,
  onChange,
  onSubmit,
  onBack,
  onClear,
  insets,
  hint = 'Search products',
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  /** The back arrow and Android Back. */
  onBack: () => void;
  onClear: () => void;
  insets: { top: number; bottom: number; left: number; right: number };
  hint?: string;
  /** The search panel (recent, Trending, stores, categories; the suggestions while typing). */
  children?: ReactNode;
}) {
  // Ruling 467: on a wide window the search panel is at most READABLE_MAX, centred (the bar's
  // band stays full width); a phone: 0
  const win = useWindowDimensions();
  // Ruling 499 (owner 02-12-2026, "this should be full"): as Ruling 491, the cap only from
  // READABLE_FROM pt of content; the open Duo and a Fold span the width
  const usable = contentWidth(win.width) - insets.left - insets.right;
  const cap = readableCapped(usable) ? centrePad(win.width, usable, READABLE_MAX) : 0;
  // Ruling 495/498: on the Duo (folded or open) the bar's grey band and the page reach the
  // screen edge; the field and the list keep clear of the status corner. Elsewhere the screen
  // keeps its side insets as before.
  const column = statusCorner(win.width, win.height, insets.right) ? insets.right : 0;
  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onBack}
    >
      <WideFrame>
        <View
          style={[
            s.screen,
            {
              paddingTop: insets.top,
              paddingLeft: insets.left,
              paddingRight: column > 0 ? 0 : insets.right,
            },
          ]}
        >
          <View
            style={[
              s.bar,
              cap > 0 && { paddingLeft: 4 + cap, paddingRight: 12 + cap },
              column > 0 && { paddingRight: 12 + column },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              style={({ pressed }) => [s.back, pressed && pressedFx]}
              hitSlop={4}
            >
              <Icon name={backIcon()} size={22} color={t.ink900} />
            </Pressable>
            <View style={s.field}>
              <View style={s.glass}>
                <Icon name="search" size={18} color={t.ink600} />
              </View>
              <TextInput
                autoFocus
                // native keyboard behaviour: the Search key, off while the box is empty
                enablesReturnKeyAutomatically
                inputMode="search"
                submitBehavior="blurAndSubmit"
                value={value}
                onChangeText={onChange}
                onSubmitEditing={onSubmit}
                placeholder={hint}
                placeholderTextColor={t.ink600}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                maxLength={120}
                accessibilityLabel="Search products"
                style={s.input}
              />
              {value !== '' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  onPress={onClear}
                  style={({ pressed }) => [s.clear, pressed && pressedFx]}
                >
                  <Icon name="close" size={18} color={t.ink700} />
                </Pressable>
              )}
            </View>
          </View>
          <View
            style={[
              s.body,
              { paddingBottom: insets.bottom },
              cap > 0 && { paddingLeft: cap, paddingRight: cap },
            ]}
          >
            {children}
          </View>
        </View>
      </WideFrame>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.surface },
  // Search redesign (owner 11-12-2026): white, the field as Home's (grey fill, no edge)
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 4,
    paddingRight: 12,
    paddingVertical: 8,
    backgroundColor: t.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.line300,
  },
  back: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: TARGET,
    paddingLeft: 12,
    borderRadius: 14,
    backgroundColor: homeHero.searchField,
  },
  input: {
    flex: 1,
    minHeight: TARGET,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: t.ink900,
    // owner 11-12-2026: one clean field (no focus box inside the grey pill on the web build)
    outlineWidth: 0,
  },
  glass: { width: 18, flexShrink: 0 },
  clear: { width: TARGET, height: TARGET, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, backgroundColor: t.surface },
});
