import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { az } from '../amazon';
import { fontFamily, t } from '../theme';
import { Icon, type IconName } from './icons';
import { TAB_LABEL, type Tab } from './model';
import { RAIL_WIDTH, hasRail, statusColumn } from '../ui/layout';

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
 *
 * Ruling 471: from a 600 pt window the same component is a left rail (80 pt, full height, the
 * same tabs and colours, a 3 pt teal bar on the open tab's left edge). One tree always: only
 * styles change, so a fold or unfold never remounts the screens beside it.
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
  const rail = hasRail(win.width);
  // Ruling 495: the status column ends well above the bar, so the bar spans the full width
  const barRight = statusColumn(win.width, win.height, insets.right) ? 0 : insets.right;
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
        style={[s.tab, rail && s.tabRail]}
      >
        {on && <View style={rail ? s.markerRail : s.marker} testID="tab-marker" />}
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
      style={
        rail
          ? [
              s.rail,
              {
                paddingTop: insets.top + 8,
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                width: RAIL_WIDTH + insets.left,
              },
            ]
          : [
              s.bar,
              {
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                paddingRight: barRight,
              },
            ]
      }
    >
      {items}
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
  /** Ruling 471: the left rail, over the page's left edge, full height. */
  rail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'column',
    alignItems: 'stretch',
    borderRightWidth: 1,
    borderRightColor: t.line300,
    backgroundColor: t.surface,
  },
  tabRail: { flex: 0, height: 64 },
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
  /** The open tab's bar on the rail: 3 pt on the item's left edge. */
  markerRail: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderTopRightRadius: 2,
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
