import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderHandlers,
} from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  cardBand,
  cardTitle,
  modelText,
  BANNER_ASPECT,
  BANNER_AUTO_MS,
  BANNER_CARD_OVERLAP,
  dayMonth,
  formatInr,
  HERO_STAGES,
  heroArtSrc,
  heroLayout,
  heroLongHeadline,
  nextBanner,
  type HeroCard,
  type HeroPlaced,
  type HeroProduct,
  type HeroStageKey,
  type HomeBanner,
  type ProductCard,
  type Shortcut,
} from '@mygronext/shared';
import { Icon, type IconName } from '../account/icons';
import { dragFactor, slideAutoDelay, swipeResult } from '../login/logic';
import { apiUrl } from '../api/client';
import { CardPrice, ClampedName, Photo, PhotoAuth } from '../shop/ui';
import { fontFamily, lift, r, t, TARGET } from '../theme';

/** Ease-out (Ruling 433: a 350 ms move), read when a motion starts (node tests need no Easing). */
const easeOut = () => Easing.out(Easing.cubic);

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
  bought: 'repeat',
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

/** Ruling 433: a slide's light stage, the API's, else by what it is (an older answer). */
export function slideStage(b: HomeBanner): HeroStageKey {
  if (b.stage) return b.stage;
  if (b.id === 'm1') return 'scheme';
  if (b.id === 'new') return 'new';
  if (b.id === 'bundles') return 'it';
  return 'offers';
}

/** A hero picture (the API's own route, at a width that covers it), with the session's headers. */
export function HeroArtImage({ p, w, h }: { p: HeroProduct; w: number; h: number }) {
  const headers = useContext(PhotoAuth);
  if (!headers) return null;
  return (
    <Image
      source={{
        uri: apiUrl(heroArtSrc(p.image, w * PixelRatio.get())),
        headers,
        // the address carries the picture's version: a saved copy is always right
        cache: 'force-cache',
      }}
      style={{ width: w, height: h }}
      resizeMode="contain"
      accessible={false}
    />
  );
}

/** One product standing on the stage: a soft floor shadow (an ellipse fading out), the cut-out. */
function StandingProduct({ p, at, k }: { p: HeroProduct; at: HeroPlaced; k: number }) {
  const w = at.width * k;
  const h = at.height * k;
  const sw = w * 0.7;
  const sh = 14 * k;
  return (
    <View
      style={{
        position: 'absolute',
        left: at.left * k,
        top: at.top * k,
        width: w,
        height: h,
        zIndex: at.z,
      }}
      pointerEvents="none"
    >
      <Svg
        width={sw}
        height={sh}
        style={{ position: 'absolute', left: (w - sw) / 2, top: h - sh / 2 }}
      >
        <Defs>
          <RadialGradient id={`fl-${p.code}`} cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor={t.btnText} stopOpacity="0.22" />
            <Stop offset="1" stopColor={t.btnText} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Ellipse cx={sw / 2} cy={sh / 2} rx={sw / 2} ry={sh / 2} fill={`url(#fl-${p.code})`} />
      </Svg>
      <HeroArtImage p={p} w={w} h={h} />
    </View>
  );
}

