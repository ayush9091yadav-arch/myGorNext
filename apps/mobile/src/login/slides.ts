import { useEffect, useState } from 'react';
import type { ImageSourcePropType } from 'react-native';
import { BUNDLED_SLIDE_ALTS, LOGIN_SLIDES_PATH, LoginSlides } from '@mygronext/shared';
import { apiGet, PORTAL_ORIGIN } from '../api/client';
import slide1 from '../../assets/slides/slide-1.webp';
import slide2 from '../../assets/slides/slide-2.webp';
import slide3 from '../../assets/slides/slide-3.webp';
import slide4 from '../../assets/slides/slide-4.webp';
import slide5 from '../../assets/slides/slide-5.webp';
import { serverSlides } from './logic';

export interface Slide {
  source: ImageSourcePropType;
  alt: string;
}

/**
 * The bundled default slides (Ruling 46), the same five pictures and words as the web
 * (Ruling 58: only what the read-only pilot has). Shown until the portal's list arrives and
 * whenever it fails.
 */
export const BUNDLED_SLIDES: readonly Slide[] = [slide1, slide2, slide3, slide4, slide5].map(
  (source, i) => ({ source, alt: BUNDLED_SLIDE_ALTS[i] ?? '' }),
);

export function useLoginSlides(): readonly Slide[] {
  const [slides, setSlides] = useState<readonly Slide[]>(BUNDLED_SLIDES);
  useEffect(() => {
    let live = true;
    apiGet(LOGIN_SLIDES_PATH, LoginSlides).then(
      (r) => {
        const ok = serverSlides(r.slides, PORTAL_ORIGIN).map((s) => ({
          source: { uri: s.uri },
          alt: s.alt,
        }));
        if (live && ok.length > 0) setSlides(ok);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return slides;
}

/** A served slide's picture URL (the key for 12c M2's fallback); null for a bundled picture. */
export function slideKey(s: Slide): string | null {
  const src = s.source;
  if (typeof src !== 'object' || src === null || Array.isArray(src)) return null;
  const uri = (src as { uri?: unknown }).uri;
  return typeof uri === 'string' ? uri : null;
}
