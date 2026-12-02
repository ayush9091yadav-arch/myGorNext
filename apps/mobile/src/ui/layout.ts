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

/**
 * Product-card columns: the phone's own count (2) below 600, then always an even 4 (Ruling 466:
 * nothing interactive sits on a Duo's centre crease). A 4-column cell is 237 pt on the Duo's
 * 951 pt landscape and 240 pt at the 960 pt content cap.
 */
export function gridColumns(width: number, phone = 2): number {
  return layoutClass(width) === 'compact' ? phone : 4;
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

/** Ruling 466: the Home banner is at most this share of the window's height on a wide window. */
export const BANNER_HEIGHT_SHARE = 0.42;
/** Ruling 466: the banner's words never scale below a phone's (art width floor, pt). */
export const BANNER_ART_MIN = 360;

/** Ruling 502: from this content width (pt) a window below MEDIUM_FROM holds its banner to HERO_FOLD_HEIGHT. */
export const HERO_FOLD_FROM = 520;
export const HERO_FOLD_HEIGHT = 300;

/**
 * Ruling 466: the banner's art width (its words and products scale from art / 390, its height is
 * art / aspect). A phone: exactly heroWidth. A wide window: held so the banner is no taller than
 * BANNER_HEIGHT_SHARE of the window (an open Duo is 669 pt high), never narrower than BANNER_ART_MIN.
 */
export function heroArt(width: number, windowHeight: number, aspect: number): number {
  const w = heroWidth(width);
  // Ruling 502: a Fold's 590 pt column is below MEDIUM_FROM but not a phone; its banner is held to a
  // phone banner's height (HERO_FOLD_HEIGHT) instead of 487 pt of it
  if (width >= HERO_FOLD_FROM && width < MEDIUM_FROM)
    return Math.min(w, Math.max(BANNER_ART_MIN, Math.round(HERO_FOLD_HEIGHT * aspect)));
  if (width < MEDIUM_FROM) return w;
  const byHeight = Math.round(windowHeight * BANNER_HEIGHT_SHARE * aspect);
  return Math.min(w, Math.max(BANNER_ART_MIN, byHeight));
}

/**
 * A size held down on a wide window only: `value` on a phone, `Math.min(value, limit)` from 600 pt.
 * Used for photo heights, minimum heights and the like.
 */
export const cappedOnWide = (width: number, value: number, limit: number): number =>
  width >= MEDIUM_FROM ? Math.min(value, limit) : value;

/** A maxWidth for a wide window only: undefined (no cap) on a phone. */
export const wideMax = (width: number, max: number): number | undefined =>
  width >= MEDIUM_FROM ? max : undefined;

/** A readable column (lists of rows) is at most this wide, centred, on a wide window. */
export const READABLE_MAX = 720;
/**
 * Ruling 491 (owner 02-12-2026): the readable cap only starts when the content is at least this
 * wide, so the bands either side are 120 pt or more. Below it (the open Duo's 871 pt, a Fold) the
 * rows span the content width: narrow grey bands read as a page broken in half.
 */
export const READABLE_FROM = READABLE_MAX + 240;
/** Whether a content width holds its rows to READABLE_MAX. */
export const readableCapped = (width: number): boolean => width >= READABLE_FROM;
/**
 * Ruling 502 (Android Fold pass): an open Fold gives a 590 pt content column beside its rail (no
 * Duo has one this size), where rows stretch to ~560 pt with the price and chevron far from their
 * words. From COMFORT_FROM to COMFORT_UNTIL, on a tall window, rows hold to COMFORT_MAX, centred
 * (bands of 30 pt or so). Wider windows keep READABLE_MAX from READABLE_FROM, as before; a landscape
 * phone is a short window and is not touched.
 */
export const COMFORT_FROM = 560;
export const COMFORT_UNTIL = 640;
export const COMFORT_MAX = 520;

/** The widest a list of rows may be in a `usable`-wide, `height`-high window; null: no cap. */
export function readableMax(usable: number, height: number): number | null {
  if (readableCapped(usable)) return READABLE_MAX;
  if (usable >= COMFORT_FROM && usable < COMFORT_UNTIL && height >= SHORT_WINDOW)
    return COMFORT_MAX;
  return null;
}

/** The search field's widest on a wide window. */
export const SEARCH_MAX = 640;
/** A form / login card's widest on a wide window. */
export const FORM_MAX = 440;
/** A sticky bar's contents' widest on a wide window. */
export const BAR_MAX = 640;
/** The tab bar's row of tabs' widest on a wide window. */
export const TABS_MAX = 520;
/** A window shorter than this (landscape phone / Duo) gets a compact tab bar. */
export const SHORT_WINDOW = 700;

/** Landscape vertical budget: a wide window that is also short. */
export const isShortWide = (width: number, height: number): boolean =>
  width >= MEDIUM_FROM && height < SHORT_WINDOW;

/** Landing's quad cards per row: 2 on a phone (today) and on medium (an even count, Ruling 466), 4 on expanded. */
export const quadsPerRow = (width: number): number => {
  const c = layoutClass(width);
  return c === 'expanded' ? 4 : 2;
};

/**
 * Product page gallery width. A phone: the window less its 32 pt margins (today). A wide window:
 * 45% of the content width, no taller than 70% of the window (the photo is square), at most 480.
 */
export function galleryWidth(width: number, windowHeight: number): number {
  if (width < MEDIUM_FROM) return width - 32;
  const c = contentWidth(width);
  return Math.round(Math.min(c * 0.45, windowHeight * 0.7, 480));
}

/** A hero image's height (brand store): `phoneH` on a phone, held to 40% of the window on a wide one. */
export const heroImageHeight = (width: number, phoneH: number, windowHeight: number): number =>
  width >= MEDIUM_FROM ? Math.min(phoneH, Math.round(windowHeight * 0.4)) : phoneH;

/**
 * Ruling 466: a Home "For you" card's width. A phone: `phoneW` (today). A wide window: up to 6
 * cards share the content width equally (12 pt gutters, `gap` between); more than 6 scroll at
 * contentWidth / 5.5.
 */
export function heroCardWidth(width: number, count: number, phoneW: number, gap = 10): number {
  if (width < MEDIUM_FROM) return phoneW;
  const c = contentWidth(width);
  if (count > 6) return Math.round(c / 5.5);
  return Math.floor((c - 24 - gap * (count - 1)) / Math.max(1, count));
}

/**
 * Landing's quad card width inside `screen` (12 pt gutters, 8 pt gaps). A phone: full width for one
 * card, else two to a row (today). A wide window: quadsPerRow cards a row (fewer when there are fewer).
 */
export function quadCardWidth(width: number, count: number, screen: number): number {
  if (width < MEDIUM_FROM) return count === 1 ? screen - 24 : (screen - 24 - 8) / 2;
  const cols = Math.max(1, Math.min(quadsPerRow(width), count));
  return Math.floor((screen - 24 - 8 * (cols - 1)) / cols);
}

/**
 * A form's side gutter. A phone: `side`. A wide window: wide enough that the form (inside `usable`
 * pt, the content width less side insets) is at most FORM_MAX across, centred.
 */
export function formGutter(width: number, usable: number, side: number): number {
  return width < MEDIUM_FROM ? side : Math.max(side, Math.floor((usable - FORM_MAX) / 2));
}

/** Side padding that centres a column of at most `max` pt in `usable` pt: 0 on a phone. */
export function centrePad(width: number, usable: number, max: number): number {
  return width < MEDIUM_FROM ? 0 : Math.max(0, Math.floor((usable - max) / 2));
}

/** The style that holds a long list of rows to READABLE_MAX, centred (Ruling 468). */
export const READABLE_STYLE = {
  width: '100%',
  maxWidth: READABLE_MAX,
  alignSelf: 'center',
} as const;

/** A scroll content style with the readable cap added on a wide window; on a phone `base` itself. */
export function readableStyle<T>(
  wide: boolean,
  base: T,
  max: number = READABLE_MAX,
):
  | T
  | readonly [
      T,
      { readonly width: '100%'; readonly maxWidth: number; readonly alignSelf: 'center' },
    ] {
  if (!wide) return base;
  return [base, max === READABLE_MAX ? READABLE_STYLE : { ...READABLE_STYLE, maxWidth: max }];
}

/** Product page photo side (a square) on a `usable`-pt column that is not "wide": a phone's own, held to 360 from 520. */
export const photoSide = (usable: number): number =>
  usable >= 520 ? 360 : Math.max(200, usable - 32);

/** The extra side padding that centres a COMFORT_MAX column in `usable` pt; 0 when no cap applies. */
export function columnPad(usable: number, height: number): number {
  const max = readableMax(usable, height);
  return max === null || max === READABLE_MAX ? 0 : Math.max(0, Math.floor((usable - max) / 2));
}

/** The width "Keep shopping for" sizes its cards from: the content width on a phone, a phone's 390 on a wide window. */
export const keepWidth = (width: number, content: number): number =>
  width >= MEDIUM_FROM ? 390 : content;

/** A quad cell never grows past this on a wide window, so a card stays about a phone card's height. */
export const QUAD_CELL_MAX = 140;

/**
 * A quad card's photo cell, from the card's own inner width (never the content width). A phone:
 * the plain share (half of `inner` for 4 photos, all of it for 1 or 2). A wide window: held to
 * QUAD_CELL_MAX (twice that for 1 or 2 photos).
 */
export function quadCell(width: number, photos: number, inner: number): number {
  const cell = photos === 4 ? (inner - 8) / 2 : inner;
  return width < MEDIUM_FROM
    ? cell
    : Math.min(cell, photos === 4 ? QUAD_CELL_MAX : QUAD_CELL_MAX * 2);
}

/** Ruling 471: the navigation rail's width (pt, without the left safe-area inset). */
export const RAIL_WIDTH = 80;

/** Whether the bottom tab bar becomes a left rail: from the same 600 pt as every wide layout. */
export const hasRail = (width: number): boolean => width >= MEDIUM_FROM;

/** The rail's width without the left safe-area inset: 0 on a phone (the bottom bar stays). */
export const railWidth = (width: number): number => (hasRail(width) ? RAIL_WIDTH : 0);

/**
 * The width the rail takes from the left edge, with the left safe-area inset (the rail starts
 * at the window edge and pads itself by the inset). 0 on a phone.
 */
export const railTotal = (width: number, leftInset: number): number =>
  hasRail(width) ? RAIL_WIDTH + leftInset : 0;

/** Space kept between a primary action and the open foldable's centre line. */
export const CREASE_GAP = 8;

/**
 * Ruling 471: a wide window's fold (an open Duo or Fold) is at the window's centre. A group of
 * actions sitting at the right edge must be no wider than this to stay right of it: the window's
 * half, less CREASE_GAP, the right side inset and the bar's own side padding.
 */
export const creaseRoom = (width: number, rightInset: number, pad: number): number =>
  Math.max(0, Math.floor(width / 2) - CREASE_GAP - rightInset - pad);

/**
 * The same for a sheet centred in the window and `max` wide with `pad` of side padding: its right
 * half is max / 2 - pad (the centre line is the sheet's own centre), less CREASE_GAP.
 */
export const sheetActionMax = (max: number, pad: number): number =>
  Math.max(0, Math.floor(max / 2) - pad - CREASE_GAP);

/**
 * Ruling 483: a bottom sheet on a wide window sits wholly in the window's right half (clear of the
 * open fold), at most SHEET_MAX wide. `rightInset` is the scrim's right padding. undefined on a
 * phone (its sheet is the window's width).
 */
export const sheetAsideMax = (width: number, rightInset: number): number | undefined =>
  width >= MEDIUM_FROM ? Math.min(SHEET_MAX, Math.max(0, width / 2 - rightInset - 12)) : undefined;

/** The most wide a primary action button (Add all to cart, Proceed, Place order, Buy again) grows. */
export const ACTION_MAX = 360;

/** An action button's maxWidth on a wide window; undefined (full width, as today) on a phone. */
export const actionMax = (width: number): number | undefined =>
  width >= ACTION_CAP_FROM ? ACTION_MAX : undefined;

/**
 * Ruling 502: below this window width the button fills its column (a Fold's 673 pt window leaves
 * "Proceed to order" a blank right third at ACTION_MAX); iPad, the Duo and wider keep the cap.
 */
export const ACTION_CAP_FROM = 700;

/**
 * How a sticky bar spreads its price and button: a phone spaces them out as today; a wide window
 * groups them at the right edge, so the button is never on the centre line.
 */
export const barJustify = (width: number): 'space-between' | 'flex-end' =>
  width >= MEDIUM_FROM ? 'flex-end' : 'space-between';

/** The first of these set (padding sides, most specific first), else 0. */
function side(
  specific: number | undefined,
  horizontal: number | undefined,
  all: number | undefined,
): number {
  return specific ?? horizontal ?? all ?? 0;
}

export interface BleedBase {
  [key: string]: unknown;
  padding?: unknown;
  paddingHorizontal?: unknown;
  paddingRight?: unknown;
  margin?: unknown;
  marginHorizontal?: unknown;
  marginRight?: unknown;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/**
 * Ruling 478: a white band (sheet, bar, section) that runs under the right safe area: its right
 * margin goes `inset` out to the screen edge and its right padding grows by `inset`, so its words
 * stay where they were. null when there is no inset (a phone: the style is left untouched).
 */
export function bleedRight(
  inset: number,
  base: BleedBase | undefined,
): { marginRight: number; paddingRight: number } | null {
  if (!(inset > 0)) return null;
  const b = base ?? {};
  return {
    marginRight: side(num(b.marginRight), num(b.marginHorizontal), num(b.margin)) - inset,
    paddingRight: side(num(b.paddingRight), num(b.paddingHorizontal), num(b.padding)) + inset,
  };
}

/** A scroll view's content padding when its frame runs `inset` further right: the same plus `inset`. */
export function scrollPadRight(inset: number, base: BleedBase | undefined): number | null {
  if (!(inset > 0)) return null;
  const b = base ?? {};
  return side(num(b.paddingRight), num(b.paddingHorizontal), num(b.padding)) + inset;
}

/**
 * Ruling 495 (owner 02-12-2026, the Duo folded): a side inset on a portrait window is the status
 * column (clock and camera at the top right), not a notch down the side. Content keeps clear of it
 * (backgrounds still reach the edge); the bottom tab bar, below the column, spans the full width.
 * A phone in portrait has no side inset, so it is unchanged.
 */
/** How far down the folded Duo's status column reaches (pt, measured 02-12-2026, with margin). */
export const STATUS_COLUMN_CLEAR = 160;

/**
 * Ruling 498: the Duo's clock and Wi-Fi sit at the top right, folded (portrait) and open (a tall
 * landscape window); a landscape phone's side inset is its notch, mid-height, with no clock.
 */
export const statusCorner = (width: number, height: number, right: number): boolean =>
  right > 0 && (height > width || height >= 600);

export const statusColumn = (width: number, height: number, right: number): boolean =>
  right > 0 && height > width;
