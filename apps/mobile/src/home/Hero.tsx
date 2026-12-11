import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Image,
  PanResponder,
  PixelRatio,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderHandlers,
} from 'react-native';
import { Pressable } from '../ui/Press';
import { EdgeScroll } from '../ui/Bleed';
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  cardTitle,
  modelText,
  BANNER_ASPECT,
  BANNER_AUTO_MS,
  dayMonth,
  fromPaise,
  toPaise,
  HERO_STAGES,
  heroArtSrc,
  heroCardKey,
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
import { fontFamily, lift, t, TARGET } from '../theme';
import { az, compactInr, SHORTCUT_TINT } from '../amazon';
import { BrandLogo, hasLogoFile } from '../shop/BrandLogo';
import { heroCardWidth } from '../ui/layout';
import {
  useContentWidth,
  useHeroWidth,
  useRightInset,
  useStatusColumn,
  useWindow,
} from '../ui/useLayout';
import { pressedFx } from '../ui/ds';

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

/** A brand circle after the shortcuts: a brand the catalogue has (the API's brand facet). */
export interface BrandCircle {
  slug: string;
  name: string;
}

/**
 * The round shortcut row (owner 27-11-2026, Amazon's logo circles): 58 pt circles in 72 pt
 * columns 12 pt apart (5.5 show at 390, the cut one says "scroll"), a 12 pt label on one line
 * under each. Each utility shortcut is its own solid colour with a white 26 pt icon; then the
 * catalogue's brands, each its logo on white in a hairline ring (the name when no logo file).
 */
