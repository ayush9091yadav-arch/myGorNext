import { useWindowDimensions } from 'react-native';
import { contentWidth, gridColumns, heroWidth, layoutClass, type LayoutClass } from './layout';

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

/** The Home banner's width (Ruling 460). */
export function useHeroWidth(): number {
  return heroWidth(useWindowDimensions().width);
}
