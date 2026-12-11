import { useRef, useState } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Product } from '@mygronext/shared';
import { Pressable } from '../ui/Press';
import { Icon } from '../account/icons';
import { fontFamily, t } from '../theme';
import { BrandLogo, hasLogo } from './BrandLogo';
import { Photo, PhotoOnWhite, productGlyph } from './ui';
import { pressedFx } from '../ui/ds';

/**
 * Product page redesign (owner 11-12-2026, "like Flipkart"): the photos on white across the
 * page, swiped one by one, a slim pager, "New" on the photo, and a tap opens the full-screen
 * viewer (pinch or double-tap to zoom). No grey box: a product without a photo shows its brand's
 * logo, or the brand's first letter.
 */

/** Our own photos first, then HP's extra pictures (their https link is the id and the source). */
export function galleryIds(p: Pick<Product, 'photos' | 'photo' | 'hp'>): string[] {
  const hp = (p.hp?.pictures ?? []).map((x) => x.url);
  const own = p.photos.length > 0 ? p.photos.map((x) => x.id) : p.photo ? [p.photo.id] : [];
  return [...own, ...hp];
}

const isHp = (p: Pick<Product, 'hp'>, id: string) =>
  (p.hp?.pictures ?? []).some((x) => x.url === id);

/** The picture area's height for a page `width` wide: nearly square, never taller than 400. */
export const galleryHeight = (width: number): number => Math.round(Math.min(width * 0.82, 400));

/** No photo at all: the brand's logo, else its first letter (never a grey placeholder box). */
export function NoPhoto({
  p,
  height,
}: {
  p: Pick<Product, 'brand' | 'brandSlug'>;
  height: number;
}) {
  return (
    <View style={[g.none, { height }]} accessibilityLabel={`${p.brand}, no photo yet`}>
      {p.brandSlug && hasLogo(p.brandSlug) ? (
        <BrandLogo slug={p.brandSlug} box={{ w: 140, h: 48 }} fill={0.9} />
      ) : (
        <Text style={g.initial}>{(p.brand || '?').charAt(0).toUpperCase()}</Text>
      )}
    </View>
  );
}

export function ProductGallery({
  p,
  width,
  onZoom,
}: {
  p: Product;
  /** The picture area's width (the page's, or the wide layout's left column). */
  width: number;
  onZoom: (at: number) => void;
}) {
  const ids = galleryIds(p);
  const [at, setAt] = useState(0);
  const height = galleryHeight(width);
  const glyph = productGlyph(p.name, p.category);
  const isNew = p.isNew;
  const page = (id: string, i: number) => (
    <Pressable
      key={id}
      accessibilityRole="imagebutton"
      accessibilityLabel={`Photo ${i + 1} of ${ids.length}, ${p.name}. Opens the photo full screen`}
      onPress={() => onZoom(i)}
      style={{ width, height, alignItems: 'center', justifyContent: 'center' }}
    >
      <Photo
        id={id}
        src={isHp(p, id) ? id : undefined}
        size="full"
        glyph={glyph}
        label={p.name}
        similar={p.photos.find((x) => x.id === id)?.similar}
        style={{ width: height, height, borderRadius: 0 }}
      />
    </Pressable>
  );
  const onEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setAt(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)));
  return (
    <PhotoOnWhite.Provider value>
      <View style={[g.wrap, { width }]}>
        {ids.length === 0 ? (
          <NoPhoto p={p} height={height} />
        ) : ids.length === 1 ? (
          page(ids[0] as string, 0)
        ) : (
          <ScrollView
            horizontal
            pagingEnabled
            decelerationRate="fast"
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={onEnd}
            // the web build has no momentum end: the last scroll settles the dot
            onScroll={onEnd}
            scrollEventThrottle={64}
            style={{ width }}
            accessibilityLabel="Photos"
          >
            {ids.map(page)}
          </ScrollView>
        )}
        {isNew && (
          <View style={g.newTag} pointerEvents="none">
            <Text style={g.newText}>New</Text>
          </View>
        )}
        {ids.length > 1 && <Pager count={ids.length} at={at} />}
      </View>
    </PhotoOnWhite.Provider>
  );
}