export function ShortcutRowView({
  tiles,
  onOpen,
  brands = [],
  onBrand,
}: {
  tiles: readonly ShortcutTile[];
  onOpen: (k: Shortcut['key']) => void;
  brands?: readonly BrandCircle[];
  onBrand?: (b: BrandCircle) => void;
}) {
  const shownBrands = onBrand ? brands : [];
  // Ruling 495: on the folded Duo the row sits beside the status column, so it scrolls inside the
  // content (its white band still reaches the edge) and no shortcut rests under the clock
  const column = useStatusColumn();
  if (tiles.length === 0 && shownBrands.length === 0) return null;
  const Row = column > 0 ? ScrollView : EdgeScroll;
  const row = (
    <Row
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
          style={({ pressed }) => [s.shortcut, pressed && pressedFx]}
        >
          <View style={[s.circle, { backgroundColor: SHORTCUT_TINT[x.key] }]}>
            {x.photo !== null ? (
              <Photo id={x.photo} style={s.circlePhoto} />
            ) : (
              <Icon name={SHORTCUT_ICON[x.key]} size={az.circleIcon} color={t.ink900} />
            )}
          </View>
          <Text style={s.shortcutLabel} numberOfLines={1}>
            {x.label}
          </Text>
        </Pressable>
      ))}
      {shownBrands.map((b) => (
        <Pressable
          key={`brand-${b.slug}`}
          accessibilityRole="link"
          accessibilityLabel={`${b.name} store`}
          onPress={() => onBrand?.(b)}
          style={({ pressed }) => [s.shortcut, pressed && pressedFx]}
        >
          <View style={[s.circle, s.brandCircle]}>
            {hasLogoFile(b.slug) ? (
              <BrandLogo slug={b.slug} box={{ w: 42, h: 22 }} />
            ) : (
              // v3 audit (four reviews): a long name broke mid-word in the circle ("Elmst / rad");
              // the circle shows initials, the label under it the full name
              <Text style={s.brandInitial} numberOfLines={1}>
                {brandInitials(b.name)}
              </Text>
            )}
          </View>
          <Text style={s.shortcutLabel} numberOfLines={1}>
            {b.name}
          </Text>
        </Pressable>
      ))}
    </Row>
  );
  return column > 0 ? <View style={[s.shortcutBand, { paddingRight: column }]}>{row}</View> : row;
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
  art = width,
  inset = 0,
  bare = false,
}: {
  b: HomeBanner;
  tone: number;
  width: number;
  height: number;
  /** No cards sit over the foot (a brand login): the fade into the page is a short one. */
  bare?: boolean;
  /** Ruling 464: the slide's design width (the words and products); the stage fills `width`. */
  art?: number;
  /** Ruling 478: the part of `width` under the right safe area: the stage fills it, the art does not. */
  inset?: number;
}) {
  const k = art / 390;
  // Ruling 479: on a wide stage the words sit on the page gutter (in line with the shortcuts and the
  // cards) and the products on the content's right edge, not one phone-sized block in the middle.
  // A phone's stage is the art's width, so both are 0 there, as before.
  // Ruling 481: the Duo's right column holds only the clock and camera at the top, so below the top
  // bar the art may use the stage to its edge; the products line up with the cards' right edge.
  const spare = Math.max(0, width - art - (inset > 0 ? 16 : 0));
  const ox = spare;
  const tx = spare > 0 ? 16 - 16 * k : 0;
  // owner 02-12-2026: on a wide banner the words use the room up to the products (a phone keeps
  // its 190 pt column), so a headline and its button read whole
  const wordsW = spare > 0 ? Math.max(190 * k, ox - (tx + 16 * k) - 24) : 190 * k;
  const key = slideStage(b);
  const st = HERO_STAGES[key];
  const products = b.products ?? [];
  const placed = heroLayout(products, 'phone');
  const long = heroLongHeadline(b.headline);
  const quiet = key === 'offers';
  const fade = (bare ? 24 : 96) * k;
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
            cx={ox + art * 0.74}
            cy={height * 0.46}
            rx={art * 0.46}
            ry={height * 0.62}
            gradientUnits="userSpaceOnUse"
          >
            <Stop offset="0" stopColor={t.cardBg} stopOpacity="0.75" />
            <Stop offset="0.7" stopColor={t.cardBg} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#hs${tone})`} />
        <Rect width={width} height={height} fill={`url(#hl${tone})`} />
      </Svg>
      <WideArt left={ox} width={art} height={height}>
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
      </WideArt>
      <Svg
        width={width}
        height={fade}
        style={{ position: 'absolute', left: 0, top: height - fade }}
        pointerEvents="none"
      >
        {/* Android resolves url(#id) only inside its own Svg (iOS shares ids across Svgs: the fill
            was black there), so this gradient is defined here, not in the stage Svg above. */}
        <Defs>
          <LinearGradient id={`hf${tone}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={t.pageBg} stopOpacity="0" />
            <Stop offset="1" stopColor={t.pageBg} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={fade} fill={`url(#hf${tone})`} />
      </Svg>
      <View style={{ position: 'absolute', left: tx + 16 * k, top: 28 * k, width: wordsW }}>
        {b.eyebrow ? (
          <Text
            style={[
              s.eyebrow,
              { fontSize: 12 * k, lineHeight: 16 * k, color: st.eyebrow },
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
              maxWidth: wordsW - 14 * k,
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

/**
 * Ruling 464: the foreground of a slide, centred on the full-width stage. Always the same View
 * (left 0 and the full width on a phone), so a fold or unfold keeps the same tree (Ruling 471).
 */
function WideArt({
  left,
  width,
  height,
  children,
}: {
  left: number;
  width: number;
  height: number;
  children: ReactNode;
}) {
  return (
    <View style={{ position: 'absolute', left, top: 0, width, height }} pointerEvents="box-none">
      {children}
    </View>
  );
}
/**
 * The foot of a slide is kept free for the white cards that sit over it (BANNER_CARD_OVERLAP). A
 * Home without those cards (a brand login has none: they are a store's) would show that foot as
 * an empty band, so its slide is this much shorter at 390 pt, scaled with the art.
 */
export const BANNER_BARE_CUT = 96;

/** What a slide without cards over its foot loses in height (0 with cards). */
export const bannerCut = (art: number, bare = false): number =>
  bare ? Math.round(BANNER_BARE_CUT * (art / 390)) : 0;

/** A slide's height: the shared ratio, less the unused foot when no cards sit over it. */
export const bannerHeight = (art: number, bare = false): number =>
  Math.round(art / BANNER_ASPECT) - bannerCut(art, bare);

interface CarouselProps {
  banners: readonly HomeBanner[];
  index: number;
  width: number;
  /** Ruling 464: the slide's design width on a wide window (defaults to `width`). */
  art?: number;
  /** Ruling 478: the right safe area `width` includes (the stage runs under it; the art stays clear). */
  inset?: number;
  /** No cards over the foot (a brand login): the slide is BANNER_BARE_CUT shorter. */
  bare?: boolean;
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
  art = width,
  inset = 0,
  bare = false,
  panHandlers,
  x,
  onHold,
  onOpen,
  onDot,
}: CarouselProps) {
  const n = banners.length;
  if (n === 0) return null;
  const height = bannerHeight(art, bare);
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
                <BannerFace
                  b={b}
                  tone={i}
                  width={width}
                  height={height}
                  art={art}
                  inset={inset}
                  bare={bare}
                />
              </Pressable>
            );
          })}
        </Animated.View>
      </View>
      {/* owner 27-11-2026: no dots on the banner (swipe and auto-advance only) */}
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
  bare = false,
}: {
  /** No cards over the banner's foot (a brand login): a shorter slide. */
  bare?: boolean;
  banners: readonly HomeBanner[];
  onOpen: (b: HomeBanner) => void;
  /** Called once per banner when it is first shown (the banner_view event). */
  onShown?: (b: HomeBanner) => void;
}) {
  // Ruling 478: the stage runs out under the right safe area (the page pads it again)
  const inset = useRightInset();
  const width = useContentWidth() + inset;
  const art = useHeroWidth();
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
      art={art}
      inset={inset}
      bare={bare}
      panHandlers={pan.panHandlers}
      x={x}
      onHold={setHeld}
      onOpen={onOpen}
      onDot={(i) => i !== at && go(i, at, true)}
    />
  );
}

