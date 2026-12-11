import { useContext, useMemo, useRef, useState, type Ref } from 'react';
import {
  Image,
  Modal,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Pressable } from '../ui/Press';
import {
  schemePhotoLabel,
  schemePhotoPath,
  schemePhotoRatio,
  type SchemePhoto,
} from '@mygronext/shared';
import { apiUrl } from '../api/client';
import { Icon } from '../account/icons';
import { PhotoAuth } from '../shop/ui';
import { fontFamily, t, TARGET } from '../theme';
import { pressedFx } from '../ui/ds';

/**
 * The photos staff attached to a scheme (feed change 14): the posters. The views below are pure
 * (headers and state come in as props) so a test can read their element trees; the wrappers add the
 * session's image headers (PhotoAuth) and the state. A scheme without a photo renders nothing at
 * all: no box, no gap.
 */

type Headers = Record<string, string> | null;

const source = (id: string, size: 'thumb' | 'full', headers: Headers) => ({
  uri: apiUrl(schemePhotoPath(id, size)),
  ...(headers ? { headers } : {}),
  // a photo's id changes when its picture does, so a saved copy is always right
  cache: 'force-cache' as const,
});

// ---------------------------------------------------------------- thumbnail

export function SchemeThumbView({
  photo,
  headers,
  size = 'thumb',
  style,
  fit = false,
  onError,
}: {
  photo: SchemePhoto | null | undefined;
  headers: Headers;
  size?: 'thumb' | 'full';
  style?: StyleProp<ViewStyle>;
  /** The box takes the picture's own shape (4:5 to 2:1), so a wide poster has no grey bars. */
  fit?: boolean;
  onError?: () => void;
}) {
  if (!photo || !headers) return null;
  return (
    <View style={[g.thumb, style, fit && { aspectRatio: schemePhotoRatio(photo) }]}>
      <Image
        source={source(photo.id, size, headers)}
        style={g.fill}
        resizeMode="contain"
        onError={onError}
        accessible={false}
      />
    </View>
  );
}

/** A small picture (the list card, the Home card, the pop-up): nothing when it cannot load. */
export function SchemeThumb(p: {
  photo: SchemePhoto | null | undefined;
  size?: 'thumb' | 'full';
  style?: StyleProp<ViewStyle>;
  fit?: boolean;
}) {
  const headers = useContext(PhotoAuth);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <SchemeThumbView {...p} headers={headers} onError={() => setFailed(true)} />;
}

// ---------------------------------------------------------------- the gallery

