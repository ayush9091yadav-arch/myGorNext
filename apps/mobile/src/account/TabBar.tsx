import { TEXT_CAP } from '../ui/ds';
import { scrollTabToTop } from '../ui/tabTop';
import { blurView } from '../native/optional';
import { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Pressable } from '../ui/Press';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { az } from '../amazon';
import { fontFamily, tabBar, t } from '../theme';
import { Icon, type IconName } from './icons';
import { TAB_LABEL, type Tab } from './model';
import { RAIL_WIDTH, hasRail, statusColumn } from '../ui/layout';
import {
  MOTION,
  animateTo,
  badgePops,
  easeInOut,
  easeOut,
  nativeDriver,
  tabSlideFrom,
  useAnimatedValue,
  useReduceMotionSafe,
} from '../ui/motion';
import { pressedFx } from '../ui/ds';

/** The rail's item height (s.tabRail), the step its bar slides by. */
const RAIL_STEP = 64;

/**
 * Ruling 547: the teal bar slides from the old tab to the new one (200 ms, ease-out, native
 * driver). Returns the offset to draw it at, or null without a renderer (node tests). The bar
 * is placed at its old spot in the same render the tab changes, so the first frame never shows
 * it at the new tab; the tab itself opens at once.
 */
function useTabSlide(index: number, step: number): Animated.Value | null {
  const v = useAnimatedValue(0);
  const reduce = useReduceMotionSafe();
  try {
    const prev = useRef<number | null>(null);
    // the offset still to slide from; kept in a ref so a repeated render cannot lose it
    const pending = useRef<number | null>(null);
    if (prev.current !== index) {
      const from = tabSlideFrom(prev.current, index, step, reduce);
      prev.current = index;
      pending.current = from;
      if (v) v.setValue(from ?? 0);
    }
    useEffect(() => {
      const from = pending.current;
      pending.current = null;
      if (v && from !== null) animateTo(v, 0, MOTION.tabMs, easeInOut());
    }, [v, index]);
  } catch {
    return null;
  }
  return v;
}

/**
 * Ruling 547: the cart count badge pops (to 1.2 and back, 280 ms) when its number changes. The
 * only counter that moves: money is never animated. Null without a renderer.
 */
function useBadgePop(badge: string | null): Animated.Value | null {
  const v = useAnimatedValue(1);
  const reduce = useReduceMotionSafe();
  try {
    const prev = useRef<string | null | undefined>(undefined);
    // a count of pops asked for, so a repeated render neither loses nor repeats one
    const pops = useRef(0);
    if (prev.current !== badge) {
      if (badgePops(prev.current, badge, reduce)) pops.current += 1;
      prev.current = badge;
    }
    const n = pops.current;
    useEffect(() => {
      if (!v || n === 0) return;
      v.setValue(1);
      Animated.sequence([
        Animated.timing(v, {
          toValue: MOTION.popScale,
          duration: MOTION.popUpMs,
          easing: easeOut(),
          useNativeDriver: nativeDriver(),
        }),
        Animated.timing(v, {
          toValue: 1,
          duration: MOTION.popDownMs,
          easing: easeOut(),
          useNativeDriver: nativeDriver(),
        }),
      ]).start();
    }, [v, n]);
  } catch {
    return null;
  }
  return v;
}

const TAB_ICON: Record<Tab, IconName> = {
  home: 'home',
  shop: 'shop',
  cart: 'cart',
  account: 'account',
};

/**
 * The Cart tab's count: units in the cart (L1, UX review 09-12-2026: the same count as the cart's
 * "Subtotal (N items)"), "99+" past 99; null when empty.
 */
export const tabBadge = (n: number): string | null => (n <= 0 ? null : n > 99 ? '99+' : String(n));

/** The phone bar's look: an iOS floating pill, or Android's Material 3 bar. */
export type BarLook = 'pill' | 'material';

/**
 * Home hero redesign (owner 11-12-2026): iOS gets the floating pill, Android the Material 3 bar.
 * The web build (and the preview's captures) shows the pill; `?bar=android` shows the other.
 */
