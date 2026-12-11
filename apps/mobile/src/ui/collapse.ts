import { useSyncExternalStore } from 'react';
import { LayoutAnimation, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

/**
 * Native feel (owner 11-12-2026, "like Flipkart"): as Home scrolls down, its header gives way to
 * a compact sticky search (the logo row and the "Ordering for" line fold away); a short scroll up
 * or the top of the page brings them back. The fold is animated by the platform's layout
 * animation (no extra library).
 *
 * `nextCollapsed` is the pure rule: fold after scrolling down `DOWN` pt past `FROM` pt; unfold
 * after scrolling up `UP` pt or near the top (under `TOP` pt).
 */
export const FOLD = { FROM: 120, DOWN: 12, UP: 40, TOP: 60 } as const;

export interface FoldState {
  collapsed: boolean;
  lastY: number;
  /** How far the page has moved in its current direction (+ down, − up). */
  run: number;
}

export function nextCollapsed(s: FoldState, y: number): FoldState {
  const dy = y - s.lastY;
  // a repeated event at the same offset (the web and Android send them) must not end the run
  if (dy === 0) return s;
  const run = Math.sign(dy) === Math.sign(s.run) || s.run === 0 ? s.run + dy : dy;
  let collapsed = s.collapsed;
  if (y < FOLD.TOP) collapsed = false;
  else if (!collapsed && y > FOLD.FROM && run > FOLD.DOWN) collapsed = true;
  else if (collapsed && run < -FOLD.UP) collapsed = false;
  return { collapsed, lastY: y, run };
}

let state: FoldState = { collapsed: false, lastY: 0, run: 0 };
const subs = new Set<() => void>();

function set(next: FoldState): void {
  const flip = next.collapsed !== state.collapsed;
  if (flip) {
    try {
      LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
    } catch {
      // no layout animation (a test): the header just swaps
    }
  }
  state = next;
  if (flip) subs.forEach((f) => f());
}

/** Home's scroller calls this on every scroll event. */
export function onHomeScroll(e: NativeSyntheticEvent<NativeScrollEvent>): void {
  set(nextCollapsed(state, e.nativeEvent.contentOffset.y));
}

/** Unfold (Home left, or a new page). */
export function resetHomeFold(): void {
  set({ collapsed: false, lastY: 0, run: 0 });
}

export function useHomeCollapsed(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state.collapsed,
  );
}
