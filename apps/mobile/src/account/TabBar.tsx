import { TEXT_CAP } from '../ui/ds';
import { scrollTabToTop } from '../ui/tabTop';
import { blurView } from '../native/optional';
import { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type PanResponderGestureState,
  type PanResponderInstance,
} from 'react-native';
import { select as hapticSelect } from '../haptics';
import {
  GLIDE_HOLD_SCALE,
  GLIDE_SPRING,
  clampGlide,
  glideTarget,
  nearestTab,
  startsGlide,
} from './tabGlide';
import { NO_RIPPLE, Pressable, RIPPLE, useShapeRipple } from '../ui/Press';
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

/**
 * The iOS pill's gliding highlight (owner 11-12-2026, "the continuity is not there"): one
 * highlight in the pill at `index * step`, moved on a spring from wherever it is (a tap during a
 * move carries on, no jump), and draggable along the bar: it follows the finger, grows a little,
 * ticks on each tab, and on release settles on the tab it is thrown towards. Null without a
 * renderer (node tests), where the bar keeps its plain marker.
 */
function usePillGlide(
  index: number,
  step: number,
  n: number,
  enabled: boolean,
  pick: (i: number) => void,
): { pos: Animated.Value; hold: Animated.Value; pan: PanResponderInstance } | null {
  const pos = useAnimatedValue(index * step);
  const hold = useAnimatedValue(1);
  const reduce = useReduceMotionSafe();
  try {
    const live = useRef({ step, n, index, pick, reduce });
    live.current = { step, n, index, pick, reduce };
    // the highlight's offset now, kept by a listener (it also moves on the native driver)
    const at = useRef(index * step);
    const start = useRef(0);
    const tick = useRef(index);
    // a release that already springs to this tab: the tab change it causes must not restart it
    const thrownTo = useRef<number | null>(null);
    useEffect(() => {
      if (!pos) return;
      const id = pos.addListener(({ value }) => {
        at.current = value;
      });
      return () => pos.removeListener(id);
    }, [pos]);
    useEffect(() => {
      if (!pos || !enabled) return;
      tick.current = index;
      if (thrownTo.current === index) {
        thrownTo.current = null;
        return;
      }
      thrownTo.current = null;
      const to = index * step;
      if (reduce) {
        pos.stopAnimation();
        pos.setValue(to);
        return;
      }
      Animated.spring(pos, {
        toValue: to,
        ...GLIDE_SPRING,
        useNativeDriver: nativeDriver(),
      }).start();
    }, [pos, index, step, enabled, reduce]);
    const panRef = useRef<PanResponderInstance | null>(null);
    if (panRef.current === null && pos && hold) {
      const springHold = (to: number) =>
        Animated.spring(hold, {
          toValue: to,
          ...GLIDE_SPRING,
          useNativeDriver: nativeDriver(),
        }).start();
      const finish = (g: PanResponderGestureState) => {
        const { step: w, n: count, index: open, pick: choose, reduce: still } = live.current;
        const x = clampGlide(start.current + g.dx, w, count);
        const k = glideTarget(x, g.vx, w, count);
        springHold(1);
        if (still) pos.setValue(k * w);
        else
          Animated.spring(pos, {
            toValue: k * w,
            // PanResponder's vx is pt per ms; a spring's velocity is per second
            velocity: g.vx * 1000,
            ...GLIDE_SPRING,
            useNativeDriver: nativeDriver(),
          }).start();
        if (k !== open) {
          thrownTo.current = k;
          choose(k);
        }
      };
      panRef.current = PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_e, g) => startsGlide(g.dx, g.dy),
        onPanResponderGrant: () => {
          pos.stopAnimation();
          start.current = at.current;
          pos.setValue(start.current);
          tick.current = nearestTab(start.current, live.current.step, live.current.n);
          if (!live.current.reduce) springHold(GLIDE_HOLD_SCALE);
        },
        onPanResponderMove: (_e, g) => {
          const { step: w, n: count } = live.current;
          const x = clampGlide(start.current + g.dx, w, count);
          pos.setValue(x);
          const k = nearestTab(x, w, count);
          if (k !== tick.current) {
            tick.current = k;
            hapticSelect();
          }
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_e, g) => finish(g),
        onPanResponderTerminate: (_e, g) => finish(g),
      });
    }
    if (!pos || !hold || !panRef.current) return null;
    return { pos, hold, pan: panRef.current };
  } catch {
    return null;
  }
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
 * Owner 12-12-2026 (a floating bar photo: "In Android can we do nav bar like this"): Android shows
 * the same floating pill as iOS (no blur there: the solid white pill with its shadow). The
 * Material 3 bar stays only behind the web preview's `?bar=android` for comparison.
 */
