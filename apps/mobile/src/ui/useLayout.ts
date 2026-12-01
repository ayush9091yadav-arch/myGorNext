import { useWindowDimensions } from 'react-native';
import { BANNER_ASPECT } from '@mygronext/shared';
import {
  contentWidth,
  gridColumns,
  heroArt,
  isWide,
  layoutClass,
  type LayoutClass,
} from './layout';

/** compact (< 600) / medium (600-839) / expanded (>= 840), from the window; live on fold and rotate. */
export function useLayoutClass(): LayoutClass {
  return layoutClass(useWindowDimensions().width);
}

/** The window's width capped for reading: the window's own on a phone (Ruling 460). */
export function useContentWidth(): number {
  const { width } = useWindowDimensions();
  const side = useSideInsets();
  // Ruling 470: the Duo's side safe area (about 84 pt in landscape) is not content; a phone held
  // upright has none, so its width is unchanged.
  return side > 0 ? contentWidth(width - side) : contentWidth(width);
}

/**
 * Left + right safe-area insets, written by the app shell (Home) on each render before its children
 * render (they re-render with it on a fold or rotate); 0 elsewhere (tests, login).
 */
let sideInsets = 0;
export function setSideInsets(n: number): void {
  sideInsets = n;
}

export function useSideInsets(): number {
  return sideInsets;
}

/** Product-card columns for this window: 2 on a phone, 3 medium, 4 expanded. */
export function useGridColumns(phone = 2): number {
  return gridColumns(useWindowDimensions().width - sideInsets, phone);
}

/** The Home banner's art width (Rulings 460, 466): the content width on a phone, held on a wide window. */
export function useHeroWidth(): number {
  const { width, height } = useWindowDimensions();
  return heroArt(width - sideInsets, height, BANNER_ASPECT);
}

/** The window's width and height in one read (for sizes that follow both). */
export function useWindow(): { width: number; height: number; wide: boolean } {
  const { width, height } = useWindowDimensions();
  // Ruling 470: the width the screens can use (less the side safe area; the same on a phone)
  return { width: width - sideInsets, height, wide: isWide(width) };
}
