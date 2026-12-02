/**
 * Two-pane layouts on wide windows (Rulings 480-485). Pure functions, no React Native import, so
 * they are tested in node. Everything follows the window's width class from `layout.ts`; a window
 * under 600 pt (every phone, a closed Fold or Duo) never gets a second pane.
 */
import { EXPANDED_FROM, MEDIUM_FROM, contentWidth } from './layout';

/** List and detail side by side (Orders, Documents): expanded windows only. */
// Ruling 493 (owner 02-12-2026, "the Amazon way"): no two panes on any window. Orders and
// Documents are one full-width page and an order or document opens as its own page, like Amazon's
// iPad app; the width rules stay for a later change of mind.
export const TWO_PANES = false;
export const listDetailSplit = (width: number): boolean => TWO_PANES && width >= EXPANDED_FROM;

/** The list pane's share of the content, and its least width (pt). */
export const LIST_SHARE = 0.4;
export const LIST_MIN = 320;

/**
 * The list and detail pane widths inside `total` pt (the content width). The list is 40%, at
 * least LIST_MIN, and the detail keeps at least LIST_MIN too; the two always add up to `total`.
 */
export function listDetailWidths(total: number): { list: number; detail: number } {
  const list = Math.min(
    Math.max(Math.round(total * LIST_SHARE), LIST_MIN),
    Math.max(total - LIST_MIN, LIST_MIN),
  );
  return { list, detail: Math.max(total - list, 0) };
}

/** The cart's summary goes to a right column on medium and expanded windows. */
// Ruling 493: the cart is one page on every window (its subtotal card on top, as on a phone)
export const cartSplit = (width: number): boolean => TWO_PANES && width >= MEDIUM_FROM;

/** The cart lines' share of the content on a wide window. */
export const CART_MAIN_SHARE = 0.62;

/** The cart's lines column and summary column widths inside `total` pt; they add up to `total`. */
export function cartWidths(total: number): { main: number; side: number } {
  const main = Math.round(total * CART_MAIN_SHARE);
  return { main, side: total - main };
}

/** The filter options as a persistent left pane: expanded windows only (medium keeps the sheet). */
// Ruling 493: the filters are a sheet on every window
export const filtersPane = (width: number): boolean => TWO_PANES && width >= EXPANDED_FROM;

/** The filter pane's width (pt). */
export const FILTER_PANE = 260;

/** The results' width beside the filter pane. */
export const resultsWidth = (total: number): number => Math.max(total - FILTER_PANE, 0);

/** A product card is never narrower than this inside a pane (pt). */
export const CARD_MIN = 160;

/**
 * Product-card columns for a pane `paneWidth` pt wide: as many cards of at least CARD_MIN as fit,
 * rounded down to an even number (Ruling 466: nothing on a Duo's crease), 2 to 4.
 */
export function paneColumns(paneWidth: number): number {
  const fit = Math.floor(paneWidth / CARD_MIN);
  const even = fit - (fit % 2);
  return Math.min(4, Math.max(2, even));
}

/** The width the panes divide: the window (less side insets) held to the content cap. */
export const paneTotal = (windowWidth: number): number => contentWidth(windowWidth);
