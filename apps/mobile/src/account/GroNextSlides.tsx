import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { EdgeScroll } from '../ui/Bleed';
import { LOGIN_SLIDES_PATH, LoginSlides } from '@mygronext/shared';
import { apiGet, PORTAL_ORIGIN } from '../api/client';
import { serverSlides, type SlideSource } from '../login/logic';
import { r, t } from '../theme';
import { SectionHeader, Sheet } from './ui';

/**
 * The portal's own slides (the login slide table), for Home. Only what the portal serves:
 * never the bundled login pictures, and an empty list while it loads or when it fails.
 */
export function useGroNextSlides(): readonly SlideSource[] {
  const [slides, setSlides] = useState<readonly SlideSource[]>([]);
  useEffect(() => {
    let live = true;
    apiGet(LOGIN_SLIDES_PATH, LoginSlides).then(
      (x) => {
        if (live) setSlides(serverSlides(x.slides, PORTAL_ORIGIN));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return slides;
}

/**
 * "From GroNext" (Ruling 215, the web's C25 rail): the slides in a rail, each with its words for
 * a screen reader. Renders nothing when there are none (Ruling 90.4: no empty slot). Pure.
 */
export function GroNextSlidesView({ slides }: { slides: readonly SlideSource[] }) {
  if (slides.length === 0) return null;
  return (
    <Sheet label="From GroNext">
      <SectionHeader title="From GroNext" />
      <EdgeScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={g.rail}>
        {slides.map((x) => (
          <View key={x.uri} style={g.slide}>
            <Image
              source={{ uri: x.uri }}
              accessible
              accessibilityRole="image"
              accessibilityLabel={x.alt}
              resizeMode="cover"
              style={g.img}
            />
          </View>
        ))}
      </EdgeScroll>
    </Sheet>
  );
}

export function GroNextSlides() {
  return <GroNextSlidesView slides={useGroNextSlides()} />;
}

const g = StyleSheet.create({
  rail: { gap: 10, paddingRight: 16 },
  slide: { width: 280, borderRadius: r.card, overflow: 'hidden', backgroundColor: t.tile },
  img: { width: 280, aspectRatio: 2 },
});