/**
 * A product inside a Home card (owner 27-11, Amazon's "Buy it again"): one large square photo,
 * the name in link teal on two lines, the plain price.
 */
function CardProduct({ p }: { p: ProductCard }) {
  return (
    <>
      <Photo id={p.photo?.id} style={s.cardPhoto} />
      <ClampedName style={s.cardName} lines={2} label={p.name}>
        {cardTitle(p.name, modelText(p.model))}
      </ClampedName>
      <CardPrice p={p} size={17} plain />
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
  const win = useWindow();
  const inset = useRightInset();
  if (cards.length === 0) return null;
  // nothing with a photo in the row (a new store): shorter cards, all one height (the row stretches)
  const compact = cards.every(
    (c) => c.key === 'empty' || c.key === 'due' || c.key === 'deliveries',
  );
  // Ruling 466: on a wide window the cards share the content width (a phone keeps CARD_W).
  // Ruling 481 kept: the row runs on under the Duo's right column, but the cards are sized to the width
  // the screen really has, so the last card is never cut at the edge (03-12 review).
  const fit = win.wide ? heroCardWidth(win.width, cards.length, CARD_W) : undefined;
  // A wide window with up to six cards: the cards share the row's real width (flex), whatever rail
  // or inset the screen holds, so the last one is never cut at the edge. Otherwise a swipe row.
  const share = fit !== undefined && cards.length <= 6;
  const items = cards.map((c) => (
    <Pressable
      key={heroCardKey(c)}
      accessibilityRole="link"
      accessibilityLabel={cardLabel(c)}
      onPress={() => onOpen(c)}
      style={({ pressed }) => [
        s.card,
        share ? s.cardShare : fit !== undefined && { width: fit },
        compact && s.cardCompact,
        pressed && pressedFx,
      ]}
    >
      <Text style={s.cardTitle} numberOfLines={2}>
        {c.title}
      </Text>
      <HeroCardBody c={c} />
    </Pressable>
  ));
  if (share)
    return (
      <View style={s.cardsShare} accessibilityLabel="For you">
        {items}
      </View>
    );
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={inset > 0 ? { marginRight: -inset } : undefined}
      contentContainerStyle={s.cards}
      accessibilityLabel="For you"
    >
      {items}
    </ScrollView>
  );
}

/**
 * UX review 09-12-2026, H6: the due card's two figures, in paise (never floats): the overdue part
 * and what falls due within 7 days on top of it; null when there is none.
 */
export function dueFigures(c: { dueThisWeek: string; overdue: string }): {
  overdue: string | null;
  soon: string | null;
} {
  const od = toPaise(c.overdue);
  const soon = toPaise(c.dueThisWeek) - od;
  return { overdue: od !== 0n ? c.overdue : null, soon: soon > 0n ? fromPaise(soon) : null };
}

/** A short figure as a screen reader should say it: "₹9.8 lakh", "₹1.25 crore", "₹8,500". */
const spokenInr = (m: string): string =>
  compactInr(m).replace(/ L$/, ' lakh').replace(/ Cr$/, ' crore');

/** The words a screen reader says for a card. */
export function cardLabel(c: HeroCard): string {
  switch (c.key) {
    case 'empty':
      return `${c.title}: ${c.note}`;
    case 'buyAgain':
      return `${c.title}: ${c.product.name}`;
    case 'deliveries':
      return `${c.title}: ${c.awaiting} awaiting delivery${c.out > 0 ? `, ${c.out} out for delivery` : ''}`;
    case 'due': {
      // H6: the figures the card shows, in the card's own words
      const f = dueFigures(c);
      const parts = [
        f.overdue !== null ? `${spokenInr(f.overdue)} overdue` : null,
        f.soon !== null ? `${spokenInr(f.soon)} due in 7 days` : null,
      ].filter((x): x is string => x !== null);
      return `${c.title}: ${parts.join(', ')}`;
    }
    case 'orders':
      return `${c.title}: ${c.waiting} awaiting approval`;
    case 'wish':
      return `${c.title}: ${c.count} ${c.count === 1 ? 'product' : 'products'}`;
  }
}

/** A big figure (28 pt) with its teal caption under it, as Amazon's Delivery Summary. */
function Fig({
  big,
  note,
  second,
  bad,
}: {
  big: string;
  note: string;
  second?: boolean;
  bad?: boolean;
}) {
  return (
    <View style={second ? s.figSecond : undefined}>
      <Text style={s.big} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {big}
      </Text>
      <Text style={bad ? [s.figNote, s.figBad] : s.figNote} numberOfLines={2}>
        {note}
      </Text>
    </View>
  );
}

