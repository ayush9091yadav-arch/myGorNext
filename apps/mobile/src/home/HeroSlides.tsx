import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, StyleSheet, Text, View } from 'react-native';
import { BANNER_AUTO_MS, brandKit, kitByKey, type HomeBanner } from '@mygronext/shared';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { BrandLogo, FocalArt, hasLogoFile } from '../shop/BrandLogo';
import { Photo } from '../shop/ui';
import { HeroArtImage } from './Hero';
import { PressScale } from '../ui/PressScale';
import { MOTION } from '../ui/motion';
import { fontFamily, homeHero } from '../theme';

/*
 * Home hero redesign (owner 11-12-2026, preview): the banners as big rounded cards in a row, the
 * next one peeking at the right edge, a pager under them (the open slide's dot a longer pill).
 * Each slide is drawn from its brand (see HeroSlide). Never a price on a banner (Ruling 347).
 *
 * Motion (Emil Kowalski): the row is a native paging scroll (snap one card a swipe, with the
 * platform's own momentum); a slide sinks to 0.98 under the finger; the dots follow the finger
 * (the long pill grows as the slide arrives). It moves on by itself every BANNER_AUTO_MS, waits
 * while touched, in the background and for 10 s after a swipe; with Reduce Motion it never moves
 * by itself.
 */

/** The next slide's edge that shows at the right (it says "swipe"). */
export const HERO_PEEK = 28;
/** Space between two slides. */
export const HERO_GAP = 10;
/** The page gutter. */
const SIDE = 16;
/** A slide's height on a 390 pt phone (scaled with the card). */
export const BASE_H = 180;
/** After a manual swipe the row waits this long before moving on (Ruling 433). */
const MANUAL_HOLD_MS = 10_000;
/** Dot sizes: the long pill and a plain dot. */
const DOT = 6;
const DOT_ON = 20;

/** The card's width for a content width: the page less the gutters and the peek. */
export const heroSlideWidth = (content: number): number =>
  Math.round(Math.min(content, 600) - SIDE - HERO_PEEK - HERO_GAP);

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

