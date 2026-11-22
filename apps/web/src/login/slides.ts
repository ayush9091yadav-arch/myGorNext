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

/**
 * The bundled default slides (Ruling 46), shown until the portal's list arrives and whenever it
 * fails. Ruling 58: they promise only what the read-only pilot has (no ordering or tracking).
 * Rendered from the approved design (direction F hero, 1080 wide WebP, black ground) with drawn,
 * brand-neutral products: no brand name, logo or mark, no screen content (Ruling 301). Public: no
 * prices, no amounts.
 */
export const BUNDLED_SLIDES: readonly LoginSlide[] = [slide1, slide2, slide3, slide4, slide5].map(
  (image, i) => ({ image, alt: BUNDLED_SLIDE_ALTS[i] ?? '', order: i + 1 }),
);

/** Only same-origin paths or https URLs (the CSP decides which hosts actually load). */
const safeImage = (src: string): boolean => /^\/(?!\/)/.test(src) || /^https:\/\//.test(src);

export function useLoginSlides(): readonly LoginSlide[] {
  const [slides, setSlides] = useState<readonly LoginSlide[]>(BUNDLED_SLIDES);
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
export function shownSlide(s: LoginSlide, i: number, failed: ReadonlySet<string>): LoginSlide {
  if (!failed.has(s.image)) return s;
  const b = BUNDLED_SLIDES[i % BUNDLED_SLIDES.length] as LoginSlide;
  return { ...b, order: s.order };
}