function HeroCardBody({ c }: { c: HeroCard }) {
  switch (c.key) {
    case 'empty':
      return <Text style={s.figNoteSmall}>{c.note}</Text>;
    case 'buyAgain':
      // owner 27-11 (Amazon): one large photo, not the 2 x 2 grid
      return <CardProduct p={c.product} />;
    case 'deliveries':
      return (
        <View style={s.figs}>
          <Fig big={String(c.awaiting)} note="Awaiting delivery" />
          {/* L8 (UX review 09-12-2026): nothing dispatched yet says so, not a bare dash */}
          {c.out > 0 || c.lastDispatched ? (
            <Fig
              second
              big={c.out > 0 ? String(c.out) : dayMonth(c.lastDispatched ?? '')}
              note={c.out > 0 ? 'Out for delivery' : 'Last dispatched'}
            />
          ) : (
            <Fig second big="0" note="Nothing dispatched yet" />
          )}
        </View>
      );
    case 'due': {
      // the overdue part, then what falls due within 7 days on top of it (each only when any)
      // H6: paise maths (shared with the screen reader's words)
      const f = dueFigures(c);
      return (
        <View style={s.figs}>
          {f.overdue !== null && <Fig bad big={compactInr(f.overdue)} note="Overdue" />}
          {f.soon !== null && (
            <Fig second={f.overdue !== null} big={compactInr(f.soon)} note="Due in 7 days" />
          )}
        </View>
      );
    }
    case 'orders':
      return (
        <>
          <View style={s.figs}>
            <Fig big={String(c.waiting)} note="Awaiting approval" />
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
          <ClampedName style={s.cardName} lines={2}>
            {c.first.name}
          </ClampedName>
          <Text style={s.figNoteSmall}>
            {c.count} {c.count === 1 ? 'product' : 'products'}
          </Text>
        </>
      );
  }
}

// review P0 point 6: two and a half cards at 390 px
// owner 27-11 (Amazon): 150 pt cards, two and a half at 390
const CARD_W = 150;

export const s = StyleSheet.create({
  shortcutBand: { backgroundColor: t.cardBg },
  // Ruling 424: the shortcuts and the cards start on the 16px page gutter; Ruling 511: the first
  // word ("Buy again", wider than its circle) starts on it, not 3 pt left of it
  shortcuts: { gap: az.circleGap, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8 },
  // owner 27-11: every label on one line, whole words: the column is as wide as its word
  shortcut: {
    minWidth: az.circleColumn,
    paddingHorizontal: 2,
    alignItems: 'center',
    gap: 5,
    minHeight: TARGET,
  },
  circle: {
    width: az.circle,
    height: az.circle,
    borderRadius: az.circle / 2,
    overflow: 'hidden',
    backgroundColor: t.photoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandCircle: { backgroundColor: t.cardBg, borderWidth: 1, borderColor: az.hair },
  brandInitial: {
    paddingHorizontal: 6,
    fontFamily: fontFamily.bold,
    fontSize: 15,
    letterSpacing: 0.5,
    color: t.ink900,
    textAlign: 'center',
  },
  circlePhoto: { width: 40, height: 40, backgroundColor: 'transparent' },
  shortcutLabel: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    lineHeight: 16,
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
  cards: { gap: 10, paddingHorizontal: 12, paddingBottom: 12 },
  card: {
    width: CARD_W,
    minHeight: 206,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 4,
    borderRadius: 12,
    backgroundColor: t.cardBg,
    ...lift,
  },
  cardCompact: { minHeight: 132 },
  cardsShare: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingBottom: 12 },
  cardShare: { flex: 1, width: undefined, minWidth: 0 },
  cardTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    lineHeight: 21,
    color: t.btnText,
    marginBottom: 4,
  },
  cardPhoto: {
    width: CARD_W - 20,
    height: CARD_W - 40,
    borderRadius: 4,
    backgroundColor: 'transparent',
  },
  row: { flexDirection: 'row', gap: 6, marginTop: 10 },
  rowPhoto: { flex: 1, height: 48, borderRadius: 4 },
  cardName: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 18, color: az.link },
  figs: { marginTop: 2 },
  figSecond: { marginTop: 10 },
  big: { fontFamily: fontFamily.regular, fontSize: 28, lineHeight: 34, color: t.btnText },
  figNote: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 18, color: az.link },
  figBad: { color: t.red700 },
  figNoteSmall: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 17, color: t.ink600 },
  red: { color: t.red700 },
});

/** Two letters for a brand circle without a logo file: "Elmstrad" → "EL", "Blue Star" → "BS". */
export function brandInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const two = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '').slice(0, 2);
  return two.toUpperCase();
}
