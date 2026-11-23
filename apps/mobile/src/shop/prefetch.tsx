import { PREFETCH_MAX, ProductResponse, productPath } from '@mygronext/shared';
import { prefetchQuery } from '../account/useAccountQuery';
import { queryCache } from '../offline/cache';

/**
 * Ruling 396: a list's or rail's first cards have their product page fetched ahead, so opening
 * one is instant. At most PREFETCH_MAX fetches at a time over the whole app (a screen of rails
 * does not fetch twenty pages); a page held fresh is not fetched again. The app cannot cheaply
 * tell Wi-Fi from mobile data without a new dependency, so the network counts as unknown; the
 * cap keeps it small either way.
 */
const WINDOW_MS = 5_000;
const FRESH_MS = 60_000;
let recent: number[] = [];

export function prefetchProduct(id: string): void {
  const key = productPath(id);
  const held = queryCache.peek(key);
  if (held && !queryCache.isStale(key) && Date.now() - held.fetchedAt < FRESH_MS) return;
  const now = Date.now();
  recent = recent.filter((t) => now - t < WINDOW_MS);
  if (recent.length >= PREFETCH_MAX) return;
  recent.push(now);
  prefetchQuery(key, ProductResponse);
}

/**
 * Renders nothing; fetches the first few products ahead just after they show. Hook-free (the
 * screens are read as plain element trees in the tests), so the fetch is put after the render.
 */
export function PrefetchFirst({ ids }: { ids: readonly string[] }) {
  const first = ids.slice(0, PREFETCH_MAX);
  if (first.length > 0)
    setTimeout(() => {
      for (const id of first) prefetchProduct(id);
    }, 0);
  return null;
}
