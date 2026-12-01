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
  return contentWidth(useWindowDimensions().width);
}

/** Product-card columns for this window: 2 on a phone, 3 medium, 4 expanded. */
export function useGridColumns(phone = 2): number {
  return gridColumns(useWindowDimensions().width, phone);
}

/** The Home banner's art width (Rulings 460, 466): the content width on a phone, held on a wide window. */
export function useHeroWidth(): number {
  const { width, height } = useWindowDimensions();
  return heroArt(width, height, BANNER_ASPECT);
}

/** The window's width and height in one read (for sizes that follow both). */
export function useWindow(): { width: number; height: number; wide: boolean } {
  const { width, height } = useWindowDimensions();
  return { width, height, wide: isWide(width) };
}
