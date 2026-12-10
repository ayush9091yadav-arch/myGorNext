import { useCallback, useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';

/** What the 1 px view's ref holds (react-native's element, measured on the screen). */
interface Measurable {
  measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
}
import { showAllWaitsForScroll } from '@mygronext/shared';

/** How far below the screen's foot the end of the list may be and the next page still loads. */
const NEAR_PX = 800;
const WATCH_MS = 300;

/**
 * "Show all" of a product list: after one tap it fetches page after page (`load` fetches one and
 * says whether it worked). A very long rest waits for the scroll: the next page only when the
 * `sentinel` view (1 px after the list) is near the screen. A failed page stops it (the button
 * asks again); a new list (`resetKey`) or the end of the list switches it off.
 */
export function useShowAll({
  next,
  remaining,
  busy,
  load,
  resetKey,
}: {
  next: string | null;
  remaining: number;
  busy: boolean;
  load: () => Promise<boolean>;
  resetKey: string;
}) {
  const [all, setAll] = useState(false);
  const [near, setNear] = useState(false);
  const sentinel = useRef<Measurable | null>(null);
  const height = useWindowDimensions().height;
  const waits = showAllWaitsForScroll(remaining);

  useEffect(() => setAll(false), [resetKey]);
  useEffect(() => {
    if (next === null) setAll(false);
  }, [next]);

  // a long rest: look where the 1 px view is, a few times a second (any scroll container)
  useEffect(() => {
    if (!all || !waits || next === null) return setNear(false);
    const look = () => sentinel.current?.measureInWindow((_x, y) => setNear(y < height + NEAR_PX));
    look();
    const id = setInterval(look, WATCH_MS);
    return () => clearInterval(id);
  }, [all, waits, next, height]);

  useEffect(() => {
    if (!all || next === null || busy) return;
    if (waits && !near) return;
    void load().then((ok) => {
      if (!ok) setAll(false);
    });
  }, [all, next, busy, waits, near, load]);

  return {
    start: useCallback(() => setAll(true), []),
    sentinelRef: useCallback((n: Measurable | null) => {
      sentinel.current = n;
    }, []),
    /** A long rest loads by scroll: draw the 1 px view after the list. */
    sentinel: all && waits && next !== null,
  };
}
