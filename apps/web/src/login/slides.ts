import { useEffect, useState } from 'react';
import {
  BUNDLED_SLIDE_ALTS,
  LOGIN_SLIDES_PATH,
  LoginSlides,
  type LoginSlide,
} from '@mygronext/shared';
import { apiGet } from '../api/client';
import slide1 from '../assets/slides/slide-1.webp';
import slide2 from '../assets/slides/slide-2.webp';
import slide3 from '../assets/slides/slide-3.webp';
import slide4 from '../assets/slides/slide-4.webp';
import slide5 from '../assets/slides/slide-5.webp';
import avif1 from '../assets/slides/slide-1.avif';
import avif2 from '../assets/slides/slide-2.avif';
import avif3 from '../assets/slides/slide-3.avif';
import avif4 from '../assets/slides/slide-4.avif';
import avif5 from '../assets/slides/slide-5.avif';

/** A slide as shown: a bundled one also has an AVIF copy (Ruling 392), a served one has not. */
export type ShownSlide = LoginSlide & { avif?: string };

/**
 * The bundled default slides (Ruling 46), shown until the portal's list arrives and whenever it
 * fails. Ruling 392: real catalogue photos and real myGroNext screens (demo firm) on a light
 * ground, 1080 x 900, WebP (the same files as the app) with an AVIF copy; the headline is the
 * alt, shown as text under the picture, never baked into it. Ruling 58: no ordering words.
 */
const AVIF = [avif1, avif2, avif3, avif4, avif5];
export const BUNDLED_SLIDES: readonly ShownSlide[] = [slide1, slide2, slide3, slide4, slide5].map(
  (image, i) => ({ image, avif: AVIF[i], alt: BUNDLED_SLIDE_ALTS[i] ?? '', order: i + 1 }),
);

/** Only same-origin paths or https URLs (the CSP decides which hosts actually load). */
const safeImage = (src: string): boolean => /^\/(?!\/)/.test(src) || /^https:\/\//.test(src);

export function useLoginSlides(): readonly ShownSlide[] {
  const [slides, setSlides] = useState<readonly ShownSlide[]>(BUNDLED_SLIDES);
  useEffect(() => {
    let live = true;
    apiGet(LOGIN_SLIDES_PATH, LoginSlides).then(
      (r) => {
        const ok = r.slides.filter((s) => safeImage(s.image)).sort((a, b) => a.order - b.order);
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

/**
 * 12c review M2: the slide shown at position `i`. A server picture that failed to load gives way
 * to the bundled slide at that position, picture and alt together, so the alt matches what shows.
 */
export function shownSlide(s: ShownSlide, i: number, failed: ReadonlySet<string>): ShownSlide {
  if (!failed.has(s.image)) return s;
  const b = BUNDLED_SLIDES[i % BUNDLED_SLIDES.length] as ShownSlide;
  return { ...b, order: s.order };
}
