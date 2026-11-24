import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  LOGO_FACTS,
  NO_PRICE_ROLE,
  SHOWCASE_FEATURED_PHONE,
  bannerTitleSize,
  blockColors,
  brandCountLineShort,
  brandKit,
  kitByKey,
  artImage,
  storeStage,
  welcomeTitle,
  type ArtImage,
  type BrandKit,
  type BrandStore,
  type FeaturedCard,
  type ShowcaseSection,
  type ShowcaseSlide,
} from '@mygronext/shared';
import { QuickAdd } from '../ordering/ui';
import { fontFamily, stage, t } from '../theme';
import { FocalArt, LogoMark, logoSource } from './BrandLogo';
import { CardPrice, Photo, priceView } from './ui';

/**
 * Ruling 423 on the phone: the brand store's "Welcome to HP" header (the official logo and the
 * brand's colour shape), the hero slides of the brand's own art ("See products"), the colour
 * banners ("Laptops" on the brand's blue, a black "Shop now"), the sub-brand strips (HP Victus)
 * and the featured products under each. Brand colour lives only inside these; the page stays
 * #EAEDED and the buttons Amazon yellow. Pictures are served by the API behind login, so they
 * carry the bearer (PhotoAuth). Everything here but the carousel's timer is hook-free.
 */

const INK = '#0F1111';
const GREY = '#565959';

/** The store's kit: the showcase's, else the brand's own (an older API sends none). */
export function storeKit(d: Pick<BrandStore, 'brand' | 'showcase'>): BrandKit | null {
  return (d.showcase.kit === null ? null : kitByKey(d.showcase.kit)) ?? brandKit(d.brand.slug);
}

// ---------------------------------------------------------------------------------------------
// The "Welcome to HP" header
// ---------------------------------------------------------------------------------------------

/** Ruling 429: the header's stage is 160 high on a phone. */
export const HEADER_H = 160;

