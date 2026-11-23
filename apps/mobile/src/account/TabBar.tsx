import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontFamily, t } from '../theme';
import { Icon, type IconName } from './icons';
import { TAB_LABEL, type Tab } from './model';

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
 * The bottom tab bar per the kit (study 1.19, Ruling 211; amends C23): white, 56pt plus the
 * bottom inset, a 1pt hairline on top. Every icon and label is black (#171717); the open tab has
 * a filled icon, a semibold label (still black: amber text on white is 2.1:1) and a 4 x 43 amber
 * bar with rounded ends on the top edge. Labels always show.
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
  return (
    <View
      accessibilityRole="tablist"
      style={[
        s.bar,
        { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {tabs.map((tab) => {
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
            style={s.tab}
          >
            {on && <View style={s.marker} testID="tab-marker" />}
            <View>
              <Icon name={TAB_ICON[tab]} size={24} color={t.ink900} filled={on} />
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
      })}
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
  tab: {
    flex: 1,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  marker: {
    position: 'absolute',
    top: -1,
    width: 43,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.amber500,
  },
  label: { fontFamily: fontFamily.medium, fontSize: 11, color: t.ink900 },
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
  labelOn: { fontFamily: fontFamily.semibold, color: t.ink900 },
});
