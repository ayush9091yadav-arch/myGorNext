import { useEffect, type ReactNode } from 'react';
import {
  Animated,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Band } from './Bleed';
import { useReduceMotion } from '../nav/StackView';
import { r, skeleton, t } from '../theme';
import { GRID_GAP, gridCellPct, photoSide } from './layout';
import { usePaneContentWidth, usePaneGrid } from './PaneWidth';
import { useContentWidth, useWindow } from './useLayout';
import { useSheetPad } from '../account/ui';

/**
 * Ruling 406: skeleton placeholders. On a first load (no copy held) a screen shows grey blocks
 * shaped like what is coming, instead of a spinner or a "Loading…" line. The blocks pulse (their
 * opacity from 1 to `skeleton.phonePulseMin` and back over `skeleton.pulseMs`); with Reduce Motion
 * (iOS) / Remove animations (Android) on they stay still. Screen readers hear one "Loading",
 * never the blocks.
 *
 * Owner 07-12: the phone's skeleton was too faint and its white rows faded with the blocks. Now
 * only the blocks pulse (`SkeletonFade` sits inside each white card or row, never around it), all
 * on ONE clock so every block breathes in step, and every shape follows the real screen's layout
 * so nothing jumps when the data arrives. The shapes are hook-free except the few that read a
 * width; only `SkeletonPulse` (the one label) and `SkeletonFade` hold the accessibility and the
 * animation.
 */

/** The pulse's two legs: down to the floor, back to 1, the whole cycle `pulseMs`. */
export function pulseSteps(): { toValue: number; duration: number }[] {
  const half = skeleton.pulseMs / 2;
  return [
    { toValue: skeleton.phonePulseMin, duration: half },
    { toValue: 1, duration: half },
  ];
}

// One clock for every block on screen: started by the first fade that mounts, stopped by the
// last that leaves. Made on first use (never at import).
let clock: Animated.Value | null = null;
let users = 0;
let loop: Animated.CompositeAnimation | null = null;
function pulseClock(): Animated.Value {
  clock ??= new Animated.Value(1);
  return clock;
}
function acquire() {
  const c = pulseClock();
  users += 1;
  if (users > 1) return;
  c.setValue(1);
  loop = Animated.loop(
    Animated.sequence(pulseSteps().map((s) => Animated.timing(c, { ...s, useNativeDriver: true }))),
  );
  loop.start();
}
function release() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  loop?.stop();
  loop = null;
  pulseClock().setValue(1);
}

type Tone = 'fill' | 'soft';
const TONE: Record<Tone, string> = { fill: skeleton.phoneFill, soft: skeleton.phoneSoft };

/** One grey block. `soft` is the paler grey of big photo areas. */
export function SkeletonBlock({
  width = '100%',
  height,
  radius = r.badge,
  tone = 'fill',
  style,
}: {
  width?: DimensionValue;
  /** Left out when `style` gives an aspect ratio. */
  height?: DimensionValue;
  radius?: number;
  tone?: Tone;
  style?: object;
}) {
  return (
    <View style={[{ width, height, borderRadius: radius, backgroundColor: TONE[tone] }, style]} />
  );
}

/** The one "Loading" a screen reader hears (the blocks inside are hidden from it). */
export function SkeletonPulse({
  children,
  label = 'Loading',
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      {children}
    </View>
  );
}

