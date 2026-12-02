import { createContext, useContext, useSyncExternalStore } from 'react';
import { useWindowDimensions } from 'react-native';
import { BANNER_ASPECT } from '@mygronext/shared';
import {
  actionMax,
  contentWidth,
  creaseRoom,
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
  // upright has none, so its width is unchanged. Ruling 471: nor is the navigation rail; the
  // 960 pt frame holds the rail too, so it is taken off after the cap.
  return side > 0 ? Math.max(0, contentWidth(width) - side) : contentWidth(width);
}

/**
 * Left + right safe-area insets plus the navigation rail's width (Ruling 471), written by the app shell (Home) on each render before its children
 * render (they re-render with it on a fold or rotate); 0 elsewhere (tests, login).
 */
let sideInsets = 0;
let rightInset = 0;
export function setSideInsets(n: number, right = 0): void {
  sideInsets = n;
  rightInset = right;
}

/**
 * Ruling 490 (owner 02-12-2026): on the rail (no bottom tab bar) the screens run to the bottom edge
 * of the window, and scrollers and foot bars pad their own content by the home-indicator inset
 * instead, so no empty strip shows below them. Written by the app shell; 0 on a phone.
 */
/**
 * Ruling 495 (owner 02-12-2026): the folded Duo's status column (camera, clock, Wi-Fi) at the top
 * right, its width in pt (0 elsewhere). Pages span the full width; only what sits in the top
 * STATUS_COLUMN_CLEAR pt keeps clear of it. Written by the app shell.
 */
let columnRight = 0;
export function setStatusColumnRight(n: number): void {
  columnRight = n;
}
export function useStatusColumn(): number {
  return columnRight;
}

/**
 * Ruling 496: whether the page under the folded Duo's status column is scrolled (its content then
 * slides under a cap beside the column instead of under the clock). Written by EdgeScroll.
 */
/** Ruling 498: the width of the top-right status corner (folded or open Duo), else 0. */
let cornerRight = 0;
export function setStatusCornerRight(n: number): void {
  cornerRight = n;
}
export function useStatusCorner(): number {
  return cornerRight;
}

let pageScrolled = false;
let scrolledBy: unknown = null;
const scrolledSubs = new Set<() => void>();
/**
 * `from` names the scroller: only the one that set it clears it (a page with a side rail and a
 * body, the rail at its top must not hide the cap the body asked for). No `from`: a page change.
 */
export function setPageScrolled(v: boolean, from?: unknown): void {
  if (v && from !== undefined) scrolledBy = from;
  else if (!v && from !== undefined && from !== scrolledBy) return;
  if (!v) scrolledBy = null;
  if (v === pageScrolled) return;
  pageScrolled = v;
  scrolledSubs.forEach((f) => f());
}
/** The flag now (tests). */
export function pageScrolledNow(): boolean {
  return pageScrolled;
}
export function usePageScrolled(): boolean {
  return useSyncExternalStore(
    (f) => {
      scrolledSubs.add(f);
      return () => scrolledSubs.delete(f);
    },
    () => pageScrolled,
  );
}

let bottomInset = 0;
export function setBottomInset(n: number): void {
  bottomInset = n;
}
export function useBottomInset(): number {
  return bottomInset;
}

/**
 * Ruling 483: the window's width, written by the app shell with the insets (0 elsewhere), for the
 * few hook-free views that need to know whether the window is wide (a primary button's cap).
 */
let windowW = 0;
export function setWindowWidth(n: number): void {
  windowW = n;
}

/** A primary button's maxWidth now: ACTION_MAX on a wide window, undefined (as today) on a phone. */
export function actionMaxNow(): number | undefined {
  return actionMax(windowW);
}

export function useSideInsets(): number {
  return sideInsets;
}

/**
 * Ruling 478: a pane that is not at the screen's right edge (the left pane of two) sets this to 0
 * for what it holds, so nothing there reaches out under the safe area. null: the real inset.
 */
export const EdgeInsetContext = createContext<number | null>(null);

/**
 * Ruling 478: the right safe area alone (the Duo's status column), 0 on a phone and inside a pane
 * that is not at the edge. Tests expand components outside a React render, where useContext
 * throws; there is no pane then.
 */
export function useRightInset(): number {
  let o: number | null = null;
  try {
    o = useContext(EdgeInsetContext);
  } catch {
    o = null;
  }
  return o ?? rightInset;
}

/**
 * Ruling 471: the widest a right-aligned group of actions may be (a sticky bar's price and button)
 * to stay off the open foldable's centre line. `pad` is the bar's own side padding.
 */
export function useCreaseRoom(pad = 16): number {
  return creaseRoom(useWindowDimensions().width, rightInset, pad);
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
  // Ruling 471: "wide" follows the width the screens really have (a 600 pt window with the rail
  // is 520 pt of content, so it keeps the phone arrangement); the same on a phone.
  const usable = width - sideInsets;
  return { width: usable, height, wide: isWide(usable) };
}
