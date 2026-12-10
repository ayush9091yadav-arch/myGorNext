/**
 * Ruling 388: the navigation motion, as pure functions (no React Native here, so the rules are
 * tested in node). The screens keep their own state; `StackView` reads the keys of the layers it
 * is given and works out from them whether a screen was pushed or popped.
 */

/** A push slides the new screen in from the right; a pop reverses it. */
export type StackChange = 'push' | 'pop' | 'replace' | 'none';

/** What changed between two renders of a stack, from the layer keys (bottom first). */
export function stackChange(prev: readonly string[], next: readonly string[]): StackChange {
  if (prev.length === next.length && prev.every((k, i) => k === next[i])) return 'none';
  const prefix = (a: readonly string[], b: readonly string[]) => a.every((k, i) => k === b[i]);
  if (next.length > prev.length && prefix(prev, next)) return 'push';
  if (next.length < prev.length && next.length > 0 && prefix(next, prev)) return 'pop';
  // Only the top screen changed (Documents to Outstanding, the review to "Order sent"): forward.
  if (next.length === prev.length && next.length > 1 && prefix(next.slice(0, -1), prev))
    return 'push';
  // A tab reset or a different screen in place: swapped at once, never animated as a push.
  return 'replace';
}

/** A route stack (the Shop tab's, the orders'): push on top. */
export function pushRoute<T>(stack: readonly T[], r: T): T[] {
  return [...stack, r];
}

/** Back: the stack without its top, or null on the root (Back is blocked there). */
export function popRoute<T>(stack: readonly T[]): T[] | null {
  return stack.length > 1 ? stack.slice(0, -1) : null;
}

/** May the person go back from this stack (a swipe or Back)? Never on a root screen. */
export function canGoBack(depth: number, enabled = true): boolean {
  return enabled && depth > 1;
}

/** The left edge (pt) a back swipe must start in, so rails and photo galleries keep the drag. */
export const EDGE = 24;
/** Past this share of the width a released swipe completes the back. */
export const BACK_SHARE = 0.35;
/** A flick at least this fast (pt per ms, as PanResponder's vx) completes it whatever the distance. */
export const FLICK = 0.5;
/** Pixels moved before a drag counts as a swipe (a tap at the edge stays a tap). */
export const SLOP = 10;

/** Does this drag start a back swipe? Only from the left edge, and clearly sideways. */
export function startsBackSwipe(x0: number, dx: number, dy: number, edge = EDGE): boolean {
  return x0 <= edge && dx > SLOP && Math.abs(dx) > Math.abs(dy) * 1.5;
}

/**
 * Ruling 412: the touch a back swipe is judged on, in page coordinates, tracked by StackView from
 * its start. PanResponder's `x0` cannot be used for this: it is 0 until a responder is granted, so
 * the edge rule never applied.
 */
export interface EdgeTouch {
  x0: number;
  y0: number;
  x: number;
  y: number;
}

/** A touch starts: tracked for one finger only (a pinch or a second finger is never a swipe). */
export function startTouch(touches: number, x: number, y: number): EdgeTouch | null {
  return touches === 1 ? { x0: x, y0: y, x, y } : null;
}

/** The finger moved. */
export function moveTouch(t: EdgeTouch | null, x: number, y: number): EdgeTouch | null {
  return t ? { ...t, x, y } : null;
}

/** On a move: the back swipe starts (from the left edge, clearly sideways, past the slop). */
export function claimOnMove(t: EdgeTouch | null, edge = EDGE): boolean {
  return t !== null && startsBackSwipe(t.x0, t.x - t.x0, t.y - t.y0, edge);
}