/** The blocks' pulse on the shared clock; put it inside a white card or row, around the blocks only. */
export function SkeletonFade({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReduceMotion();
  useEffect(() => {
    if (reduce) return;
    acquire();
    return release;
  }, [reduce]);
  return (
    <Animated.View
      style={[style, reduce ? null : { opacity: pulseClock() }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {children}
    </Animated.View>
  );
}

/** A line of text's height with a thinner block centred in it, so a skeleton line is as tall as the real one. */
function Line({
  width,
  size = 12,
  lh = 18,
  style,
}: {
  width: DimensionValue;
  size?: number;
  lh?: number;
  style?: object;
}) {
  return (
    <View style={[{ height: lh, justifyContent: 'center' }, style]}>
      <SkeletonBlock height={size} width={width} />
    </View>
  );
}

/** A product card as ProductTile lays it out: the photo box, two name lines, the model, the price. */
function CardShape({ width, action = false }: { width: DimensionValue; action?: boolean }) {
  return (
    <View style={[k.card, { width }]}>
      <SkeletonBlock radius={r.tile} tone="soft" style={k.cardPhoto} />
      <View style={k.cardText}>
        <Line width="92%" />
        <Line width="60%" />
        <Line width="46%" />
        <Line width="40%" size={16} lh={24} style={k.cardPrice} />
      </View>
      {/* a card with the one-unit add (QuickAdd: 36 pt pill, 8 pt above) */}
      {action && <SkeletonBlock height={36} radius={r.pill} style={k.cardAction} />}
    </View>
  );
}

/**
 * Home rails: each a heading, then about 2.5 cards (as ProductRail); one "Loading" for all.
 * The rail ends where the real one does: at the sheet's padding on a phone, running on to the
 * card's edge from 520 pt (ProductRail's own rule), so nothing moves when the cards arrive.
 */
export function SkeletonCardRail({
  cardWidth = 140,
  cards = 3,
  rails = 1,
  action = false,
}: {
  cardWidth?: number;
  cards?: number;
  rails?: number;
  /** The cards carry the one-unit add (the product page's rails), so the height matches. */
  action?: boolean;
}) {
  const cw = usePaneContentWidth();
  const pad = useSheetPad();
  return (
    <SkeletonPulse>
      {Array.from({ length: rails }, (_, j) => (
        <Band key={j} style={k.sheet}>
          <SkeletonFade>
            <SkeletonBlock height={20} width="46%" style={k.head} />
            <View style={[k.rail, cw >= RAIL_BLEED_FROM && { marginRight: -(16 + pad) }]}>
              {Array.from({ length: cards }, (_, i) => (
                <CardShape key={i} width={cardWidth} action={action} />
              ))}
            </View>
          </SkeletonFade>
        </Band>
      ))}
    </SkeletonPulse>
  );
}

/** ProductRail's own width from which the rail runs through the sheet's padding. */
const RAIL_BLEED_FROM = 520;

/** A product list: two columns of cards (as ProductGrid). */
export function SkeletonProductGrid({ cards = 4 }: { cards?: number }) {
  // Ruling 460: the same column count as ProductGrid (a phone: today's two columns)
  const { cols, wide } = usePaneGrid();
  return (
    <SkeletonPulse>
      <Band style={k.sheet}>
        <SkeletonFade>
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
        </SkeletonFade>
      </Band>
    </SkeletonPulse>
  );
}

/** A product page: the gallery (the real one's square, held to 360 pt from 520), brand, name, price, the add row. */
export function SkeletonProductPage() {
  const side = photoSide(useContentWidth());
  return (
    <SkeletonPulse>
      <Band style={k.sheet}>
        <SkeletonFade>
          <SkeletonBlock
            radius={r.tile}
            tone="soft"
            width={side}
            style={[k.gallery, { alignSelf: 'center', maxWidth: '100%' }]}
          />
          <Line width="28%" style={k.gapTop} />
          <Line width="90%" size={18} lh={26} style={k.gapSm} />
          <Line width="62%" size={18} lh={26} />
          <SkeletonBlock height={28} width="40%" style={k.gapTop} />
          <SkeletonBlock height={44} radius={r.pill} style={k.gapTop} />
        </SkeletonFade>
      </Band>
    </SkeletonPulse>
  );
}

/** The small type chip (IN, CN ...) before a document number. */
const Chip = () => <SkeletonBlock width={28} height={18} radius={4} />;

/**
 * List rows, laid out as the real ones. With a thumbnail (Orders, Wish List): the 72 pt photo, a
 * status and date line, the product name, the order number and the amount at the right foot.
 * Without (Documents): the type chip and number with the total at the right, the date with the
 * status chip at the right. `figure={false}` (Notifications, reports): plain lines with no figure.
 */
export function SkeletonListRows(props: { rows?: number; thumb?: boolean; figure?: boolean }) {
  return (
    <SkeletonPulse>
      <ListRows {...props} />
    </SkeletonPulse>
  );
}

/** The rows alone, for a screen that already holds its one "Loading". */
function ListRows({
  rows = 4,
  thumb = true,
  figure = true,
}: {
  rows?: number;
  thumb?: boolean;
  figure?: boolean;
}) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <Band key={i} style={thumb ? k.orderItem : k.row}>
          {thumb && i > 0 && <View style={k.hair} />}
          <SkeletonFade style={thumb ? k.orderCard : k.rowIn}>
            {thumb ? (
              <>
                <SkeletonBlock width={72} height={72} radius={r.tile} tone="soft" />
                <View style={k.rowMain}>
                  <View style={k.split}>
                    <SkeletonBlock height={13} width="30%" />
                    <SkeletonBlock height={12} width="22%" />
                  </View>
                  <Line width="86%" size={13} lh={19} />
                  <View style={k.split}>
                    <SkeletonBlock height={12} width="34%" />
                    <SkeletonBlock height={15} width={68} />
                  </View>
                </View>
              </>
            ) : figure ? (
              <>
                <View style={k.split}>
                  <View style={k.chipNo}>
                    <Chip />
                    <SkeletonBlock height={15} width={104} />
                  </View>
                  <SkeletonBlock height={15} width={76} />
                </View>
                <View style={k.split}>
                  <SkeletonBlock height={13} width={84} />
                  <SkeletonBlock height={18} width={64} radius={r.pill} />
                </View>
              </>
            ) : (
              <>
                <SkeletonBlock height={14} width="58%" />
                <SkeletonBlock height={12} width="82%" />
                <SkeletonBlock height={12} width="36%" />
              </>
            )}
          </SkeletonFade>
        </Band>
      ))}
    </>
  );
}