export function barLook(os: string = Platform.OS): BarLook {
  if (os === 'android') return 'material';
  const search = (globalThis as { location?: { search?: string } }).location?.search ?? '';
  if (os === 'web' && /[?&]bar=android\b/.test(search)) return 'material';
  return 'pill';
}

/** The pill's side inset and its gap above the home indicator. */
const PILL_SIDE = 16;

/**
 * Ruling 348: Home · Shop · Cart · You (the Amazon India pattern); the Cart tab carries a small
 * amber count of its units (L1, UX review 09-12-2026; was its lines).
 *
 * The bottom tab bar (owner 27-11-2026, Amazon's own): white, 54 pt plus the bottom inset, a
 * hairline on top, 24 pt outline icons and 11 pt labels in black; the open tab in Amazon's teal
 * (#007185, 5.2:1 on white) with a 3 x 48 teal bar on its top edge. Labels always show.
 *
 * Ruling 471: from a 600 pt window the same component is a left rail (80 pt, full height, the
 * same tabs and colours, a 3 pt teal bar on the open tab's left edge). One tree always: only
 * styles change, so a fold or unfold never remounts the screens beside it.
 */
/**
 * Owner 11-12-2026: the iOS pill floats over the screens (content scrolls behind it, no grey band).
 * The room the page scrollers keep at their foot so the last item clears it: the pill (64), the
 * gap above it and under it, and a little air.
 */
export const pillSpace = (insetBottom: number): number =>
  6 + 64 + Math.max(insetBottom - 6, 10) + 12;

