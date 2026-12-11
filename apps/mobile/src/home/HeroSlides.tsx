import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { BANNER_AUTO_MS, type HomeBanner } from '@mygronext/shared';
import { Icon } from '../account/icons';
import { Photo } from '../shop/ui';
import { HeroArtImage } from './Hero';
import { PressScale } from '../ui/PressScale';
import { MOTION } from '../ui/motion';
import { fontFamily, homeHero, t } from '../theme';

/*
 * Home hero redesign (owner 11-12-2026, preview): the banners as big rounded cards in a row, the
 * next one peeking at the right edge, a pager under them (the open slide's dot a longer pill).
 * Each slide takes the next fill from `homeHero.slides`, so Home is never one colour. The words
 * on the left (headline up to three lines, one fact line, an amber "See the offer" pill), the
 * banner's product on the right. Never a price on a banner (Ruling 347).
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
const BASE_H = 196;
/** After a manual swipe the row waits this long before moving on (Ruling 433). */
const MANUAL_HOLD_MS = 10_000;
/** Dot sizes: the long pill and a plain dot. */
const DOT = 6;
const DOT_ON = 20;

/** The card's width for a content width: the page less the gutters and the peek. */
export const heroSlideWidth = (content: number): number =>
  Math.round(Math.min(content, 600) - SIDE - HERO_PEEK - HERO_GAP);

/** A slide's fill, in turn. */
export const slideFill = (i: number) => homeHero.slides[i % homeHero.slides.length]!;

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

/** One slide, hook-free. */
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
  const f = slideFill(index);
  const k = Math.min(1.25, width / (390 - SIDE - HERO_PEEK - HERO_GAP));
  const h = Math.round(BASE_H * k);
  const art = Math.round(124 * k);
  // the banner's own product cut-out (the hero art), else its photo
  const product = b.products?.[0];
  const photo = product ? null : (b.photo?.id ?? null);
  return (
    <PressScale
      scale={MOTION.cardScale}
      accessibilityRole="link"
      accessibilityLabel={`${b.headline}.${b.sub ? ` ${b.sub}.` : ''}${
        count > 1 ? ` Slide ${index + 1} of ${count}.` : ''
      }`}
      onPress={() => onOpen(b)}
      style={[sl.card, { width, height: h, backgroundColor: f.fill }]}
    >
      <View style={sl.words}>
        <Text style={[sl.head, { color: f.ink }]} numberOfLines={3}>
          {b.headline}
        </Text>
        {b.sub !== null && (
          <Text style={[sl.sub, { color: f.sub }]} numberOfLines={1}>
            {b.sub}
          </Text>
        )}
        <View style={sl.cta} importantForAccessibility="no-hide-descendants">
          <Text style={sl.ctaText} numberOfLines={1}>
            {b.cta ?? 'See the offer'}
          </Text>
          <Icon name="chevron" size={16} color={t.btnText} />
        </View>
      </View>
      <View
        style={[
          sl.art,
          { width: art, height: art, backgroundColor: product ? 'transparent' : f.art },
        ]}
      >
        {product && <HeroArtImage p={product} w={art} h={art} />}
        {photo !== null && (
          <Photo
            id={photo}
            size="full"
            style={[sl.artPhoto, { width: art - 8, height: art - 8 }]}
          />
        )}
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
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.max(0, Math.min(n - 1, Math.round(e.nativeEvent.contentOffset.x / step)));
    setIndex(i);
  };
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
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
          useNativeDriver: false,
        })}
        onScrollBeginDrag={() => {
          setHeld(true);
          setHoldUntil(Date.now() + MANUAL_HOLD_MS);
        }}
        onScrollEndDrag={() => setHeld(false)}
        onMomentumScrollEnd={settle}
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
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    paddingLeft: 20,
    paddingRight: 14,
    overflow: 'hidden',
  },
  words: { flex: 1, paddingRight: 10, gap: 6 },
  head: {
    fontFamily: fontFamily.bold,
    fontSize: 21,
    lineHeight: 26,
    letterSpacing: -0.3,
  },
  sub: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 2,
    marginTop: 8,
    minHeight: 40,
    paddingLeft: 16,
    paddingRight: 10,
    borderRadius: 999,
    backgroundColor: t.btnPrimary,
  },
  ctaText: { fontFamily: fontFamily.semibold, fontSize: 14, color: t.btnText },
  art: {
    borderRadius: 18,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artPhoto: { aspectRatio: undefined, backgroundColor: 'transparent' },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    height: 22,
  },
  dot: { height: DOT, borderRadius: DOT / 2 },
});