export function barLook(os: string = Platform.OS): BarLook {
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
  const glide = usePillGlide(tabs.indexOf(current), step, tabs.length, pill, (i) => {
    const tab = tabs[i];
    if (tab) onPick(tab);
  });
  // the pill with a renderer: one gliding highlight and faces that fade with it
  const glides = pill && glide !== null;
  const pop = useBadgePop(tabs.includes('cart') ? tabBadge(cartUnits) : null);
  const items = tabs.map((tab) => {
    const on = tab === current;
    const badge = tab === 'cart' ? tabBadge(cartUnits) : null;
    const label = badge
      ? `${TAB_LABEL[tab]}, ${cartUnits} ${cartUnits === 1 ? 'item' : 'items'}`
      : TAB_LABEL[tab];
    if (material)
      return (
        <MaterialTab
          key={tab}
          on={on}
          icon={TAB_ICON[tab]}
          label={TAB_LABEL[tab]}
          a11y={label}
          badge={badge}
          pop={pop}
          onPress={() => {
            if (on) scrollTabToTop(tab);
            onPick(tab);
          }}
        />
      );
    return (
      <Pressable
        key={tab}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        // owner 12-12-2026 ("on selection complete box ... the grey one"): Android's square ripple
        // filled the whole tab; the amber pill is the feedback, as on the old Material bar
        android_ripple={NO_RIPPLE}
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
          !glides &&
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
        {glides && glide ? (
          <GlideFaces
            index={tabs.indexOf(tab)}
            step={step}
            pos={glide.pos}
            icon={TAB_ICON[tab]}
            label={TAB_LABEL[tab]}
            six={tabs.length > 5}
            badge={badge}
            pop={pop}
          />
        ) : (
          <>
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
          </>
        )}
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
      <View
        style={pill ? [s.pill, Blur && s.pillFrosted] : rail ? s.innerRail : s.innerBar}
        {...(glides && glide ? glide.pan.panHandlers : {})}
      >
        {/* native feel wave 2: real frosted glass where the build has expo-blur (iOS); else the
            near-white fill */}
        {Blur && <Blur intensity={70} tint="systemChromeMaterialLight" style={s.frost} />}
        {glides && glide && (
          <Animated.View
            pointerEvents="none"
            testID="tab-marker"
            style={[
              s.markerGlide,
              {
                width: Math.max(0, step - 4),
                transform: [{ translateX: glide.pos }, { scale: glide.hold }],
              },
            ]}
          />
        )}
        {items}
      </View>
    </View>
  );
}

/**
 * Android review (owner 11-12-2026, "very bad"): one tab of Material 3's navigation bar. 64 dp
 * (owner 12-12-2026: 80 dp was "very big compared to ios"; now the iOS pill's height)
 * with its label; a 56 x 28 indicator pill behind the 22 dp icon that grows from its centre when
 * the tab opens (scale and fade, 200 ms, emphasized) instead of sliding across; the press ripple
 * kept inside that pill (never the tab's whole rectangle); 11 sp label, semibold when open.
 */
function MaterialTab({
  on,
  icon,
  label,
  a11y,
  badge,
  pop,
  onPress,
}: {
  on: boolean;
  icon: IconName;
  label: string;
  a11y: string;
  badge: string | null;
  pop: Animated.Value | null;
  onPress: () => void;
}) {
  const sel = useAnimatedValue(on ? 1 : 0);
  const reduce = useReduceMotionSafe();
  // the ripple starts at the pill's centre wherever the tab is touched
  const ripple = useShapeRipple(s.mIndicator, RIPPLE, false, { x: 28, y: 14 });
  try {
    useEffect(() => {
      if (!sel) return;
      if (reduce) sel.setValue(on ? 1 : 0);
      else animateTo(sel, on ? 1 : 0, MOTION.tabMs, EMPHASIZED());
    }, [sel, on, reduce]);
  } catch {
    // no renderer (node tests)
  }
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={a11y}
      accessibilityState={{ selected: on }}
      android_ripple={NO_RIPPLE}
      onPressIn={ripple?.onPressIn}
      onPressOut={ripple?.onPressOut}
      onPress={onPress}
      style={s.tabM3}
    >
      <View style={s.mIndicator}>
        {sel ? (
          <Animated.View
            testID={on ? 'tab-marker' : undefined}
            style={[
              s.mIndicatorFill,
              {
                opacity: sel,
                transform: [
                  { scaleX: sel.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
                ],
              },
            ]}
          />
        ) : on ? (
          <View testID="tab-marker" style={s.mIndicatorFill} />
        ) : null}
        {ripple?.layer}
      </View>
      <View style={s.mIcon}>
        <Icon name={icon} size={22} filled={on} color={on ? tabBar.onInk : t.ink700} />
        {badge && (
          <Animated.View
            style={[s.badge, pop ? { transform: [{ scale: pop }] } : null]}
            testID="tab-badge"
            importantForAccessibility="no-hide-descendants"
          >
            <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={s.badgeText}>
              {badge}
            </Text>
          </Animated.View>
        )}
      </View>
      <Text
        maxFontSizeMultiplier={TEXT_CAP.tight}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={[s.mLabel, on && s.mLabelOn]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Material 3's "emphasized decelerate" curve (an indicator appearing). */
const EMPHASIZED = () => Easing.bezier(0.05, 0.7, 0.1, 1);

/**
 * A pill tab's icon and label in two faces: the plain one and the open one (filled icon, bold
 * label), cross-faded by how close the gliding highlight is, so the look changes as it passes.
 */
function GlideFaces({
  index,
  step,
  pos,
  icon,
  label,
  six,
  badge,
  pop,
}: {
  index: number;
  step: number;
  pos: Animated.Value;
  icon: IconName;
  label: string;
  six: boolean;
  badge: string | null;
  pop: Animated.Value | null;
}) {
  const w = Math.max(1, step);
  const share = pos.interpolate({
    inputRange: [(index - 1) * w, index * w, (index + 1) * w],
    outputRange: [0, 1, 0],
    extrapolate: 'clamp',
  });
  const plain = share.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  // the count is drawn in both faces, so it stays while they cross-fade
  const badgeEl = (main: boolean) =>
    badge ? (
      <Animated.View
        style={[s.badge, pop ? { transform: [{ scale: pop }] } : null]}
        testID={main ? 'tab-badge' : undefined}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text maxFontSizeMultiplier={TEXT_CAP.tight} style={s.badgeText}>
          {badge}
        </Text>
      </Animated.View>
    ) : null;
  const face = (open: boolean) => (
    <>
      <View>
        <Icon name={icon} size={23} filled={open} color={open ? tabBar.onInk : t.ink900} />
        {badgeEl(!open)}
      </View>
      <Text
        maxFontSizeMultiplier={TEXT_CAP.tight}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={[s.label, s.labelPill, six && s.labelSix, open && s.labelOn, open && s.labelOnNew]}
      >
        {label}
      </Text>
    </>
  );
  return (
    <>
      <Animated.View style={[s.face, { opacity: plain }]}>{face(false)}</Animated.View>
      <Animated.View pointerEvents="none" style={[s.faceOpen, { opacity: share }]}>
        {face(true)}
      </Animated.View>
    </>
  );
}

const s = StyleSheet.create({
  face: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  faceOpen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  /** The gliding highlight: placed by translateX from the row's first tab (6 pad + 2 inset). */
  markerGlide: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: 8,
    borderRadius: 26,
    backgroundColor: tabBar.onPill,
  },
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
    // Android: solid white (its elevation shadow shows through a see-through fill as a grey cast)
    backgroundColor: Platform.OS === 'android' ? t.surface : tabBar.glass,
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
  /**
   * Android: Material 3's navigation bar on a surface-container tone, with a hairline on top so
   * the page scrolling under it never runs into it (Android review 11-12-2026).
   */
  barMaterial: {
    borderTopWidth: 1,
    borderTopColor: tabBar.materialEdge,
    backgroundColor: tabBar.material,
  },
  tabM3: { flex: 1, height: 64, alignItems: 'center', paddingTop: 8 },
  mIndicator: { width: 56, height: 28, borderRadius: 14, overflow: 'hidden' },
  mIndicatorFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    backgroundColor: tabBar.onPill,
  },
  /** The icon over the indicator (outside its clip, so the cart count is never cut). */
  mIcon: { position: 'absolute', top: 11, height: 22, alignItems: 'center' },
  mLabel: {
    marginTop: 3,
    fontFamily: fontFamily.medium,
    fontSize: 11,
    lineHeight: 14,
    color: t.ink700,
  },
  mLabelOn: { fontFamily: fontFamily.semibold, color: tabBar.onInk },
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
