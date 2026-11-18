import { useEffect, useState } from 'react';
import { LOGIN_SLIDES_PATH, LoginSlides, type LoginSlide } from '@mygronext/shared';
import { apiGet } from '../api/client';
import slide1 from '../assets/slides/slide-1.webp';
import slide2 from '../assets/slides/slide-2.webp';
import slide3 from '../assets/slides/slide-3.webp';
import slide4 from '../assets/slides/slide-4.webp';
import slide5 from '../assets/slides/slide-5.webp';

/**
 * The bundled default slides (Ruling 46), shown until the portal's list arrives and whenever it
 * fails. Ruling 58: they promise only what the read-only pilot has (no ordering or tracking).
 * Rendered from the approved design (direction F hero, 1080 wide WebP, black ground). Public: no prices, no amounts.
 */
export const BUNDLED_SLIDES: readonly LoginSlide[] = [
  { image: slide1, alt: 'All our brands, one partner', order: 1 },
  { image: slide2, alt: 'Live offers and cashback', order: 2 },
  { image: slide3, alt: 'New launches as they land', order: 3 },
  { image: slide4, alt: 'Your ledger and invoices, anytime', order: 4 },
  { image: slide5, alt: 'Your GroNext team, one call away', order: 5 },
];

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
