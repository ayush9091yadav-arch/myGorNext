import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderHandlers,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import {
  cardTitle,
  modelText,
  BANNER_ASPECT,
  BANNER_AUTO_MS,
  BANNER_CARD_OVERLAP,
  dayMonth,
  formatInr,
  nextBanner,
  SHORTCUT_BRAND_LOGOS,
  type HeroCard,
  type HomeBanner,
  type ProductCard,
  type Shortcut,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { dragFactor, slideAutoDelay, swipeResult } from '../login/logic';
import { CardPrice, ClampedName, Photo } from '../shop/ui';
import { BrandLogo } from '../shop/BrandLogo';
import { EASE_OUT_EXPO, fontFamily, hero, lift, r, t, TARGET } from '../theme';

/** Ease-out-expo, read when a motion starts (not at load, so node tests need no Easing). */
const easeOutExpo = () => Easing.bezier(...EASE_OUT_EXPO);

/** Reduce Motion (iOS) / Remove animations (Android), followed live. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => live && setReduced(v));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/*
 * The rich Home on the phone (Ruling 419, owner 23-11-2026 with an Amazon India screenshot):
 * the round shortcut row, the banner carousel and the white cards over its foot. Views are
 * hook-free (ShortcutRowView, BannerView, HeroCardsView) so tests can read them; the hooks are
 * in HomeHero.tsx. Never a price on a banner (Ruling 347), never a day goods will come (92).
 */

/** The shortcut glyphs (the app's own icon set) where no catalogue photo fits. */
export const SHORTCUT_ICON: Readonly<Record<Shortcut['key'], IconName>> = {
  offers: 'percent',
  bundles: 'box',
  new: 'sparkle',
  wishlist: 'heart',
  bought: 'cart',
  orders: 'orders',
  outstanding: 'dues',
  letters: 'documents',
  brands: 'shop',
};

export interface ShortcutTile extends Shortcut {
  /** A catalogue photo (a product of that shelf), else the glyph. */
  photo: string | null;
}

/** Ruling 424: "Shop by brand" as real brand logos (Ruling 423), stacked in the circle. */
export function BrandsMark() {
  const [first, ...rest] = SHORTCUT_BRAND_LOGOS;
  return (
    <View style={s.brands} importantForAccessibility="no-hide-descendants">
      <BrandLogo slug={first} box={{ w: 30, h: 24 }} fill={1} />
      {rest.map((b) => (
        <BrandLogo key={b} slug={b} box={{ w: 46, h: 12 }} fill={1} />
      ))}
    </View>
  );
}

/** The round shortcut row: 64 pt circles, the label under each, scrolling sideways. */
export function ShortcutRowView({
  tiles,
  onOpen,
}: {
  tiles: readonly ShortcutTile[];
  onOpen: (k: Shortcut['key']) => void;
}) {
  if (tiles.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.shortcuts}
      accessibilityLabel="Shortcuts"
      style={s.shortcutBand}
    >
      {tiles.map((x) => (
        <Pressable
          key={x.key}
          accessibilityRole="link"
          accessibilityLabel={x.label}
          onPress={() => onOpen(x.key)}
          style={s.shortcut}
        >
          {/* Ruling 424: one neutral circle for every shortcut; icons dark */}
          <View style={s.circle}>
            {x.key === 'brands' ? (
              <BrandsMark />
            ) : x.photo !== null ? (
              <Photo id={x.photo} style={s.circlePhoto} />
            ) : (
              <Icon name={SHORTCUT_ICON[x.key]} size={32} color={t.ink900} />
            )}
          </View>
          <Text style={s.shortcutLabel} numberOfLines={2}>
            {x.label}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** One banner as drawn: a soft tone, the words on the left, the photo on a white plate. */
export function BannerFace({
  b,
  tone,
  width,
  height,
}: {
  b: HomeBanner;
  tone: number;
  width: number;
  height: number;
}) {
  const body = height - BANNER_CARD_OVERLAP;
  const plate = Math.min(Math.round(body * 0.78), Math.round(width * 0.42));
  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`hb${tone}`} x1="0" y1="0" x2="1" y2="0.6">
            {/* Ruling 424: Amazon's flat yellow to orange, on every slide */}
            <Stop offset="0" stopColor={t.btnPrimary} />
            <Stop offset="1" stopColor={t.btnBuy} />
          </LinearGradient>
          <LinearGradient id={`hf${tone}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.55" stopColor={hero.fade} stopOpacity="0" />
            <Stop offset="1" stopColor={hero.fade} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#hb${tone})`} />
        <Rect width={width} height={height} fill={`url(#hf${tone})`} />
      </Svg>
      <View style={[s.bannerBody, { height: body }]}>
        <View style={s.bannerWords}>
          <Text style={s.bannerHead} numberOfLines={2}>
            {b.headline}
          </Text>
          {b.sub !== null && (
            <Text style={s.bannerSub} numberOfLines={2}>
              {b.sub}
            </Text>
          )}
          {/* Ruling 424: a black "Shop now" pill in place of the brand tag */}
          <View style={s.cta} importantForAccessibility="no-hide-descendants">
            <Text style={s.ctaText}>Shop now</Text>
          </View>
        </View>
        <View style={[s.plate, { width: plate, height: plate }]}>
          {b.photo !== null ? (
            <Photo id={b.photo.id} size="full" style={s.platePhoto} />
          ) : b.image !== null ? (
            <Image source={{ uri: b.image }} style={s.platePhoto} resizeMode="contain" />
          ) : null}
        </View>
      </View>
    </View>
  );
}

interface CarouselProps {
  banners: readonly HomeBanner[];
  index: number;
  width: number;
  panHandlers?: GestureResponderHandlers;
  x?: Animated.Value;
  onHold?(held: boolean): void;
  onOpen(b: HomeBanner): void;
  onDot(i: number): void;
}

/** The carousel as drawn: the current banner (swipe, tap to open) and the dots. */
export function BannerView({
  banners,
  index,
  width,
  panHandlers,
  x,
  onHold,
  onOpen,
  onDot,
}: CarouselProps) {
  const b = banners[index];
  if (!b) return null;
  const height = Math.round(width / BANNER_ASPECT);
  const n = banners.length;
  return (
    <View style={{ width, height }}>
      <View
        {...panHandlers}
        onTouchStart={() => onHold?.(true)}
        onTouchEnd={() => onHold?.(false)}
        onTouchCancel={() => onHold?.(false)}
        accessible={false}
      >
        <Animated.View style={x ? { transform: [{ translateX: x }] } : null}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${b.headline}${b.sub ? `. ${b.sub}` : ''}`}
            accessibilityHint={n > 1 ? `Banner ${index + 1} of ${n}` : undefined}
            accessibilityActions={
              n > 1 ? [{ name: 'increment' }, { name: 'decrement' }] : undefined
            }
            onAccessibilityAction={(e) => {
              const next = e.nativeEvent.actionName === 'increment' ? index + 1 : index - 1;
              if (next >= 0 && next < n) onDot(next);
            }}
            onPress={() => onOpen(b)}
          >
            <BannerFace b={b} tone={index} width={width} height={height} />
          </Pressable>
        </Animated.View>
      </View>
      {n > 1 && (
        <View style={[s.dots, { bottom: BANNER_CARD_OVERLAP + 4 }]} pointerEvents="box-none">
          {banners.map((x2, i) => (
            <Pressable
              key={x2.id}
              accessibilityRole="button"
              accessibilityLabel={`Banner ${i + 1} of ${n}`}
              accessibilityState={{ selected: i === index }}
              onPress={() => onDot(i)}
              style={s.dotHit}
            >
              <View style={[s.dot, i === index && s.dotOn]} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * The carousel with its motion: it moves on every 5 s; a finger on it pauses it, the app in the
 * background stops it, and with Reduce Motion it never moves by itself. A swipe follows the
 * finger (less past either end); a dot jumps.
 */
export function BannerCarousel({
  banners,
  onOpen,
  onShown,
}: {
  banners: readonly HomeBanner[];
  onOpen: (b: HomeBanner) => void;
  /** Called once per banner when it is first shown (the banner_view event). */
  onShown?: (b: HomeBanner) => void;
}) {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [away, setAway] = useState(AppState.currentState !== 'active');
  const x = useRef(new Animated.Value(0)).current;
  const live = useRef({ index: 0, count: banners.length, reduced, width });
  live.current = { index, count: banners.length, reduced, width };
  const at = Math.min(index, Math.max(banners.length - 1, 0));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setAway(st !== 'active'));
    return () => sub.remove();
  }, []);

  const shownId = banners[at]?.id;
  useEffect(() => {
    const b = banners.find((y) => y.id === shownId);
    if (b) onShown?.(b);
    // Once per banner id: the parent keeps the set of ids already recorded.
  }, [shownId]);

  const go = (next: number, from: number) => {
    setIndex(next);
    if (live.current.reduced) {
      x.setValue(0);
      return;
    }
    x.setValue((next > from ? 1 : -1) * 40);
    Animated.timing(x, {
      toValue: 0,
      duration: 450,
      easing: easeOutExpo(),
      useNativeDriver: true,
    }).start();
  };

  const delay = slideAutoDelay({ count: banners.length, reduced, paused: held, hidden: away });
  useEffect(() => {
    if (delay === null) return;
    const id = setTimeout(() => {
      const { index: i, count } = live.current;
      go(nextBanner(Math.min(i, count - 1), count), -1);
    }, BANNER_AUTO_MS);
    return () => clearTimeout(id);
  }, [delay, index]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_e, g) => {
          const { index: i, count } = live.current;
          x.setValue(g.dx * dragFactor(g.dx, i, count));
        },
        onPanResponderRelease: (_e, g) => {
          const { index: i, count, width: w } = live.current;
          const next = swipeResult(g.dx, w, i, count);
          if (next !== i) go(next, i);
          else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
        },
        onPanResponderTerminate: () =>
          Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
      }),
    [],
  );

  return (
    <BannerView
      banners={banners}
      index={at}
      width={width}
      panHandlers={pan.panHandlers}
      x={x}
      onHold={setHeld}
      onOpen={onOpen}
      onDot={(i) => i !== at && go(i, at)}
    />
  );
}

/** A product card's photo, name and (price roles) price, inside a hero card. */
function CardProduct({ p }: { p: ProductCard }) {
  return (
    <>
      <Photo id={p.photo?.id} style={s.cardPhoto} />
      {/* Ruling 422 (b): one line that ends at a word */}
      <ClampedName style={s.cardName} lines={1} label={p.name}>
        {cardTitle(p.name, modelText(p.model))}
      </ClampedName>
      <CardPrice p={p} />
    </>
  );
}

/** The white cards over the banner's foot, scrolling sideways; nothing when none has data. */
export function HeroCardsView({
  cards,
  onOpen,
}: {
  cards: readonly HeroCard[];
  onOpen: (c: HeroCard) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.cards}
      accessibilityLabel="For you"
    >
      {cards.map((c) => (
        <Pressable
          key={c.key}
          accessibilityRole="link"
          accessibilityLabel={cardLabel(c)}
          onPress={() => onOpen(c)}
          style={s.card}
        >
          <Text style={s.cardTitle} numberOfLines={2}>
            {c.title}
          </Text>
          <HeroCardBody c={c} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** The words a screen reader says for a card. */
export function cardLabel(c: HeroCard): string {
  switch (c.key) {
    case 'offers':
    case 'buyAgain':
      return `${c.title}: ${c.product.name}`;
    case 'deliveries':
      return `${c.title}: ${c.awaiting} awaiting delivery${c.out > 0 ? `, ${c.out} out for delivery` : ''}`;
    case 'due':
      return `${c.title}: ${formatInr(c.dueThisWeek)} due this week`;
    case 'orders':
      return `${c.title}: ${c.waiting} awaiting approval`;
    case 'wish':
      return `${c.title}: ${c.count} ${c.count === 1 ? 'product' : 'products'}`;
  }
}

function HeroCardBody({ c }: { c: HeroCard }) {
  switch (c.key) {
    case 'offers':
    case 'buyAgain':
      return <CardProduct p={c.product} />;
    case 'deliveries':
      return (
        <View style={s.figs}>
          <Text style={s.big}>{c.awaiting}</Text>
          <Text style={s.figNote}>Awaiting delivery</Text>
          <Text style={s.big2} numberOfLines={1}>
            {c.out > 0 ? c.out : c.lastDispatched ? dayMonth(c.lastDispatched) : '–'}
          </Text>
          <Text style={s.figNote}>{c.out > 0 ? 'Out for delivery' : 'Last dispatched'}</Text>
        </View>
      );
    case 'due':
      return (
        <View style={s.figs}>
          <Text style={s.money} numberOfLines={1} adjustsFontSizeToFit>
            {formatInr(c.dueThisWeek)}
          </Text>
          <Text style={s.figNote}>Due this week, with overdue</Text>
          {c.overdue !== '0.00' && (
            <Text style={[s.figNote, s.red]} numberOfLines={1}>
              {formatInr(c.overdue)} overdue
            </Text>
          )}
        </View>
      );
    case 'orders':
      return (
        <View style={s.figs}>
          <Text style={s.big}>{c.waiting}</Text>
          <Text style={s.figNote}>Awaiting approval</Text>
        </View>
      );
    case 'wish':
      return (
        <>
          <Photo id={c.first.photo?.id} glyph="heart" style={s.cardPhoto} />
          <ClampedName style={s.cardName} lines={1}>
            {c.first.name}
          </ClampedName>
          <Text style={s.figNote}>
            {c.count} {c.count === 1 ? 'product' : 'products'}
          </Text>
        </>
      );
  }
}

const CARD_W = 148;

export const s = StyleSheet.create({
  shortcutBand: { backgroundColor: t.cardBg },
  // Ruling 424: the shortcuts and the cards start on the 16px page gutter
  shortcuts: { gap: 4, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 },
  shortcut: { width: 76, alignItems: 'center', gap: 6, minHeight: TARGET },
  circle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    overflow: 'hidden',
    backgroundColor: t.photoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brands: { alignItems: 'center', gap: 3 },
  circlePhoto: { width: 52, height: 52, backgroundColor: 'transparent' },
  shortcutLabel: {
    fontFamily: fontFamily.medium,
    fontSize: 12,
    lineHeight: 15,
    color: t.ink900,
    textAlign: 'center',
  },
  bannerBody: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 16,
    paddingTop: 12,
    gap: 12,
  },
  bannerWords: { flex: 1, gap: 6 },
  bannerHead: {
    fontFamily: fontFamily.bold,
    fontSize: 30,
    lineHeight: 34,
    letterSpacing: -0.4,
    color: t.ink900,
  },
  bannerSub: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 20, color: t.ink900 },
  cta: {
    alignSelf: 'flex-start',
    height: 36,
    marginTop: 8,
    paddingHorizontal: 18,
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: t.ink900,
  },
  ctaText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.surface },
  wordmark: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: r.badge,
    backgroundColor: t.cardBg,
  },
  wordmarkText: {
    fontFamily: fontFamily.bold,
    fontSize: 13,
    letterSpacing: 0.4,
    color: t.ink900,
  },
  plate: {
    borderRadius: r.sheet,
    backgroundColor: t.cardBg,
    padding: 10,
    ...lift,
  },
  platePhoto: { flex: 1, width: '100%', backgroundColor: 'transparent' },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  dotHit: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: hero.dot },
  dotOn: { backgroundColor: t.ink900, transform: [{ scaleX: 2.2 }] },
  cards: { gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  card: {
    width: CARD_W,
    minHeight: 188,
    padding: 12,
    gap: 4,
    borderRadius: r.card,
    backgroundColor: t.cardBg,
    ...lift,
  },
  cardTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 15,
    lineHeight: 19,
    color: t.ink900,
    marginBottom: 4,
  },
  cardPhoto: { width: CARD_W - 24, height: 84, borderRadius: r.tile },
  cardName: { fontFamily: fontFamily.regular, fontSize: 13, color: t.amber800 },
  figs: { gap: 0, marginTop: 2 },
  big: { fontFamily: fontFamily.semibold, fontSize: 26, lineHeight: 32, color: t.ink900 },
  big2: {
    marginTop: 6,
    fontFamily: fontFamily.semibold,
    fontSize: 20,
    lineHeight: 26,
    color: t.ink900,
  },
  money: { fontFamily: fontFamily.semibold, fontSize: 20, lineHeight: 28, color: t.ink900 },
  figNote: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.amber800 },
  red: { color: t.red700 },
});
