import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { az } from '../amazon';
import { fontFamily, t } from '../theme';
import { Icon, type IconName } from './icons';
import { TAB_LABEL, type Tab } from './model';
import { TABS_MAX, isShortWide, isWide } from '../ui/layout';

const TAB_ICON: Record<Tab, IconName> = {
  home: 'home',
  shop: 'shop',
  cart: 'cart',
  account: 'account',
};

/** The Cart tab's count: lines in the cart, "99+" past 99; null when empty. */
export const tabBadge = (n: number): string | null => (n <= 0 ? null : n > 99 ? '99+' : String(n));

/**
 * Ruling 348: Home · Shop · Cart · You (the Amazon India pattern); the Cart tab carries a small
 * amber count of its lines.
 *
 * The bottom tab bar (owner 27-11-2026, Amazon's own): white, 54 pt plus the bottom inset, a
 * hairline on top, 24 pt outline icons and 11 pt labels in black; the open tab in Amazon's teal
 * (#007185, 5.2:1 on white) with a 3 x 48 teal bar on its top edge. Labels always show.
 */
export function TabBar({
  tabs,
  current,
  onPick,
  cartLines = 0,
}: {
  tabs: readonly Tab[];
  current: Tab;
  onPick: (tab: Tab) => void;
  /** Lines in the cart, for the Cart tab's badge. */
  cartLines?: number;
}) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const wide = isWide(win.width);
  // Ruling 470: a short wide window (landscape) gets a compact bar; a wide one groups its tabs
  const short = isShortWide(win.width, win.height);
  const items = tabs.map((tab) => {
    const on = tab === current;
    const badge = tab === 'cart' ? tabBadge(cartLines) : null;
    return (
      <Pressable
        key={tab}
        accessibilityRole="tab"
        accessibilityLabel={
          badge
            ? `${TAB_LABEL[tab]}, ${cartLines} ${cartLines === 1 ? 'item' : 'items'}`
            : TAB_LABEL[tab]
        }
        accessibilityState={{ selected: on }}
        onPress={() => onPick(tab)}
        style={[s.tab, short && s.tabShort]}
      >
        {on && <View style={s.marker} testID="tab-marker" />}
        <View>
          <Icon name={TAB_ICON[tab]} size={24} color={on ? az.link : t.ink900} />
          {badge && (
            <View
              style={s.badge}
              testID="tab-badge"
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={s.badgeText}>{badge}</Text>
            </View>
          )}
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={[s.label, tabs.length > 5 && s.labelSix, on && s.labelOn]}
        >
          {TAB_LABEL[tab]}
        </Text>
      </Pressable>
    );
  });
  return (
    <View
      accessibilityRole="tablist"
      style={[
        s.bar,
        wide && s.barWide,
        { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {wide ? <View style={s.tabsWide}>{items}</View> : items}
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.line300,
    backgroundColor: t.surface,
  },
  barWide: { justifyContent: 'center' },
  tabsWide: { flex: 1, flexDirection: 'row', maxWidth: TABS_MAX },
  tabShort: { height: 46 },
  tab: {
    flex: 1,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  marker: {
    position: 'absolute',
    top: -1,
    width: 48,
    height: 3,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: az.link,
  },
  label: { fontFamily: fontFamily.regular, fontSize: 11, color: t.ink900 },
  /** Six tabs (Ruling 130): "Outstanding" fits 65 pt at 390 without being cut. */
  labelSix: { fontSize: 10.5, letterSpacing: -0.2 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: t.amber500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fontFamily.bold, fontSize: 11, color: t.ink900 },
  labelOn: { fontFamily: fontFamily.semibold, color: az.link },
});
