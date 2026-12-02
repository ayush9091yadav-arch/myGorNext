import { useEffect, useState } from 'react';
import type { CacheStatus } from '@mygronext/shared';
import { queryCache } from './cache';

/** The connection as the cache last saw it, and the newest saved copy's time (Ruling 396). */
export function useOfflineStatus(): CacheStatus {
  const [s, set] = useState(() => queryCache.getStatus());
  useEffect(() => {
    set(queryCache.getStatus());
    return queryCache.subscribeStatus(() => set(queryCache.getStatus()));
  }, []);
  return s;
}