/** Outstanding: the total and ageing bar, the at-a-glance cards, then the open bills (Documents' row). */
export function SkeletonOutstanding() {
  return (
    <SkeletonPulse>
      <Band style={k.sheet}>
        <SkeletonFade>
          <SkeletonBlock height={14} width="44%" />
          <SkeletonBlock height={32} width="60%" style={k.gapSm} />
          <SkeletonBlock height={10} radius={r.pill} style={k.gapTop} />
          <View style={[k.rail, k.gapTop]}>
            {[0, 1, 2].map((i) => (
              <SkeletonBlock key={i} width={132} height={72} radius={r.card} />
            ))}
          </View>
        </SkeletonFade>
      </Band>
      <ListRows rows={3} thumb={false} />
    </SkeletonPulse>
  );
}

/**
 * Home's account card while it loads, as the real card lays out: the total with its green edge,
 * two figure lines, the GST note, "Oldest open bills" with three bill cards (number and amount,
 * date and status) and the link.
 */
export function SkeletonAccountCard() {
  return (
    <SkeletonPulse label="Loading your account figures">
      <SkeletonFade>
        <View style={k.acctEdge}>
          <View style={k.acctFirst}>
            <Line width="52%" size={14} lh={20} />
            <SkeletonBlock height={30} width={150} style={k.acctBig} />
          </View>
          {[0, 1].map((i) => (
            <View key={i} style={k.acctLine}>
              <SkeletonBlock height={14} width={i === 0 ? '36%' : '44%'} />
              <SkeletonBlock height={18} width={92} />
            </View>
          ))}
        </View>
        <Line width="34%" size={10} lh={16} />
        <View style={k.bills}>
          <Line width="42%" size={14} lh={20} />
          {[0, 1, 2].map((i) => (
            <View key={i} style={k.due}>
              <View style={k.split}>
                <View style={k.chipNo}>
                  <Chip />
                  <SkeletonBlock height={13} width={96} />
                </View>
                <SkeletonBlock height={16} width={72} />
              </View>
              <View style={k.split}>
                <SkeletonBlock height={12} width={84} />
                <SkeletonBlock height={16} width={60} radius={r.pill} />
              </View>
            </View>
          ))}
        </View>
        <View style={k.link}>
          <SkeletonBlock height={14} width={130} />
        </View>
      </SkeletonFade>
    </SkeletonPulse>
  );
}

/**
 * Home's banner while it loads: a slab of the banner's own size (BANNER_ASPECT, edge to edge as
 * the real banner runs), under its "Loading the highlights" label.
 */
export function SkeletonHero({ width, height }: { width: number; height: number }) {
  return (
    <SkeletonPulse label="Loading the highlights">
      <SkeletonFade>
        <SkeletonBlock width={width} height={height} radius={0} tone="soft" />
      </SkeletonFade>
    </SkeletonPulse>
  );
}

/** The cards that sit over the banner's foot (Hero's CARD_W 150, 12 pt gutter): white, title and photo box. */
export function SkeletonHeroCards() {
  const win = useWindow();
  return (
    <SkeletonFade style={[k.heroCards, win.wide && k.heroCardsWide]}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[k.heroCard, win.wide && k.heroCardShare]}>
          <Line width="70%" size={16} lh={21} />
          <SkeletonBlock height={110} radius={4} tone="soft" style={k.heroPhoto} />
          <Line width="52%" />
        </View>
      ))}
    </SkeletonFade>
  );
}

const k = StyleSheet.create({
  // AccountHome's acctEdge: no side edge (redesign 09-12), 6 pt between the lines
  acctEdge: { gap: 6, marginBottom: 6 },
  acctFirst: { gap: 2 },
  acctBig: { marginVertical: 3 },
  acctLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  bills: { gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.line200 },
  due: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 4,
    borderRadius: r.tile,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: t.line300,
    backgroundColor: t.cardBg,
  },
  link: { minHeight: 44, justifyContent: 'center', marginTop: 4 },
  split: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  chipNo: { flexDirection: 'row', alignItems: 'center', gap: 6 },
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
  card: { paddingBottom: 4 },
  cardPhoto: { aspectRatio: 1.25 },
  cardText: { marginTop: 7 },
  cardPrice: { marginTop: 2 },
  cardAction: { marginTop: 8 },
  gallery: { aspectRatio: 1 },
  gapTop: { marginTop: 12 },
  gapSm: { marginTop: 6 },
  // Documents' row (Outstanding's o_.row): two lines, a 16 pt gutter, a hairline under
  row: {
    backgroundColor: t.surface,
    borderBottomWidth: 1,
    borderBottomColor: t.line200,
  },
  rowIn: {
    minHeight: 64,
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  // Orders' row (l.card): photo, words, parted by an inset hairline
  orderItem: { backgroundColor: t.surface },
  orderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  hair: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.line300,
  },
  rowMain: { flex: 1, gap: 6 },
  heroCards: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    overflow: 'hidden',
  },
  heroCardsWide: { overflow: 'visible' },
  heroCard: {
    width: 150,
    minHeight: 206,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 6,
    borderRadius: 12,
    backgroundColor: t.cardBg,
    borderWidth: 1,
    borderColor: t.line200,
  },
  heroCardShare: { flex: 1, width: undefined, minWidth: 0 },
  heroPhoto: { alignSelf: 'center', width: '100%' },
});
