import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { Band } from './Bleed';
import { useReduceMotion } from '../nav/StackView';
import { r, skeleton, t } from '../theme';
import { GRID_GAP, gridCellPct } from './layout';
import { usePaneGrid } from './PaneWidth';

/**
 * Ruling 406: skeleton placeholders. On a first load (no copy held) a screen shows grey blocks
 * shaped like what is coming, instead of a spinner or a "Loading…" line. The blocks pulse (their
 * opacity from 1 to `skeleton.pulseMin` and back over `skeleton.pulseMs`); with Reduce Motion
 * (iOS) / Remove animations (Android) on they stay still. Screen readers hear one "Loading",
 * never the blocks. The shapes are hook-free; only `SkeletonPulse` holds the animation.
 */

/** The pulse's two legs: down to pulseMin, back to 1, the whole cycle `pulseMs`. */
export function pulseSteps(): { toValue: number; duration: number }[] {
  const half = skeleton.pulseMs / 2;
  return [
    { toValue: skeleton.pulseMin, duration: half },
    { toValue: 1, duration: half },
  ];
}

/** One grey block. */
export function SkeletonBlock({
  width = '100%',
  height,
  radius = r.badge,
  style,
}: {
  width?: DimensionValue;
  /** Left out when `style` gives an aspect ratio. */
  height?: DimensionValue;
  radius?: number;
  style?: object;
}) {
  return (
    <View
      style={[{ width, height, borderRadius: radius, backgroundColor: skeleton.fill }, style]}
    />
  );
}

/** The blocks' pulse, and the one "Loading" a screen reader hears. */
export function SkeletonPulse({
  children,
  label = 'Loading',
}: {
  children: ReactNode;
  label?: string;
}) {
  const reduce = useReduceMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    opacity.setValue(1);
    if (reduce) return;
    const loop = Animated.loop(
      Animated.sequence(
        pulseSteps().map((s) => Animated.timing(opacity, { ...s, useNativeDriver: true })),
      ),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, opacity]);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <Animated.View
        style={{ opacity }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {children}
      </Animated.View>
    </View>
  );
}

/** A product card: the photo, two name lines, the price line. */
function CardShape({ width }: { width: DimensionValue }) {
  return (
    <View style={[k.card, { width }]}>
      <SkeletonBlock radius={r.tile} style={k.cardPhoto} />
      <SkeletonBlock height={12} width="92%" />
      <SkeletonBlock height={12} width="64%" />
      <SkeletonBlock height={16} width="44%" style={k.gapTop} />
    </View>
  );
}

/** Home rails: each a heading, then about 2.5 cards (as ProductRail); one "Loading" for all. */
export function SkeletonCardRail({
  cardWidth = 140,
  cards = 3,
  rails = 1,
}: {
  cardWidth?: number;
  cards?: number;
  rails?: number;
}) {
  return (
    <SkeletonPulse>
      {Array.from({ length: rails }, (_, j) => (
        <Band key={j} style={k.sheet}>
          <SkeletonBlock height={18} width="46%" style={k.head} />
          <View style={k.rail}>
            {Array.from({ length: cards }, (_, i) => (
              <CardShape key={i} width={cardWidth} />
            ))}
          </View>
        </Band>
      ))}
    </SkeletonPulse>
  );
}

/** A product list: two columns of cards (as ProductGrid). */
export function SkeletonProductGrid({ cards = 4 }: { cards?: number }) {
  // Ruling 460: the same column count as ProductGrid (a phone: today's two columns)
  const { cols, wide } = usePaneGrid();
  return (
    <Band style={k.sheet}>
      <SkeletonPulse>
        <View style={[k.grid, wide && k.gridWide]}>
          {Array.from({ length: wide ? cols * 2 : cards }, (_, i) =>
            wide ? (
              <View
                key={i}
                style={{ width: `${gridCellPct(cols)}%`, paddingHorizontal: GRID_GAP / 2 }}
              >
                <CardShape width="100%" />
              </View>
            ) : (
              <CardShape key={i} width="48.5%" />
            ),
          )}
        </View>
      </SkeletonPulse>
    </Band>
  );
}