/** Today's local date, for the header's picture of the day. */
const today = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Ruling 423: the store's header, as Amazon's "Welcome to HP": the official logo (GroNext's
 * override first), the big title and the real count line. Ruling 429 (Showroom Phase 3): on a
 * 160 high stage: the brand's own key visual (never one its slides show) under the dark scrim,
 * or a lit stage (#0B0F14 and one glow in the brand's colour); the logo on a white chip. A brand
 * without a logo file keeps its wordmark tile (`mark`) on the chip.
 */
export function WelcomeHeader({
  d,
  kit,
  mayPrice,
  mark,
  width = 390,
}: {
  d: BrandStore;
  kit: BrandKit;
  mayPrice: boolean;
  mark: ReactNode;
  width?: number;
}) {
  const own = logoSource(kit.key);
  const facts = LOGO_FACTS[kit.key];
  const uri = d.showcase.logo ?? own;
  const aspect =
    d.showcase.logo !== null ? (facts?.aspect ?? kit.logo ?? 2) : (facts?.aspect ?? kit.logo);
  const shown = d.showcase.slides.flatMap((x) => (x.image ? [x.image.wide, x.image.narrow] : []));
  const stg = storeStage(kit.key, shown, today());
  const h = HEADER_H;
  return (
    <View style={[s.welcome, { backgroundColor: stg.base }]}>
      {stg.art !== null ? (
        <>
          <FocalArt
            img={{ ...artImage(stg.art), alt: '' }}
            aspect={width / h}
            style={StyleSheet.absoluteFill}
          />
          <Svg width={width} height={h} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="bsw-scrim" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={stg.base} stopOpacity="0.92" />
                <Stop offset="0.5" stopColor={stg.base} stopOpacity="0.72" />
                <Stop offset="0.85" stopColor={stg.base} stopOpacity="0" />
              </LinearGradient>
            </Defs>
            {/* a light picture's bright side stays calm under the words (Fable's review) */}
            <Rect width={width} height={h} fill={stg.base} opacity={0.35} />
            <Rect width={width} height={h} fill="url(#bsw-scrim)" />
          </Svg>
        </>
      ) : (
        <Svg width={width} height={h} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient
              id="bsw-glow"
              cx={width * 0.8}
              cy={h * 0.55}
              r={Math.min(width, h) * 0.9}
              gradientUnits="userSpaceOnUse"
            >
              <Stop offset="0" stopColor={stg.glow} stopOpacity={stg.glowAlpha} />
              <Stop offset="1" stopColor={stg.glow} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width={width} height={h} fill="url(#bsw-glow)" />
        </Svg>
      )}
      <View style={s.logoBox}>
        {uri !== null && aspect !== null ? (
          <LogoMark
            uri={uri}
            aspect={aspect}
            weight={kit.weight}
            box={{ w: 84, h: 28 }}
            name={kit.name}
            fill={0.8}
          />
        ) : (
          mark
        )}
      </View>
      <View style={s.welcomeText}>
        <Text style={s.welcomeTitle} accessibilityRole="header" numberOfLines={2}>
          {welcomeTitle(kit.name)}
        </Text>
        <Text style={s.count} numberOfLines={1}>
          {brandCountLineShort(d)}
        </Text>
        {!mayPrice && <Text style={s.note}>{NO_PRICE_ROLE}</Text>}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Gradients and the designed banner (no art: real product photos on the brand's colours)
// ---------------------------------------------------------------------------------------------

function Wash({
  id,
  from,
  to,
  vertical,
}: {
  id: string;
  from: string;
  to: string;
  vertical?: boolean;
}) {
  return (
    <Svg
      style={StyleSheet.absoluteFill}
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2={vertical ? '0' : '1'} y2="1">
          <Stop offset="0" stopColor={from} />
          <Stop offset="1" stopColor={to} />
        </LinearGradient>
      </Defs>
      <Rect width="100" height="100" fill={`url(#${id})`} />
    </Svg>
  );
}

/** A dark fade at the bottom, so white words read on a photo. */
function Scrim({ id }: { id: string }) {
  return (
    <Svg
      style={StyleSheet.absoluteFill}
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.35" stopColor="#000000" stopOpacity="0" />
          <Stop offset="1" stopColor="#000000" stopOpacity="0.68" />
        </LinearGradient>
      </Defs>
      <Rect width="100" height="100" fill={`url(#${id})`} />
    </Svg>
  );
}

/** Up to 3 real product photos on white squares. */
function Plates({ photos }: { photos: readonly { id: string }[] }) {
  return (
    <View style={s.plates}>
      {photos.slice(0, 3).map((p, i) => (
        <View key={p.id} style={[s.plate, i === 0 && s.plateBig]}>
          <Photo id={p.id} style={s.platePhoto} />
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// The hero slides
// ---------------------------------------------------------------------------------------------

/** "See products": the standard yellow pill (review P0 point 31). */
function SeeProducts({ side }: { side: 'left' | 'right' }) {
  return (
    <View style={[s.pill, side === 'right' ? s.pillRight : s.pillLeft]}>
      <Text style={s.pillText}>See products</Text>
    </View>
  );
}

/** One slide as drawn: the brand's art (its own words left alone) or the designed banner. */
export function SlideFace({
  slide,
  kit,
  width,
  onOpen,
}: {
  slide: ShowcaseSlide;
  kit: BrandKit | null;
  width: number;
  onOpen: (x: ShowcaseSlide) => void;
}) {
  const img: ArtImage | null = slide.image;
  const words = img === null || !img.hasText;
  // the pill sits away from the art's own words
  const side = img?.hasText && img.textSide === 'left' ? 'right' : 'left';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${slide.headline}. See products`}
      onPress={() => onOpen(slide)}
      style={[s.slide, { width }]}
    >
      {img !== null ? (
        <FocalArt img={img} aspect={16 / 9} style={s.fill} />
      ) : (
        <>
          <Wash
            id={`sw-${slide.id}`}
            from={kit?.color ?? '#232F3E'}
            to={kit?.accent ?? '#37475A'}
          />
          <Plates photos={slide.photos} />
        </>
      )}
      {img !== null && words && <Scrim id={`ss-${slide.id}`} />}
      {words && (
        <View style={[s.slideWords, img === null && s.slideWordsMade]}>
          <Text style={s.slideHead} numberOfLines={2}>
            {slide.headline}
          </Text>
          {slide.sub !== null && (
            <Text style={s.slideSub} numberOfLines={2}>
              {slide.sub}
            </Text>
          )}
        </View>
      )}
      <SeeProducts side={side} />
    </Pressable>
  );
}

/** The slides as drawn, hook-free: a pager of faces and the dots under it. */
export function HeroCarouselView({
  slides,
  kit,
  width,
  index,
  onOpen,
  onIndex,
  onHold,
  scrollRef,
}: {
  slides: readonly ShowcaseSlide[];
  kit: BrandKit | null;
  width: number;
  index: number;
  onOpen: (x: ShowcaseSlide) => void;
  onIndex: (i: number) => void;
  onHold?: () => void;
  scrollRef?: RefObject<ScrollViewInstance | null>;
}) {
  if (slides.length === 0) return null;
  return (
    <View style={s.hero} accessibilityLabel="Featured">
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={onHold}
        onMomentumScrollEnd={(e) =>
          onIndex(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)))
        }
      >
        {slides.map((x) => (
          <SlideFace key={x.id} slide={x} kit={kit} width={width} onOpen={onOpen} />
        ))}
      </ScrollView>
      {slides.length > 1 && (
        <View
          style={s.dots}
          accessibilityRole="adjustable"
          accessibilityLabel={`Slide ${index + 1} of ${slides.length}`}
        >
          {slides.map((x, i) => (
            <View key={x.id} style={[s.dot, i === index && s.dotOn]} />
          ))}
        </View>
      )}
    </View>
  );
}

/** How long a slide stays before the next (no autoplay with Reduce Motion, or once touched). */
export const SLIDE_MS = 6000;

/** The hero slides: swipe, tap to open; they turn every 6 s until touched. */
export function HeroCarousel({
  slides,
  kit,
  onOpen,
}: {
  slides: readonly ShowcaseSlide[];
  kit: BrandKit | null;
  onOpen: (x: ShowcaseSlide) => void;
}) {
  const width = useWindowDimensions().width;
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [reduce, setReduce] = useState(true);
  const ref = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((r) => {
        if (live) setReduce(r);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (held || reduce || slides.length < 2) return;
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length;
      ref.current?.scrollTo({ x: next * width, animated: true });
      setIndex(next);
    }, SLIDE_MS);
    return () => clearTimeout(timer);
  }, [index, held, reduce, slides.length, width]);
  return (
    <HeroCarouselView
      slides={slides}
      kit={kit}
      width={width}
      index={Math.min(index, slides.length - 1)}
      onOpen={onOpen}
      onIndex={setIndex}
      onHold={() => setHeld(true)}
      scrollRef={ref}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// The colour banners, the line strips and their featured products
// ---------------------------------------------------------------------------------------------

/** The banner's picture: the brand's art, or the designed one from real product photos. */
function BannerArt({ x, tall }: { x: ShowcaseSection; tall?: boolean }) {
  return (
    <View style={[s.bannerArt, tall && s.bannerArtTall]}>
      {x.image !== null ? (
        <FocalArt img={x.image} aspect={tall ? 4 / 3 : 16 / 10} style={s.fill} />
      ) : x.kind !== 'line' && x.photos.length > 0 ? (
        // no art: one big real product photo on the brand's tint (no small tiles)
        <View style={[s.fill, s.single, { backgroundColor: blockColors(x.color).band }]}>
          <View style={s.singlePlate}>
            <Photo id={x.photos[0]!.id} style={s.platePhoto} />
          </View>
        </View>
      ) : (
        <>
          <Wash id={`bw-${x.key}`} from={x.color} to={blockColors(x.color).band} />
          <Plates photos={x.photos} />
        </>
      )}
    </View>
  );
}

/** Amazon's "Laptops" on blue: the picture, the huge name, the tagline and a black Shop now. */
function CategoryBanner({ x, onShop }: { x: ShowcaseSection; onShop: () => void }) {
  const c = blockColors(x.color);
  const size = bannerTitleSize(x.title, 'phone');
  return (
    <View style={s.banner}>
      <BannerArt x={x} />
      <View style={[s.block, { backgroundColor: c.block }]}>
        <Text
          style={[s.huge, { fontSize: size, lineHeight: Math.round(size * 1.08) }]}
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {x.title}
        </Text>
      </View>
      <View style={[s.band, { backgroundColor: c.band }]}>
        <Text style={s.tagline} numberOfLines={2}>
          {x.tagline ?? ''}
        </Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Shop now: ${x.title}`}
          onPress={onShop}
          style={s.shopNow}
        >
          <Text style={s.shopNowText}>Shop now</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A sub-brand strip (HP Victus): its picture, then its white logo on the line's dark colour. */
function LineStrip({ x, onShop }: { x: ShowcaseSection; onShop: () => void }) {
  const key = x.line;
  const src = key === null ? null : logoSource(key);
  const facts = key === null ? undefined : LOGO_FACTS[key];
  return (
    <View style={s.banner}>
      <BannerArt x={x} tall />
      <View style={[s.strip, { backgroundColor: x.color }]}>
        {src !== null && facts !== undefined ? (
          <LogoMark
            uri={src}
            aspect={facts.aspect}
            box={{ w: 140, h: 28 }}
            name={x.title}
            fill={0.9}
          />
        ) : (
          <Text style={s.lineName}>
            {(x.title.split(' ').slice(1).join(' ') || x.title).toUpperCase()}
          </Text>
        )}
        <Text style={s.lineTitle} accessibilityRole="header">
          {x.title}
        </Text>
        {x.tagline !== null && <Text style={s.lineTag}>{x.tagline}</Text>}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Shop now: ${x.title}`}
          onPress={onShop}
          style={s.shopNowLight}
        >
          <Text style={s.shopNowLightText}>Shop now</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A featured product, Amazon's: big name, the spec line, the price, Add to cart; photo right. */
export function FeaturedRow({
  p,
  onOpen,
  addable,
}: {
  p: FeaturedCard;
  onOpen: (id: string) => void;
  addable: boolean;
}) {
  const name = p.title ?? p.name;
  return (
    <View style={s.feat}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={p.name}
        onPress={() => onOpen(p.id)}
        style={s.featLink}
      >
        <View style={s.featText}>
          <Text style={s.featName} numberOfLines={2}>
            {name}
          </Text>
          {p.specLine !== null && (
            <Text style={s.featSpec} numberOfLines={3}>
              {p.specLine}
            </Text>
          )}
          <CardPrice p={p} />
        </View>
        <View style={s.featPhotoBox}>
          <Photo id={p.photo?.id} style={s.featPhoto} />
        </View>
      </Pressable>
      {addable && priceView(p)?.kind === 'price' && (
        <View style={s.featAdd}>
          <QuickAdd productId={p.id} name={p.name} />
        </View>
      )}
    </View>
  );
}

/** One banner (or strip) and its featured products, with "See all" when there are more. */
export function ShowcaseBlock({
  x,
  onShop,
  onProduct,
  addable,
}: {
  x: ShowcaseSection;
  onShop: () => void;
  onProduct: (id: string) => void;
  addable: boolean;
}) {
  const cards = x.products.slice(0, SHOWCASE_FEATURED_PHONE);
  return (
    <View style={s.section}>
      {x.kind === 'line' ? (
        <LineStrip x={x} onShop={onShop} />
      ) : (
        <CategoryBanner x={x} onShop={onShop} />
      )}
      {cards.map((p) => (
        <FeaturedRow key={p.id} p={p} onOpen={onProduct} addable={addable} />
      ))}
      {x.total > cards.length && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`See all ${x.total}: ${x.title}`}
          onPress={onShop}
          style={s.seeAll}
        >
          <Text style={s.seeAllText}>See all {x.total}</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  // header
  welcome: {
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 10,
    height: HEADER_H,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  logoBox: {
    height: 40,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: stage.chip,
  },
  welcomeText: { gap: 2, maxWidth: '78%' },
  welcomeTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.5,
    color: stage.ink,
  },
  count: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18, color: stage.ink },
  note: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: stage.ink },
  // hero
  hero: { backgroundColor: '#FFFFFF', paddingBottom: 10 },
  slide: { aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: '#232F3E' },
  slideWords: { position: 'absolute', left: 16, right: 16, bottom: 68, gap: 4 },
  slideWordsMade: { right: '46%', top: 18, bottom: undefined },
  slideHead: {
    fontFamily: fontFamily.bold,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: -0.5,
    color: '#FFFFFF',
  },
  slideSub: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 19, color: '#FFFFFF' },
  pill: {
    position: 'absolute',
    bottom: 14,
    height: 44,
    paddingHorizontal: 20,
    borderRadius: 22,
    // review P0 point 31: the standard yellow pill (was a dark pill with a white edge)
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillLeft: { left: 16 },
  pillRight: { right: 16 },
  pillText: { fontFamily: fontFamily.medium, fontSize: 16, color: t.btnText },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingTop: 10,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#BBBFBF' },
  dotOn: { width: 20, backgroundColor: INK },
  plates: {
    position: 'absolute',
    right: 14,
    top: 14,
    bottom: 14,
    width: '44%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  plate: {
    width: '46%',
    aspectRatio: 1,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    padding: 6,
    overflow: 'hidden',
  },
  plateBig: { width: '64%' },
  single: { alignItems: 'center', justifyContent: 'center' },
  singlePlate: {
    height: '84%',
    aspectRatio: 1,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    padding: 8,
    overflow: 'hidden',
  },
  platePhoto: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  // banners
  section: { marginHorizontal: 12, marginTop: 12, gap: 8 },
  banner: { borderRadius: 8, overflow: 'hidden', backgroundColor: '#FFFFFF' },
  bannerArt: { width: '100%', aspectRatio: 16 / 10, backgroundColor: '#E3E6E6' },
  bannerArtTall: { aspectRatio: 4 / 3 },
  block: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  huge: { fontFamily: fontFamily.medium, letterSpacing: -1, color: INK },
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  tagline: { flex: 1, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, color: INK },
  // review P0 point 31: "Shop now" is the standard yellow pill (was a black square button)
  shopNow: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopNowText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  strip: { paddingHorizontal: 16, paddingVertical: 16, gap: 6, alignItems: 'flex-start' },
  lineName: {
    fontFamily: fontFamily.bold,
    fontSize: 18,
    letterSpacing: 3,
    color: '#FFFFFF',
  },
  lineTitle: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 28, color: '#FFFFFF' },
  lineTag: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: '#D5D9D9' },
  shopNowLight: {
    marginTop: 6,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.btnPrimaryPressed,
    backgroundColor: t.btnPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopNowLightText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.btnText },
  // featured
  feat: { borderRadius: 8, backgroundColor: '#FFFFFF', padding: 16, gap: 10 },
  featLink: { flexDirection: 'row', gap: 12, minHeight: 44 },
  featText: { width: '58%', gap: 6 },
  featName: { fontFamily: fontFamily.bold, fontSize: 17, lineHeight: 22, color: INK },
  featSpec: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20, color: GREY },
  featPhotoBox: {
    flex: 1,
    aspectRatio: 1,
    alignSelf: 'center',
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    padding: 4,
    overflow: 'hidden',
  },
  featPhoto: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  featAdd: { width: '58%' },
  seeAll: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  seeAllText: { fontFamily: fontFamily.semibold, fontSize: 15, color: t.amber800 },
});