/**
 * Ruling 433 (review points 69 to 75, option A): one slide on its light colour stage, the web's
 * look scaled by width / 390. The stage is two SVG gradients (top left to bottom right, and one
 * wide soft white highlight behind the products); the words on the left (eyebrow, headline, one
 * fact line, the button that says where it goes, white for customer offers); two or three
 * products standing in a row measured from their real widths; the foot fading into the page
 * under the cards. A managed banner with its own picture shows it full bleed; an answer without
 * products (an older API) shows its single photo on a white plate. Never a price.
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
  const k = width / 390;
  const key = slideStage(b);
  const st = HERO_STAGES[key];
  const products = b.products ?? [];
  const placed = heroLayout(products, 'phone');
  const long = heroLongHeadline(b.headline);
  const quiet = key === 'offers';
  const fade = 96 * k;
  return (
    <View style={{ width, height, overflow: 'hidden', backgroundColor: st.to }}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`hs${tone}`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={st.from} />
            <Stop offset="1" stopColor={st.to} />
          </LinearGradient>
          <RadialGradient
            id={`hl${tone}`}
            cx={width * 0.74}
            cy={height * 0.46}
            rx={width * 0.46}
            ry={height * 0.62}
            gradientUnits="userSpaceOnUse"
          >
            <Stop offset="0" stopColor={t.cardBg} stopOpacity="0.75" />
            <Stop offset="0.7" stopColor={t.cardBg} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id={`hf${tone}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={t.pageBg} stopOpacity="0" />
            <Stop offset="1" stopColor={t.pageBg} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#hs${tone})`} />
        <Rect width={width} height={height} fill={`url(#hl${tone})`} />
      </Svg>
      {products.length === 0 && b.image !== null && (
        <Image source={{ uri: b.image }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      )}
      {placed.map((at) => (
        <StandingProduct key={products[at.index]!.code} p={products[at.index]!} at={at} k={k} />
      ))}
      {placed.length === 0 && b.image === null && b.photo !== null && (
        <View style={[s.plate, { right: 16 * k, top: 40 * k, width: 150 * k, height: 150 * k }]}>
          <Photo id={b.photo.id} size="full" style={s.platePhoto} />
        </View>
      )}
      <Svg
        width={width}
        height={fade}
        style={{ position: 'absolute', left: 0, top: height - fade }}
        pointerEvents="none"
      >
        <Rect width={width} height={fade} fill={`url(#hf${tone})`} />
      </Svg>
      <View style={{ position: 'absolute', left: 16 * k, top: 28 * k, width: 190 * k }}>
        {b.eyebrow ? (
          <Text
            style={[
              s.eyebrow,
              { fontSize: 11 * k, lineHeight: 16 * k, color: st.eyebrow },
              key === 'scheme' && s.eyebrowScheme,
            ]}
            numberOfLines={1}
          >
            {b.eyebrow.toUpperCase()}
          </Text>
        ) : null}
        <Text
          style={[
            s.head,
            {
              maxWidth: 176 * k,
              marginTop: 4 * k,
              fontSize: (long ? 20 : 24) * k,
              lineHeight: (long ? 24 : 28) * k,
            },
          ]}
          numberOfLines={2}
        >
          {b.headline}
        </Text>
        {b.sub !== null && (
          <Text
            style={[s.fact, { marginTop: 6 * k, fontSize: 13 * k, lineHeight: 18 * k }]}
            numberOfLines={1}
          >
            {b.sub}
          </Text>
        )}
        <View
          style={[
            s.cta,
            quiet && s.ctaQuiet,
            { height: 36 * k, marginTop: 12 * k, paddingHorizontal: 16 * k },
          ]}
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={[s.ctaText, { fontSize: 14 * k }]} numberOfLines={1}>
            {b.cta ?? 'Shop now'}
          </Text>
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
  /** The track's offset (all slides in a row, the first again at the end for the wrap). */
  x?: Animated.Value;
  onHold?(held: boolean): void;
  onOpen(b: HomeBanner): void;
  onDot(i: number): void;
}

/**
 * The slider as drawn: every slide in one row (the first again at its end, so the last moves on
 * to the first as a forward move), each a link; the dots, which only show the place (the swipe is
 * the control; a screen reader steps with increment / decrement).
 */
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
  const n = banners.length;
  if (n === 0) return null;
  const height = Math.round(width / BANNER_ASPECT);
  const k = width / 390;
  const row = n > 1 ? [...banners, banners[0]!] : banners;
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      <View
        {...panHandlers}
        onTouchStart={() => onHold?.(true)}
        onTouchEnd={() => onHold?.(false)}
        onTouchCancel={() => onHold?.(false)}
        accessible={false}
      >
        <Animated.View
          style={[
            { flexDirection: 'row', width: width * row.length },
            x
              ? { transform: [{ translateX: x }] }
              : { transform: [{ translateX: -index * width }] },
          ]}
        >
          {row.map((b, i) => {
            const real = i % n;
            const here = real === index && i < n;
            return (
              <Pressable
                key={`${b.id}-${i}`}
                accessibilityRole="link"
                accessibilityElementsHidden={!here}
                importantForAccessibility={here ? 'yes' : 'no-hide-descendants'}
                accessibilityLabel={`${b.headline}.${b.sub ? ` ${b.sub}.` : ''}${
                  n > 1 ? ` Slide ${real + 1} of ${n}.` : ''
                }`}
                accessibilityActions={
                  n > 1 ? [{ name: 'increment' }, { name: 'decrement' }] : undefined
                }
                onAccessibilityAction={(e) => {
                  const next = e.nativeEvent.actionName === 'increment' ? index + 1 : index - 1;
                  if (next >= 0 && next < n) onDot(next);
                }}
                onPress={() => onOpen(b)}
              >
                <BannerFace b={b} tone={i} width={width} height={height} />
              </Pressable>
            );
          })}
        </Animated.View>
      </View>
      {n > 1 && (
        <View
          style={[s.dots, { bottom: (BANNER_CARD_OVERLAP + 10) * k }]}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
        >
          {banners.map((b2, i) => (
            <View key={b2.id} style={[s.dot, i === index && s.dotOn]} />
          ))}
        </View>
      )}
    </View>
  );
}

/** Ruling 433: after a manual swipe the slider waits this long before moving on. */
const MANUAL_HOLD_MS = 10_000;
/** Ruling 433: one slide moves in 350 ms, ease-out. */
const MOVE_MS = 350;