export function TabBar({
  tabs,
  current,
  onPick,
  cartUnits = 0,
}: {
  tabs: readonly Tab[];
  current: Tab;
  onPick: (tab: Tab) => void;
  /** Units in the cart (L1), for the Cart tab's badge. */
  cartUnits?: number;
}) {
  const Blur = barLook() === 'pill' && Platform.OS === 'ios' ? blurView() : null;
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const rail = hasRail(win.width);
  // Ruling 495: the status column ends well above the bar, so the bar spans the full width
  const barRight = statusColumn(win.width, win.height, insets.right) ? 0 : insets.right;
  const look = barLook();
  const pill = !rail && look === 'pill';
  const material = !rail && look === 'material';
  const step = rail
    ? RAIL_STEP
    : (win.width - insets.left - barRight - (pill ? 2 * PILL_SIDE + 12 : 0)) /
      Math.max(1, tabs.length);
  const slide = useTabSlide(tabs.indexOf(current), step);
  const pop = useBadgePop(tabs.includes('cart') ? tabBadge(cartUnits) : null);
  const items = tabs.map((tab) => {
    const on = tab === current;
    const badge = tab === 'cart' ? tabBadge(cartUnits) : null;
    return (
      <Pressable
        key={tab}
        accessibilityRole="tab"
        accessibilityLabel={
          badge
            ? `${TAB_LABEL[tab]}, ${cartUnits} ${cartUnits === 1 ? 'item' : 'items'}`
            : TAB_LABEL[tab]
        }
        accessibilityState={{ selected: on }}
        onPress={() => {
          // native feel: the open tab tapped again scrolls its page to the top
          if (on) scrollTabToTop(tab);
          onPick(tab);
        }}
        style={({ pressed }) => [
          s.tab,
          rail && s.tabRail,
          pill && s.tabPill,
          material && s.tabMaterial,
          pressed && pressedFx,
        ]}
      >
        {on &&
          (slide ? (
            <Animated.View
              style={[
                rail ? s.markerRail : pill ? s.markerPill : material ? s.markerMaterial : s.marker,
                { transform: [rail ? { translateY: slide } : { translateX: slide }] },
              ]}
              testID="tab-marker"
            />
          ) : (
            <View
              style={
                rail ? s.markerRail : pill ? s.markerPill : material ? s.markerMaterial : s.marker
              }
              testID="tab-marker"
            />
          ))}
        <View>
          <Icon
            name={TAB_ICON[tab]}
            size={pill ? 23 : 24}
            filled={on && (pill || material)}
            color={on ? (pill || material ? tabBar.onInk : az.link) : t.ink900}
          />
          {badge &&
            (pop ? (
              <Animated.View
                style={[s.badge, { transform: [{ scale: pop }] }]}
                testID="tab-badge"
                importantForAccessibility="no-hide-descendants"
              >
                <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={s.badgeText}>
                  {badge}
                </Text>
              </Animated.View>
            ) : (
              <View
                style={s.badge}
                testID="tab-badge"
                importantForAccessibility="no-hide-descendants"
              >
                <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={s.badgeText}>
                  {badge}
                </Text>
              </View>
            ))}
        </View>
        <Text
          maxFontSizeMultiplier={TEXT_CAP.tight}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={[
            s.label,
            pill && s.labelPill,
            tabs.length > 5 && s.labelSix,
            on && s.labelOn,
            on && (pill || material) && s.labelOnNew,
          ]}
        >
          {TAB_LABEL[tab]}
        </Text>
      </Pressable>
    );
  });
  return (
    <View
      accessibilityRole="tablist"
      pointerEvents={pill ? 'box-none' : 'auto'}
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
          : pill
            ? [
                s.pillWrap,
                {
                  paddingBottom: Math.max(insets.bottom - 6, 10),
                  paddingLeft: insets.left + PILL_SIDE,
                  paddingRight: barRight + PILL_SIDE,
                },
              ]
            : [
                s.bar,
                material && s.barMaterial,
                {
                  paddingBottom: insets.bottom,
                  paddingLeft: insets.left,
                  paddingRight: barRight,
                },
              ]
      }
    >
      {/* one tree always (Ruling 471): the inner row is there in every look */}
      <View style={pill ? [s.pill, Blur && s.pillFrosted] : rail ? s.innerRail : s.innerBar}>
        {/* native feel wave 2: real frosted glass where the build has expo-blur (iOS); else the
            near-white fill */}
        {Blur && <Blur intensity={70} tint="systemChromeMaterialLight" style={s.frost} />}
        {items}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  pillFrosted: { backgroundColor: tabBar.frosted },
  frost: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 32,
    overflow: 'hidden',
  },
  /**
   * Home hero redesign: the iOS floating pill. Owner 11-12-2026: it floats OVER the screens (no
   * grey band; the content scrolls behind it, and the page scrollers keep `pillSpace` at their foot
   * so the last item clears it). Glass is imitated with a near-white fill, a hairline and a soft
   * shadow (real blur needs expo-blur in a store build).
   */
  pillWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 6,
    backgroundColor: 'transparent',
  },
  pill: {
    flexDirection: 'row',
    height: 64,
    paddingHorizontal: 6,
    borderRadius: 32,
    backgroundColor: tabBar.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: tabBar.glassEdge,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  tabPill: { height: 64 },
  innerBar: { flexDirection: 'row', flexGrow: 1 },
  innerRail: { flexDirection: 'column', alignItems: 'stretch' },
  markerPill: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: 2,
    right: 2,
    borderRadius: 26,
    backgroundColor: tabBar.onPill,
  },
  labelPill: { fontSize: 11, lineHeight: 14 },
  labelOnNew: { fontFamily: fontFamily.bold, color: tabBar.onInk },
  /** Android: Material 3's navigation bar, the pill indicator behind the open tab's icon. */
  barMaterial: { borderTopWidth: 0, backgroundColor: tabBar.material },
  tabMaterial: { height: 76, gap: 4 },
  markerMaterial: {
    position: 'absolute',
    top: 10,
    width: 60,
    height: 32,
    borderRadius: 16,
    backgroundColor: tabBar.onPill,
  },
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
  // flex: 0 is 'flex: 0 1 0%' on the web: a 0% basis beat the height and every rail tab was 0 px high (UX review M8)
  tabRail: { flexGrow: 0, flexShrink: 0, flexBasis: 64, height: 64 },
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
  label: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 15, color: t.ink900 },
  /** Six tabs (Ruling 130): "Outstanding" fits 65 pt at 390 without being cut. */
  labelSix: { fontSize: 12, letterSpacing: -0.3 },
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
  badgeText: {
    fontFamily: fontFamily.bold,
    fontSize: 12,
    color: t.ink900,
    fontVariant: ['tabular-nums'],
  },
  labelOn: { fontFamily: fontFamily.semibold, color: az.link },
});