/** Mix `c` towards `to` by `a` (0..1), as #RRGGBB. */
function mix(c: string, to: string, a: number): string {
  const n = (x: string, i: number) => parseInt(x.slice(1 + 2 * i, 3 + 2 * i), 16);
  const ch = (i: number) =>
    Math.round(n(c, i) * (1 - a) + n(to, i) * a)
      .toString(16)
      .padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

/**
 * A slide's ground, from its brand (owner 11-12-2026: "use the brand, not a pastel list"): the
 * brand colour taken deep towards ink, so white words read on it (AA), and a lighter tone of it for
 * the soft glow. A banner without a brand kit takes GroNext's own deep navy.
 */
export function slideTone(b: Pick<HomeBanner, 'kit' | 'brand'>): { deep: string; glow: string } {
  const k = (b.kit ? kitByKey(b.kit) : null) ?? (b.brand ? brandKit(b.brand.toLowerCase()) : null);
  const base = k?.color ?? homeHero.ground;
  return { deep: mix(base, homeHero.ink, 0.72), glow: mix(base, homeHero.ink, 0.35) };
}

/**
 * An offer amount leads its slide when the headline has one ("₹5,000 off ..."): the figure big,
 * the rest of the words under it. Null: no amount, the headline as it is.
 */
export function amountLead(headline: string): { amount: string; rest: string } | null {
  const m = /^(.*?)((?:up to\s+)?₹\s?[\d,]+(?:\s+(?:off|cashback))?)(.*)$/i.exec(headline);
  if (!m) return null;
  const rest = `${m[1]!.replace(/[:\s]+$/, '')} ${m[3]!.replace(/^[:\s]+/, '')}`.trim();
  return { amount: m[2]!.trim(), rest };
}

/** The slide's look, by what it carries: the brand's picture, a product cut-out, or neither. */
export type SlideLook = 'picture' | 'cutout' | 'plain';
export const slideLook = (b: HomeBanner): SlideLook =>
  b.art && !b.art.hasText ? 'picture' : b.products?.length ? 'cutout' : 'plain';

/**
 * One slide, hook-free. Home hero, second pass (owner 11-12-2026: the first "looked AI made"): a
 * brand creative, not a template. The brand's own picture (or the product cut-out) is the hero,
 * large and running off the card's right edge, on a deep tone of the brand's colour; its logo
 * small at the top left; a short headline (two lines at most, semibold), one detail line and a
 * small "See offer" link. The whole card is the button. An amount in the headline leads instead.
 */
export function HeroSlide({
  b,
  index,
  count,
  width,
  onOpen,
}: {
  b: HomeBanner;
  index: number;
  count: number;
  width: number;
  onOpen: (b: HomeBanner) => void;
}) {
  const k = Math.min(1.25, width / (390 - SIDE - HERO_PEEK - HERO_GAP));
  const h = Math.round(BASE_H * k);
  const tone = slideTone(b);
  const look = slideLook(b);
  const lead = amountLead(b.headline);
  const product = b.products?.[0];
  const photo = look === 'plain' ? (b.photo?.id ?? null) : null;
  const slug = b.kit ?? b.brand?.toLowerCase() ?? null;
  const logo = slug !== null && hasLogoFile(slug);
  // the picture takes the right 72% (its focus lands about two thirds across) and fades into
  // the tone under the words
  const picW = Math.round(width * 0.72);
  const id = `${b.id}-${index}`;
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="link"
      accessibilityLabel={`${b.brand ? `${b.brand}. ` : ''}${b.headline}.${b.sub ? ` ${b.sub}.` : ''}${
        count > 1 ? ` Slide ${index + 1} of ${count}.` : ''
      }`}
      onPress={() => onOpen(b)}
      style={[sl.card, { width, height: h, backgroundColor: tone.deep }]}
    >
      {look === 'picture' && b.art && (
        <View style={[sl.pic, { width: picW }]} pointerEvents="none">
          <FocalArt img={b.art} aspect={picW / h} style={StyleSheet.absoluteFill} />
          <Svg width={picW} height={h} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={`sc${id}`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={tone.deep} stopOpacity="1" />
                <Stop offset="0.32" stopColor={tone.deep} stopOpacity="0.9" />
                <Stop offset="0.75" stopColor={tone.deep} stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Rect width={picW} height={h} fill={`url(#sc${id})`} />
          </Svg>
        </View>
      )}
      {look !== 'picture' && (
        <Svg width={width} height={h} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <RadialGradient
              id={`gl${id}`}
              cx={width * 0.78}
              cy={h * 0.55}
              rx={width * 0.42}
              ry={h * 0.8}
              gradientUnits="userSpaceOnUse"
            >
              <Stop offset="0" stopColor={tone.glow} stopOpacity="0.9" />
              <Stop offset="1" stopColor={tone.glow} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width={width} height={h} fill={`url(#gl${id})`} />
        </Svg>
      )}
      {look === 'cutout' && product && (
        // the cut-out large, standing off the card's right and bottom edges
        <View
          style={{ position: 'absolute', right: -h * 0.12, bottom: -h * 0.14 }}
          pointerEvents="none"
        >
          <HeroArtImage p={product} w={Math.round(h * 1.1)} h={Math.round(h * 1.1)} />
        </View>
      )}
      {photo !== null && (
        <View style={[sl.plainPic, { width: h * 0.95, height: h * 0.95 }]} pointerEvents="none">
          <Photo id={photo} size="full" style={sl.plainPhoto} />
        </View>
      )}
      <View style={[sl.words, { width: width * 0.58 }]}>
        {logo && slug !== null ? (
          <View style={sl.logoChip}>
            <BrandLogo slug={slug} box={{ w: 52, h: 14 }} />
          </View>
        ) : b.brand ? (
          <Text style={sl.brandName} numberOfLines={1}>
            {b.brand.toUpperCase()}
          </Text>
        ) : null}
        <View style={sl.copy}>
          {lead ? (
            <>
              <Text style={sl.amount} numberOfLines={1} adjustsFontSizeToFit>
                {lead.amount}
              </Text>
              {lead.rest !== '' && (
                <Text style={sl.rest} numberOfLines={2}>
                  {lead.rest}
                </Text>
              )}
            </>
          ) : (
            <Text style={sl.head} numberOfLines={2}>
              {b.headline}
            </Text>
          )}
          {b.sub !== null && (
            <Text style={sl.sub} numberOfLines={1}>
              {b.sub}
            </Text>
          )}
        </View>
        <Text style={sl.link} importantForAccessibility="no">
          {b.cta ?? 'See offer'} ›
        </Text>
      </View>
    </PressScale>
  );
}

/** The pager, hook-free: each dot grows to the long pill as its slide arrives under `x`. */
export function HeroDots({ count, step, x }: { count: number; step: number; x: Animated.Value }) {
  if (count < 2) return null;
  return (
    <View style={sl.dots} accessible={false} importantForAccessibility="no-hide-descendants">
      {Array.from({ length: count }, (_, i) => {
        const range = [(i - 1) * step, i * step, (i + 1) * step];
        return (
          <Animated.View
            key={i}
            style={[
              sl.dot,
              {
                width: x.interpolate({
                  inputRange: range,
                  outputRange: [DOT, DOT_ON, DOT],
                  extrapolate: 'clamp',
                }),
                backgroundColor: x.interpolate({
                  inputRange: range,
                  outputRange: [homeHero.dotOff, homeHero.dotOn, homeHero.dotOff],
                  extrapolate: 'clamp',
                }),
              },
            ]}
          />
        );
      })}
    </View>
  );
}

/** The hero row with its motion. */
export function HeroSlides({
  banners,
  content,
  onOpen,
  onShown,
}: {
  banners: readonly HomeBanner[];
  /** The content width (useContentWidth). */
  content: number;
  onOpen: (b: HomeBanner) => void;
  onShown?: (b: HomeBanner) => void;
}) {
  const width = heroSlideWidth(content);
  const step = width + HERO_GAP;
  const n = banners.length;
  const reduced = useReducedMotion();
  const ref = useRef<{ scrollTo: (o: { x: number; animated: boolean }) => void } | null>(null);
  const x = useRef(new Animated.Value(0)).current;
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [away, setAway] = useState(AppState.currentState !== 'active');
  const [holdUntil, setHoldUntil] = useState(0);

  // one handler for the row's life (a new one each render made the web row jump back)
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: false }),
    [x],
  );
  // the open slide follows the row (the web has no momentum-end event)
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const id = x.addListener(({ value }) => {
      const i = Math.max(0, Math.min(n - 1, Math.round(value / stepRef.current)));
      setIndex((was) => (was === i ? was : i));
    });
    return () => x.removeListener(id);
  }, [x, n]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setAway(st !== 'active'));
    return () => sub.remove();
  }, []);

  const shownId = banners[Math.min(index, n - 1)]?.id;
  useEffect(() => {
    const b = banners.find((y) => y.id === shownId);
    if (b) onShown?.(b);
  }, [shownId]);

  useEffect(() => {
    if (reduced || held || away || n < 2) return;
    const id = setTimeout(
      () => {
        const next = (index + 1) % n;
        ref.current?.scrollTo({ x: next * step, animated: true });
        setIndex(next);
      },
      Math.max(BANNER_AUTO_MS, holdUntil - Date.now()),
    );
    return () => clearTimeout(id);
  }, [index, reduced, held, away, n, step, holdUntil]);

  if (n === 0) return null;
  return (
    <View accessibilityLabel="Offers">
      <Animated.ScrollView
        ref={ref as never}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={step}
        snapToAlignment="start"
        disableIntervalMomentum
        contentContainerStyle={sl.row}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollBeginDrag={() => {
          setHeld(true);
          setHoldUntil(Date.now() + MANUAL_HOLD_MS);
        }}
        onScrollEndDrag={() => setHeld(false)}
      >
        {banners.map((b, i) => (
          <HeroSlide key={b.id} b={b} index={i} count={n} width={width} onOpen={onOpen} />
        ))}
      </Animated.ScrollView>
      <HeroDots count={n} step={step} x={x} />
    </View>
  );
}