/**
 * The slider with its motion (Ruling 433, point 73): it moves on every 5 s in 350 ms, ease-out,
 * the last on to the first as a forward move. It waits while a finger is on it, while the app is
 * in the background, and for 10 s after a manual swipe; with Reduce Motion it never moves by
 * itself and a swipe changes the slide at once. One slide a swipe, snapping; a vertical drag
 * scrolls the page.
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
  const [holdUntil, setHoldUntil] = useState(0);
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

  const go = (next: number, from: number, manual: boolean) => {
    const { count, reduced: still, width: w } = live.current;
    if (manual) setHoldUntil(Date.now() + MANUAL_HOLD_MS);
    setIndex(next);
    // the last on to the first: forward, onto the copy of the first at the row's end
    const to = next === 0 && from === count - 1 && !manual ? count : next;
    if (still) {
      x.setValue(-next * w);
      return;
    }
    Animated.timing(x, {
      toValue: -to * w,
      duration: MOVE_MS,
      easing: easeOut(),
      useNativeDriver: true,
    }).start(() => {
      if (to === count) x.setValue(0);
    });
  };

  useEffect(() => {
    x.setValue(-at * width);
  }, [width]);

  const delay = slideAutoDelay({ count: banners.length, reduced, paused: held, hidden: away });
  useEffect(() => {
    if (delay === null) return;
    const id = setTimeout(
      () => {
        const { index: i, count } = live.current;
        const from = Math.min(i, count - 1);
        go(nextBanner(from, count), from, false);
      },
      Math.max(BANNER_AUTO_MS, holdUntil - Date.now()),
    );
    return () => clearTimeout(id);
  }, [delay, index, holdUntil]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_e, g) => {
          const { index: i, count, width: w } = live.current;
          x.setValue(-i * w + g.dx * dragFactor(g.dx, i, count));
        },
        onPanResponderRelease: (_e, g) => {
          const { index: i, count, width: w } = live.current;
          const next = swipeResult(g.dx, w, i, count);
          if (next !== i) go(next, i, true);
          else {
            setHoldUntil(Date.now() + MANUAL_HOLD_MS);
            Animated.spring(x, { toValue: -i * w, useNativeDriver: true, bounciness: 4 }).start();
          }
        },
        onPanResponderTerminate: () => {
          const { index: i, width: w } = live.current;
          Animated.spring(x, { toValue: -i * w, useNativeDriver: true }).start();
        },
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
      onDot={(i) => i !== at && go(i, at, true)}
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
      // Ruling 433 (point 76): the firm's last four billed models, each with a one-line label
      if (c.grid !== null)
        return (
          <View style={s.grid}>
            {c.grid.map((p) => (
              <View key={p.id} style={s.gridCell}>
                <Photo id={p.photo?.id} style={s.gridPhoto} />
                <Text style={s.gridName} numberOfLines={1}>
                  {cardTitle(p.name, modelText(p.model))}
                </Text>
              </View>
            ))}
          </View>
        );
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
            <Text style={[s.figNote, s.red]}>{formatInr(c.overdue)} overdue</Text>
          )}
        </View>
      );
    case 'orders':
      return (
        <>
          <View style={s.figs}>
            <Text style={s.big}>{c.waiting}</Text>
            <Text style={s.figNote}>Awaiting approval</Text>
          </View>
          {/* Ruling 433 (point 76): the newest waiting order's items; no photo, no row */}
          {c.photos.length > 0 && (
            <View style={s.row}>
              {c.photos.map((p) => (
                <Photo key={p.id} id={p.id} style={s.rowPhoto} />
              ))}
            </View>
          )}
        </>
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
  // Ruling 433 (option A): the words on the light stage; sizes are scaled by width / 390 inline
  eyebrow: { fontFamily: fontFamily.bold, letterSpacing: 0.9 },
  // the GroNext scheme's own stage (slot 1 only): amber on black
  eyebrowScheme: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: t.ink900,
    color: t.amber500,
  },
  head: { fontFamily: fontFamily.bold, letterSpacing: -0.2, color: t.btnText },
  fact: { fontFamily: fontFamily.regular, color: t.btnText },
  cta: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
  },
  ctaQuiet: { borderColor: t.btnSecondaryEdge, backgroundColor: t.btnSecondary },
  ctaText: { fontFamily: fontFamily.semibold, color: t.btnText },
  plate: {
    position: 'absolute',
    borderRadius: 16,
    backgroundColor: t.cardBg,
    padding: 12,
  },
  platePhoto: { flex: 1, width: '100%', backgroundColor: 'transparent' },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  // 6 pt dots, the ink at 35%; the current one an 18 x 6 bar in the ink
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.btnText, opacity: 0.35 },
  dotOn: { width: 18, opacity: 1 },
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
  // Ruling 433 (point 76): Buy again's 2 x 2 grid; Your orders' row of item photos
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  gridCell: { width: (CARD_W - 24 - 6) / 2, gap: 2 },
  gridPhoto: { width: (CARD_W - 24 - 6) / 2, height: 52, borderRadius: 4 },
  gridName: { fontFamily: fontFamily.regular, fontSize: 11, lineHeight: 14, color: t.ink900 },
  row: { flexDirection: 'row', gap: 6, marginTop: 8 },
  rowPhoto: { flex: 1, height: 48, borderRadius: 4 },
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