export function GalleryView({
  photos,
  title,
  index,
  width,
  headers,
  onLayoutWidth,
  onPage,
  onOpen,
  onDot,
  scrollRef,
}: {
  photos: SchemePhoto[];
  title: string;
  index: number;
  width: number;
  headers: Headers;
  onLayoutWidth: (w: number) => void;
  onPage: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onOpen: (k: number) => void;
  onDot: (k: number) => void;
  scrollRef?: Ref<ScrollViewInstance>;
}) {
  const n = photos.length;
  if (n === 0 || !headers) return null;
  const cur = photos[Math.min(index, n - 1)];
  return (
    <View style={g.gal} accessibilityLabel={`${title} photos`}>
      <View
        style={[g.stage, { aspectRatio: schemePhotoRatio(photos[0]) }]}
        onLayout={(e) => onLayoutWidth(e.nativeEvent.layout.width)}
      >
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onPage}
          scrollEnabled={n > 1}
        >
          {photos.map((p, k) => (
            <Pressable
              key={p.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={p.caption ?? `${title}, ${schemePhotoLabel(k, n)}`}
              accessibilityHint="Opens the photo full screen"
              onPress={() => onOpen(k)}
              style={({ pressed }) => [
                { width: width > 0 ? width : '100%', height: '100%' },
                pressed && pressedFx,
              ]}
            >
              <Image source={source(p.id, 'full', headers)} style={g.fill} resizeMode="contain" />
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {n > 1 && (
        <View style={g.dots} accessibilityRole="tablist">
          {photos.map((p, k) => (
            <Pressable
              key={p.id}
              accessibilityRole="tab"
              accessibilityLabel={schemePhotoLabel(k, n)}
              accessibilityState={{ selected: k === index }}
              onPress={() => onDot(k)}
              style={({ pressed }) => [g.dotHit, pressed && pressedFx]}
            >
              <View style={[g.dot, k === index && g.dotOn]} />
            </Pressable>
          ))}
        </View>
      )}
      {cur?.caption ? <Text style={g.cap}>{cur.caption}</Text> : null}
    </View>
  );
}

/** The large photo on the scheme page: swipe between several, dots, a caption, a tap to open. */
export function SchemeGallery({ photos, title }: { photos: SchemePhoto[]; title: string }) {
  const headers = useContext(PhotoAuth);
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<ScrollViewInstance>(null);
  if (photos.length === 0) return null;
  const goTo = (k: number) => {
    setIndex(k);
    ref.current?.scrollTo({ x: k * width, animated: true });
  };
  return (
    <>
      <GalleryView
        photos={photos}
        title={title}
        index={index}
        width={width}
        headers={headers}
        scrollRef={ref}
        onLayoutWidth={setWidth}
        onPage={(e) => {
          if (width > 0) setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
        }}
        onOpen={setOpen}
        onDot={goTo}
      />
      {open !== null && (
        <PhotoViewer
          photos={photos}
          start={open}
          title={title}
          headers={headers}
          onClose={(k) => {
            setOpen(null);
            goTo(k);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- the full-screen viewer

const MAX_ZOOM = 5;
const SWIPE = 60;
const touchDist = (ts: readonly { pageX: number; pageY: number }[]): number => {
  const [a, b] = ts;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
};

/**
 * A picture you can pinch (two fingers), drag when zoomed, double-tap to zoom in and out, and swipe
 * sideways (not zoomed) to move to the next photo. Plain responders: no native gesture library.
 */
function ZoomImage({
  photo,
  headers,
  label,
  onSwipe,
}: {
  photo: SchemePhoto;
  headers: Headers;
  label: string;
  onSwipe: (dir: 1 | -1) => void;
}) {
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const live = useRef(z);
  live.current = z;
  const swipe = useRef(onSwipe);
  swipe.current = onSwipe;
  const g0 = useRef({ base: z, d: 0, n: 0, ox: 0, oy: 0, tap: 0 });
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          const now = Date.now();
          const s = g0.current;
          if (now - s.tap < 300) {
            const next = live.current.s > 1 ? { s: 1, x: 0, y: 0 } : { ...live.current, s: 2.5 };
            setZ(next);
            live.current = next;
          }
          s.tap = now;
          s.base = live.current;
          s.n = e.nativeEvent.touches.length;
          s.d = touchDist(e.nativeEvent.touches);
          s.ox = 0;
          s.oy = 0;
        },
        onPanResponderMove: (e, gs) => {
          const s = g0.current;
          const ts = e.nativeEvent.touches;
          if (ts.length !== s.n) {
            // a finger came or went: continue from where the picture is now
            s.n = ts.length;
            s.base = live.current;
            s.d = touchDist(ts);
            s.ox = gs.dx;
            s.oy = gs.dy;
          }
          if (ts.length >= 2 && s.d > 0) {
            const sc = Math.min(MAX_ZOOM, Math.max(1, (s.base.s * touchDist(ts)) / s.d));
            setZ(sc === 1 ? { s: 1, x: 0, y: 0 } : { ...s.base, s: sc });
          } else if (s.base.s > 1) {
            setZ({ ...s.base, x: s.base.x + gs.dx - s.ox, y: s.base.y + gs.dy - s.oy });
          }
        },
        onPanResponderRelease: (_e, gs) => {
          if (live.current.s === 1 && Math.abs(gs.dx) > SWIPE && Math.abs(gs.dy) < SWIPE)
            swipe.current(gs.dx < 0 ? 1 : -1);
        },
      }),
    [],
  );
  if (!headers) return null;
  return (
    <View style={g.zoomStage} {...pan.panHandlers}>
      <Image
        source={source(photo.id, 'full', headers)}
        style={[
          g.zoomImg,
          { transform: [{ translateX: z.x }, { translateY: z.y }, { scale: z.s }] },
        ]}
        resizeMode="contain"
        accessible
        accessibilityLabel={label}
      />
    </View>
  );
}

export function PhotoViewer({
  photos,
  start,
  title,
  headers,
  onClose,
}: {
  photos: SchemePhoto[];
  start: number;
  title: string;
  headers: Headers;
  onClose: (index: number) => void;
}) {
  const n = photos.length;
  const [k, setK] = useState(Math.min(start, n - 1));
  const p = photos[k]!;
  const step = (d: 1 | -1) => setK((c) => Math.min(n - 1, Math.max(0, c + d)));
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => onClose(k)}>
      <View style={g.view} accessibilityViewIsModal>
        <View style={g.viewBar}>
          <Text style={g.viewCount}>{n > 1 ? schemePhotoLabel(k, n) : ''}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close photo"
            onPress={() => onClose(k)}
            style={({ pressed }) => [g.viewX, pressed && pressedFx]}
          >
            <Icon name="close" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        <ZoomImage
          key={p.id}
          photo={p}
          headers={headers}
          label={p.caption ?? `${title}, ${schemePhotoLabel(k, n)}`}
          onSwipe={step}
        />
        {p.caption ? <Text style={g.viewCap}>{p.caption}</Text> : null}
      </View>
    </Modal>
  );
}

const g = StyleSheet.create({
  thumb: { overflow: 'hidden', borderRadius: 8, backgroundColor: t.photoBg },
  fill: { width: '100%', height: '100%' },
  gal: { backgroundColor: t.surface },
  stage: { width: '100%', maxHeight: 380, backgroundColor: t.photoBg },
  dots: { flexDirection: 'row', justifyContent: 'center', paddingTop: 2 },
  dotHit: {
    width: TARGET / 2 + 4,
    height: TARGET / 2 + 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.line300 },
  dotOn: { backgroundColor: t.ink900 },
  cap: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: t.ink700,
  },
  view: { flex: 1, backgroundColor: '#0F1111' },
  viewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 48,
    paddingLeft: 16,
    paddingRight: 12,
    paddingBottom: 8,
  },
  viewCount: { fontFamily: fontFamily.regular, fontSize: 14, color: 'rgba(255,255,255,0.85)' },
  viewX: {
    width: TARGET,
    height: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: TARGET / 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  zoomStage: { flex: 1, overflow: 'hidden' },
  zoomImg: { width: '100%', height: '100%' },
  viewCap: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 30,
    textAlign: 'center',
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 21,
    color: '#FFFFFF',
  },
});