/**
 * On a scroll while touched (Ruling 449, was Ruling 412's "going right" test): a touch that started
 * in the left edge is held by the stack whatever its direction. iOS starts to scroll the document
 * as soon as the thumb moves a little up or down, and React Native's ScrollView, once it holds the
 * touch and has scrolled, never gives it back; Ruling 412 claimed only a drag already going right
 * at that first scroll, so a thumb that curved up or down first lost the swipe (owner 26-11-2026:
 * "back not working via gestures when I am in invoice, GR"). Holding the touch does not stop the
 * native scroll; the screen moves only once `swipeIntent` says the drag is a back swipe.
 */
export function claimOnScroll(t: EdgeTouch | null, edge = EDGE): boolean {
  return t !== null && t.x0 <= edge;
}

/** Past this many points up or down (more than sideways), an edge touch is a scroll for good. */
export const SCROLL_LATCH = 30;

/** What a touch the stack holds is: a back swipe, a scroll (never a back), or not known yet. */
export type SwipeIntent = 'back' | 'scroll' | 'pending';

/**
 * Ruling 449: the stack holds an edge touch from its first scroll; the screen follows the finger
 * only once the drag is clearly sideways to the right (the same rule as `claimOnMove`). A drag
 * that went clearly up or down, or to the left, is a scroll and stays one; the ScrollView under it
 * kept scrolling all along.
 */
export function swipeIntent(t: EdgeTouch | null, edge = EDGE): SwipeIntent {
  if (t === null || t.x0 > edge) return 'scroll';
  const dx = t.x - t.x0;
  const dy = t.y - t.y0;
  if (startsBackSwipe(t.x0, dx, dy, edge)) return 'back';
  if (dx < -SLOP) return 'scroll';
  if (Math.abs(dy) > SCROLL_LATCH && Math.abs(dy) >= Math.abs(dx)) return 'scroll';
  return 'pending';
}

/** Where the screen is during a swipe: 0 in place, 1 fully off to the right. */
export function swipeProgress(dx: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, dx / width));
}

/**
 * On release: back when dragged past 35% of the width or flicked right; a flick left, or a short
 * slow drag, snaps the screen back.
 */
export function shouldCompleteBack(dx: number, vx: number, width: number): boolean {
  if (width <= 0 || dx <= 0) return false;
  if (vx >= FLICK) return true;
  if (vx <= -FLICK) return false;
  return dx >= BACK_SHARE * width;
}

export interface Transition {
  /** 'slide': in from the right with the screen under it shifting left; 'none': an instant swap. */
  kind: 'slide' | 'none';
  duration: number;
  /** How far (share of the width) the screen underneath shifts left. */
  parallax: number;
  /** The dim over the screen underneath at full cover. */
  dim: number;
}

/** iOS 280 ms; Android the same slide, a little quicker (250 ms). */
export const SLIDE_MS = { ios: 280, android: 250 } as const;
/** A bottom tab change: a quick fade in, never a slide (Amazon does not slide tabs). */
export const TAB_FADE_MS = 120;

/** The push and pop motion: none at all with Reduce Motion on. */
export function transitionFor(reduceMotion: boolean, os: string): Transition {
  if (reduceMotion) return { kind: 'none', duration: 0, parallax: 0, dim: 0 };
  return {
    kind: 'slide',
    duration: os === 'android' ? SLIDE_MS.android : SLIDE_MS.ios,
    parallax: 0.3,
    dim: 0.12,
  };
}

/** The tab fade: none with Reduce Motion on. */
export function tabFadeFor(reduceMotion: boolean): number {
  return reduceMotion ? 0 : TAB_FADE_MS;
}

/**
 * The back registry: each StackView registers with the one around it, but only from that one's
 * top screen, so the deepest visible stack that can go back is found first (a swipe or Android
 * Back closes a document before the page under it).
 */
export interface BackEntry {
  canBack(): boolean;
  back(): void;
  children: Set<BackEntry>;
}

export function deepestBack(children: Set<BackEntry>): BackEntry | null {
  for (const c of children) {
    const inner = deepestBack(c.children);
    if (inner) return inner;
    if (c.canBack()) return c;
  }
  return null;
}
