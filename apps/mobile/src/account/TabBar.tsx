import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontFamily, t } from '../theme';
import { Icon, type IconName } from './icons';
import { TAB_LABEL, type Tab } from './model';

const TAB_ICON: Record<Tab, IconName> = {
  home: 'home',
  shop: 'shop',
  outstanding: 'dues',
  ledger: 'ledger',
  documents: 'documents',
  account: 'account',
};

/**
 * C23: the bottom tab bar. The open tab has a 3 x 32 amber marker on the top edge and a filled
 * icon; labels always show. 56pt tall plus the bottom inset.
 */
export function TabBar({
  tabs,
  current,
  onPick,
}: {
  tabs: readonly Tab[];
  current: Tab;
  onPick: (tab: Tab) => void;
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
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={TAB_LABEL[tab]}
            accessibilityState={{ selected: on }}
            onPress={() => onPick(tab)}
            style={s.tab}
          >
            {on && <View style={s.marker} testID="tab-marker" />}
            <Icon name={TAB_ICON[tab]} size={24} color={on ? t.ink900 : t.ink600} filled={on} />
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
    width: 32,
    height: 3,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: t.amber500,
  },
  label: { fontFamily: fontFamily.medium, fontSize: 11, color: t.ink600 },
  /** Six tabs (Ruling 130): "Outstanding" fits 65 pt at 390 without being cut. */
  labelSix: { fontSize: 10.5, letterSpacing: -0.2 },
  labelOn: { fontFamily: fontFamily.semibold, color: t.ink900 },
});