/** A product page: the gallery, brand, name, price and the add row. */
export function SkeletonProductPage() {
  return (
    <Band style={k.sheet}>
      <SkeletonPulse>
        <SkeletonBlock radius={r.tile} style={k.gallery} />
        <SkeletonBlock height={12} width="28%" style={k.gapTop} />
        <SkeletonBlock height={20} width="90%" style={k.gapSm} />
        <SkeletonBlock height={20} width="62%" style={k.gapSm} />
        <SkeletonBlock height={26} width="40%" style={k.gapTop} />
        <SkeletonBlock height={44} radius={r.pill} style={k.gapTop} />
      </SkeletonPulse>
    </Band>
  );
}

/** List rows (orders, documents): a thumbnail or not, two lines and a figure. */
export function SkeletonListRows({ rows = 4, thumb = true }: { rows?: number; thumb?: boolean }) {
  return (
    <SkeletonPulse>
      {Array.from({ length: rows }, (_, i) => (
        <Band key={i} style={k.row}>
          {thumb && <SkeletonBlock width={56} height={56} radius={r.tile} />}
          <View style={k.rowMain}>
            <SkeletonBlock height={14} width="58%" />
            <SkeletonBlock height={12} width="82%" />
            <SkeletonBlock height={12} width="36%" />
          </View>
        </Band>
      ))}
    </SkeletonPulse>
  );
}

/** Outstanding: the total and ageing bar, the at-a-glance cards, then the open bills. */
export function SkeletonOutstanding() {
  return (
    <SkeletonPulse>
      <Band style={k.sheet}>
        <SkeletonBlock height={14} width="44%" />
        <SkeletonBlock height={32} width="60%" style={k.gapSm} />
        <SkeletonBlock height={10} radius={r.pill} style={k.gapTop} />
        <View style={[k.rail, k.gapTop]}>
          {[0, 1, 2].map((i) => (
            <SkeletonBlock key={i} width={132} height={72} radius={r.card} />
          ))}
        </View>
      </Band>
      {[0, 1, 2].map((i) => (
        <Band key={i} style={k.row}>
          <View style={k.rowMain}>
            <SkeletonBlock height={14} width="40%" />
            <SkeletonBlock height={12} width="64%" />
          </View>
          <SkeletonBlock height={16} width={84} />
        </Band>
      ))}
    </SkeletonPulse>
  );
}

/**
 * Ruling 433 (review point 13): Home's account card while it loads: three label-and-figure lines,
 * the three bill rows and the link, in place of "Loading your account figures…".
 */
export function SkeletonAccountCard() {
  return (
    <SkeletonPulse label="Loading your account figures">
      {[0, 1, 2].map((i) => (
        <View key={i} style={[k.acctLine, i === 0 && k.gapSm]}>
          <SkeletonBlock height={14} width={i === 2 ? '46%' : '38%'} />
          <SkeletonBlock height={i === 0 ? 22 : 16} width={i === 0 ? 120 : 96} />
        </View>
      ))}
      {[0, 1, 2].map((i) => (
        <SkeletonBlock key={`b${i}`} height={64} radius={r.tile} style={k.gapTop} />
      ))}
      <SkeletonBlock height={14} width={140} style={k.gapTop} />
    </SkeletonPulse>
  );
}

const k = StyleSheet.create({
  acctLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  sheet: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 14,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line300,
  },
  head: { marginBottom: 14 },
  rail: { flexDirection: 'row', gap: 10, overflow: 'hidden' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  gridWide: { justifyContent: 'flex-start', marginHorizontal: -GRID_GAP / 2 },
  card: { gap: 6 },
  cardPhoto: { aspectRatio: 1.25 },
  gallery: { aspectRatio: 1 },
  gapTop: { marginTop: 12 },
  gapSm: { marginTop: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  rowMain: { flex: 1, gap: 8 },
});
