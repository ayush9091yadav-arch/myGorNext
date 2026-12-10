import { useEffect, useState } from 'react';
import { showAllWaitsForScroll } from '@mygronext/shared';

/**
 * "Show all" of a product list: after one tap it fetches page after page (`load` fetches one and
 * says whether it worked). A very long rest waits for the scroll: the next page only when
 * `sentinelRef`'s element is near the screen. A failed page stops it (the button asks again);
 * a new list (`resetKey`) or the end of the list switches it off.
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
  const [node, setNode] = useState<HTMLElement | null>(null);
  const waits = showAllWaitsForScroll(remaining);

  useEffect(() => setAll(false), [resetKey]);
  useEffect(() => {
    if (next === null) setAll(false);
  }, [next]);

  useEffect(() => {
    if (!all || !waits || node === null) return setNear(false);
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const io = new IntersectionObserver((es) => setNear(es.some((e) => e.isIntersecting)), {
      rootMargin: '800px 0px',
    });
    io.observe(node);
    return () => io.disconnect();
  }, [all, waits, node]);

  useEffect(() => {
    if (!all || next === null || busy) return;
    if (waits && !near) return;
    void load().then((ok) => {
      if (!ok) setAll(false);
    });
  }, [all, next, busy, waits, near, load]);

  return {
    /** Tap on "Show all". */
    start: () => setAll(true),
    /** Put on a 1 px element after the list: a long rest loads as it nears the screen. */
    sentinelRef: setNode,
    /** A long rest is loading by scroll: the sentinel is wanted. */
    sentinel: all && waits && next !== null,
  };
}