/** The slim pager: a short bar for the photo shown, dots for the rest. */
export function Pager({ count, at, dark = false }: { count: number; at: number; dark?: boolean }) {
  return (
    <View style={g.pager} accessibilityLabel={`Photo ${at + 1} of ${count}`}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={[g.dot, dark && g.dotDark, i === at && (dark ? g.dotOnDark : g.dotOn)]}
        />
      ))}
    </View>
  );
}

/** Two taps within this many ms on the same spot: a double tap. */
export const DOUBLE_TAP_MS = 280;
/** Zoom limits; a double tap zooms to DOUBLE_TAP_SCALE (or back to 1). */
export const ZOOM = { min: 1, max: 4, doubleTap: 2.5 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How far a picture `size` wide may move at `scale` before its edge shows. */
export const panLimit = (size: number, scale: number): number =>
  Math.max(0, ((scale - 1) * size) / 2);

/**
 * Where a double tap at `p` (from the picture's centre) leaves the picture: zoomed in so the tapped
 * point stays under the finger, or back to whole.
 */
export function doubleTapTarget(
  scale: number,
  p: { x: number; y: number },
  size: { w: number; h: number },
): { scale: number; x: number; y: number } {
  if (scale > 1.01) return { scale: 1, x: 0, y: 0 };
  const s = ZOOM.doubleTap;
  return {
    scale: s,
    x: clamp(p.x * (1 - s), -panLimit(size.w, s), panLimit(size.w, s)),
    y: clamp(p.y * (1 - s), -panLimit(size.h, s), panLimit(size.h, s)),
  };
}

const dist = (e: GestureResponderEvent) => {
  const [a, b] = e.nativeEvent.touches;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
};

/**
 * One zoomable picture of the viewer: pinch (two fingers) or double-tap to zoom, one finger to
 * move a zoomed picture. Plain React Native (PanResponder and Animated), so it runs on every
 * build; at scale 1 a sideways swipe is left to the pager around it.
 */
function ZoomPage({
  w,
  h,
  onZoomed,
  children,
}: {
  w: number;
  h: number;
  onZoomed: (zoomed: boolean) => void;
  children: React.ReactNode;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const now = useRef({ s: 1, x: 0, y: 0 });
  const start = useRef({ s: 1, x: 0, y: 0, d: 0 });
  const lastTap = useRef({ at: 0, x: 0, y: 0 });
  const set = (s: number, x: number, y: number, animate: boolean) => {
    now.current = { s, x, y };
    onZoomed(s > 1.01);
    if (animate) {
      Animated.parallel([
        Animated.timing(scale, { toValue: s, duration: 200, useNativeDriver: true }),
        Animated.timing(tx, { toValue: x, duration: 200, useNativeDriver: true }),
        Animated.timing(ty, { toValue: y, duration: 200, useNativeDriver: true }),
      ]).start();
    } else {
      scale.setValue(s);
      tx.setValue(x);
      ty.setValue(y);
    }
  };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (e) => e.nativeEvent.touches.length > 1 || now.current.s > 1.01,
      // at scale 1 the pager may take a sideways swipe
      onPanResponderTerminationRequest: () => now.current.s <= 1.01,
      onPanResponderGrant: (e) => {
        start.current = { ...now.current, d: dist(e) };
      },
      onPanResponderMove: (e, g2) => {
        const d = dist(e);
        if (d > 0) {
          if (start.current.d === 0) start.current = { ...now.current, d };
          const s = clamp((start.current.s * d) / start.current.d, ZOOM.min, ZOOM.max);
          set(
            s,
            clamp(now.current.x, -panLimit(w, s), panLimit(w, s)),
            clamp(now.current.y, -panLimit(h, s), panLimit(h, s)),
            false,
          );
        } else if (now.current.s > 1.01) {
          const s = now.current.s;
          set(
            s,
            clamp(start.current.x + g2.dx, -panLimit(w, s), panLimit(w, s)),
            clamp(start.current.y + g2.dy, -panLimit(h, s), panLimit(h, s)),
            false,
          );
        }
      },
      onPanResponderRelease: (e, g2) => {
        if (Math.abs(g2.dx) > 8 || Math.abs(g2.dy) > 8) return;
        const at = Date.now();
        const x = e.nativeEvent.locationX;
        const y = e.nativeEvent.locationY;
        const prev = lastTap.current;
        if (at - prev.at < DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) < 40) {
          lastTap.current = { at: 0, x: 0, y: 0 };
          const next = doubleTapTarget(now.current.s, { x: x - w / 2, y: y - h / 2 }, { w, h });
          set(next.scale, next.x, next.y, true);
        } else lastTap.current = { at, x, y };
      },
    }),
  ).current;
  return (
    <View style={{ width: w, height: h, overflow: 'hidden' }} {...responder.panHandlers}>
      <Animated.View
        style={{
          width: w,
          height: h,
          alignItems: 'center',
          justifyContent: 'center',
          transform: [{ translateX: tx }, { translateY: ty }, { scale }],
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}

/**
 * The full-screen viewer: white, the photo as large as it fits, swipe between photos (not while
 * zoomed), the pager and Close. Android Back closes it.
 */
export function PhotoViewer({
  p,
  at: first,
  width,
  height,
  onClose,
}: {
  p: Product;
  at: number;
  width: number;
  height: number;
  onClose: () => void;
}) {
  const ids = galleryIds(p);
  const insets = useSafeAreaInsets();
  const [at, setAt] = useState(first);
  const [zoomed, setZoomed] = useState(false);
  const h = Math.max(200, height - insets.top - insets.bottom - 120);
  const side = Math.min(width, h);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <PhotoOnWhite.Provider value>
        <View style={[g.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={g.viewerTop}>
            <Text style={g.viewerCount}>
              {at + 1} / {ids.length}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close photos"
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [g.close, pressed && pressedFx]}
            >
              <Icon name="close" size={24} color={t.ink900} />
            </Pressable>
          </View>
          <ScrollView
            horizontal
            pagingEnabled
            scrollEnabled={!zoomed}
            showsHorizontalScrollIndicator={false}
            contentOffset={{ x: first * width, y: 0 }}
            onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
            onScroll={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
            scrollEventThrottle={64}
            accessibilityLabel="Photos, full screen"
          >
            {ids.map((id) => (
              <ZoomPage key={id} w={width} h={h} onZoomed={setZoomed}>
                <Photo
                  id={id}
                  src={isHp(p, id) ? id : undefined}
                  size="full"
                  label={p.name}
                  glyph={productGlyph(p.name, p.category)}
                  style={{ width: side, height: side, borderRadius: 0 }}
                />
              </ZoomPage>
            ))}
          </ScrollView>
          <Text style={g.hint}>Pinch or double-tap to zoom</Text>
          {ids.length > 1 && <Pager count={ids.length} at={at} />}
        </View>
      </PhotoOnWhite.Provider>
    </Modal>
  );
}

const g = StyleSheet.create({
  wrap: { backgroundColor: '#FFFFFF', alignSelf: 'center' },
  none: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  initial: { fontFamily: fontFamily.bold, fontSize: 72, color: t.line300 },
  newTag: {
    position: 'absolute',
    top: 12,
    left: 16,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: t.green700,
  },
  newText: { fontFamily: fontFamily.semibold, fontSize: 12, color: '#FFFFFF' },
  pager: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 5,
    paddingTop: 8,
    paddingBottom: 4,
  },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: t.line300 },
  dotOn: { width: 16, backgroundColor: t.ink900 },
  dotDark: { backgroundColor: 'rgba(15,17,17,0.25)' },
  dotOnDark: { width: 16, backgroundColor: t.ink900 },
  viewer: { flex: 1, backgroundColor: '#FFFFFF' },
  viewerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    height: 52,
  },
  viewerCount: { fontFamily: fontFamily.medium, fontSize: 15, color: t.ink700 },
  close: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  hint: {
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: t.ink600,
    paddingTop: 8,
  },
});
