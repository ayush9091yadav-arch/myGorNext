/**
 * Wide-screen support (Ruling 460). Pure functions, no React Native import, so they are tested
 * in node. Everything is decided from the WINDOW's width (never the device model or the
 * orientation): a closed Fold, a split-screen window and a phone all land in `compact`.
 */

export type LayoutClass = 'compact' | 'medium' | 'expanded';

/** From this window width (pt) a screen is `medium`; below it, the phone layout of today. */
export const MEDIUM_FROM = 600;
/** From this window width (pt) a screen is `expanded`. */
export const EXPANDED_FROM = 840;
/** The widest the content grows; a wider window centres it (backgrounds stay full-bleed). */
export const CONTENT_MAX = 960;

export function layoutClass(width: number): LayoutClass {
  if (width >= EXPANDED_FROM) return 'expanded';
  if (width >= MEDIUM_FROM) return 'medium';
  return 'compact';
}

/** Whether the window is wider than a phone. */
export const isWide = (width: number): boolean => width >= MEDIUM_FROM;

/** The width the content uses: the window's own up to CONTENT_MAX, and exactly the window on a phone. */
export function contentWidth(width: number): number {
  return width >= MEDIUM_FROM ? Math.min(width, CONTENT_MAX) : width;
}

/** Product-card columns: the phone's own count (2) below 600, 3 on medium, 4 on expanded. */
export function gridColumns(width: number, phone = 2): number {
  const c = layoutClass(width);
  return c === 'expanded' ? 4 : c === 'medium' ? 3 : phone;
}

/** Space between product cards on a wide screen: each cell carries half of it on both sides. */
export const GRID_GAP = 12;

/** A wide screen's cell width as a percentage of the grid: an equal share of the row. */
export const gridCellPct = (columns: number): number => 100 / Math.max(1, Math.floor(columns));

/** The Home banner's widest (its text and shapes scale from width / 390, so it is held narrower). */
export const HERO_MAX = 720;

/** The banner's width: the content width on a phone, held to HERO_MAX on a wide window. */
export const heroWidth = (width: number): number => Math.min(contentWidth(width), HERO_MAX);

/** A bottom sheet's widest: on a wide window it is centred at this width (a phone's is the window). */
export const SHEET_MAX = 640;

/**
 * Ruling 465: how many cards a horizontal rail shows. A phone keeps 2.5 (railCardWidth's
 * default); a wide window shows more cards of about a phone card's size, not 2.5 giant ones.
 */
export function railVisible(width: number): number {
  const c = layoutClass(width);
  return c === 'expanded' ? 5.5 : c === 'medium' ? 4.5 : 2.5;
}