const sl = StyleSheet.create({
  row: { paddingLeft: SIDE, paddingRight: SIDE + HERO_PEEK, gap: HERO_GAP, paddingVertical: 4 },
  card: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  pic: { position: 'absolute', right: 0, top: 0, bottom: 0 },
  plainPic: {
    position: 'absolute',
    right: -12,
    bottom: -18,
    borderRadius: 16,
    overflow: 'hidden',
  },
  plainPhoto: { width: '100%', height: '100%', aspectRatio: undefined, borderRadius: 0 },
  words: {
    flex: 1,
    paddingLeft: 18,
    paddingTop: 16,
    paddingBottom: 14,
    justifyContent: 'space-between',
  },
  logoChip: {
    alignSelf: 'flex-start',
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 6,
    justifyContent: 'center',
    backgroundColor: homeHero.logoPlate,
  },
  brandName: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 1.2,
    color: homeHero.onDeepSoft,
  },
  copy: { gap: 4 },
  head: {
    fontFamily: fontFamily.semibold,
    fontSize: 20,
    lineHeight: 25,
    letterSpacing: -0.2,
    color: homeHero.onDeep,
  },
  amount: {
    fontFamily: fontFamily.bold,
    fontSize: 30,
    lineHeight: 34,
    letterSpacing: -0.6,
    color: homeHero.onDeep,
    fontVariant: ['tabular-nums'],
  },
  rest: {
    fontFamily: fontFamily.medium,
    fontSize: 15,
    lineHeight: 20,
    color: homeHero.onDeep,
  },
  sub: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: homeHero.onDeepSoft },
  link: {
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 18,
    color: homeHero.link,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    height: 22,
  },
  dot: { height: DOT, borderRadius: DOT / 2 },
});
