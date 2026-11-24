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
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  cardBand,
  cardTitle,
  modelText,
  BANNER_ASPECT,
  BANNER_AUTO_MS,
  BANNER_CARD_OVERLAP,
  dayMonth,
  formatInr,
  heroKit,
  heroStage,
  nextBanner,
  STAGE_BASE,
  type HeroCard,
  type HomeBanner,
  type ProductCard,
  type Shortcut,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { dragFactor, slideAutoDelay, swipeResult } from '../login/logic';
import { FocalArt, LogoMark, logoSource } from '../shop/BrandLogo';
import { CardPrice, ClampedName, Photo } from '../shop/ui';
import { EASE_OUT_EXPO, fontFamily, lift, r, stage, t, TARGET } from '../theme';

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
  brands: 'brands',
};

export interface ShortcutTile extends Shortcut {
  /** A catalogue photo (a product of that shelf), else the glyph. */
  photo: string | null;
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
            {x.photo !== null ? (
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

/**
 * Ruling 427: one banner as a campaign stage. With the brand's key visual: the picture full
 * bleed (cropped on its focus point) under a dark scrim on the words' side. Without: a
 * near-black stage, one glow in the brand's colour behind the product's photo on a white plate.
 * Over either: the brand's logo on a white chip, the eyebrow, the headline, the offer pill (real
 * counts and dates) and a yellow Shop now. A hard edge at the foot: the cards float over it.
 */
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
  const look = heroStage(b);
  const kit = heroKit(b.kit);
  const logo = kit !== null && kit.logo !== null ? logoSource(kit.key) : null;
  const art = b.art ?? null;
  const plate = Math.min(128, Math.round(width * 0.32));
  return (
    <View style={{ width, height, backgroundColor: look.base, overflow: 'hidden' }}>
      {art !== null ? (
        <>
          <FocalArt img={art} aspect={width / height} style={StyleSheet.absoluteFill} />
          <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={`hs${tone}`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={STAGE_BASE} stopOpacity="0.9" />
                <Stop offset="0.45" stopColor={STAGE_BASE} stopOpacity="0.75" />
                <Stop offset="0.78" stopColor={STAGE_BASE} stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Rect width={width} height={height} fill={`url(#hs${tone})`} />
          </Svg>
        </>
      ) : (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient
              id={`hg${tone}`}
              cx={width * 0.76}
              cy={body * 0.52}
              r={Math.min(width, height) * 0.6}
              gradientUnits="userSpaceOnUse"
            >
              <Stop offset="0" stopColor={look.glow} stopOpacity={look.glowAlpha} />
              <Stop offset="1" stopColor={look.glow} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width={width} height={height} fill={`url(#hg${tone})`} />
        </Svg>
      )}
      <View style={[s.bannerBody, { height: body }]}>
        <View style={[s.bannerWords, art !== null && s.bannerWordsArt]}>
          {logo !== null && kit !== null && kit.logo !== null && (
            <View style={s.chip}>
              <LogoMark
                uri={logo}
                aspect={kit.logo}
                weight={kit.weight}
                box={{ w: 84, h: 20 }}
                name={kit.name}
                fill={0.7}
              />
            </View>
          )}
          {b.eyebrow ? (
            <View style={s.eyebrow}>
              <Text style={[s.eyebrowText, { color: look.eyebrow }]} numberOfLines={1}>
                {b.eyebrow.toUpperCase()}
              </Text>
              <View style={[s.eyebrowRule, { backgroundColor: look.eyebrow }]} />
            </View>
          ) : null}
          <Text style={s.bannerHead} numberOfLines={3}>
            {b.headline}
          </Text>
          {b.sub !== null && (
            <View style={s.pill}>
              <Text style={s.pillText} numberOfLines={2}>
                {b.sub}
              </Text>
            </View>
          )}
          <View style={s.cta} importantForAccessibility="no-hide-descendants">
            <Text style={s.ctaText}>Shop now</Text>
          </View>
        </View>
        {art === null && (
          <View style={[s.plate, { width: plate, height: plate }]}>
            {b.photo !== null ? (
              <Photo id={b.photo.id} size="full" style={s.platePhoto} />
            ) : b.image !== null ? (
              <Image source={{ uri: b.image }} style={s.platePhoto} resizeMode="contain" />
            ) : null}
          </View>
        )}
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
        <View style={[s.dots, { bottom: BANNER_CARD_OVERLAP + 10 }]} pointerEvents="box-none">
          <View style={s.dotsCapsule}>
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
          style={[
            s.card,
            // Ruling 428: a 3 px band by what the card is
            { borderTopColor: cardBand(c.key, c.key === 'due' && c.overdue !== '0.00') },
          ]}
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

// review P0 point 6: two and a half cards at 390 px
const CARD_W = 140;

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
    paddingTop: 14,
    paddingBottom: 22,
    gap: 12,
  },
  bannerWords: { flex: 1, gap: 7, alignItems: 'flex-start' },
  bannerWordsArt: { flex: 0, width: '66%' },
  chip: {
    height: 30,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: stage.chip,
  },
  eyebrow: { gap: 4, marginTop: 2 },
  eyebrowText: { fontFamily: fontFamily.bold, fontSize: 12, lineHeight: 16, letterSpacing: 1 },
  eyebrowRule: { width: 24, height: 2, borderRadius: 1 },
  bannerHead: {
    fontFamily: fontFamily.bold,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.4,
    color: stage.ink,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: stage.pillLine,
    backgroundColor: stage.pillBg,
  },
  pillText: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 18, color: stage.ink },
  cta: {
    height: 40,
    marginTop: 2,
    paddingHorizontal: 20,
    justifyContent: 'center',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: stage.ctaLine,
    backgroundColor: t.btnPrimary,
  },
  ctaText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.ink900 },
  plate: {
    borderRadius: 16,
    backgroundColor: stage.plate,
    padding: 10,
    shadowOpacity: 0.5,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 20 },
    elevation: 6,
  },
  platePhoto: { flex: 1, width: '100%', backgroundColor: 'transparent' },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  dotsCapsule: {
    flexDirection: 'row',
    paddingHorizontal: 4,
    borderRadius: 999,
    backgroundColor: stage.dots,
  },
  dotHit: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: stage.dot },
  dotOn: { width: 18, backgroundColor: stage.dotOn },
  cards: { gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  card: {
    width: CARD_W,
    minHeight: 188,
    padding: 12,
    gap: 4,
    borderRadius: r.card,
    borderTopWidth: 3,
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
