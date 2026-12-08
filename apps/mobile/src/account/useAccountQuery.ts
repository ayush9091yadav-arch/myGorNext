import { useCallback, useEffect, useReducer, useState } from 'react';
import type { z } from 'zod';
import { CacheClearedError, busyWait, type CacheEntry, type Fetcher } from '@mygronext/shared';
import { ApiError, apiGetConditional } from '../api/client';
import { queryCache } from '../offline/cache';
import { gatePath } from '../brand/brandView';

/** `off`: the read was not asked for (the role may not see it). */
export type AccountQueryState =
  'off' | 'loading' | 'ok' | 'not_synced' | 'stale' | 'not_found' | 'error';

export interface AccountQuery<T> {
  state: AccountQueryState;
  data?: T;
  /** When the figures were last synced: with `ok`, and with `stale` when the server says. */
  asOf?: string;
  /** The API's error code when `state` is 'error' (e.g. price_sort_unavailable). */
  code?: string;
  retry(): void;
}

type Settled<T> = Omit<AccountQuery<T>, 'retry'>;
type Body<T> = { data: T; asOf: string };

/** data_stale carries when the figures were last synced (`details.asOf`), when the server says. */
export function staleAsOf(err: ApiError): string | undefined {
  const at = err.details?.asOf;
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : undefined;
}

/** Copies already checked against their schema in this run (a saved copy is checked once). */
const checked = new WeakSet<object>();

/** The read's copy when it still fits the schema; a saved copy that does not is dropped. */
function heldCopy<T>(path: string, schema: z.ZodType<Body<T>>): CacheEntry<Body<T>> | undefined {
  const e = queryCache.peek<Body<T>>(path);
  if (e === undefined || checked.has(e)) return e;
  if (schema.safeParse(e.data).success) {
    checked.add(e);
    return e;
  }
  queryCache.remove(path);
  return undefined;
}

/** A conditional GET with the ETag held; a 304 keeps the copy (Ruling 396). */
export function fetcherFor<T>(
  path: string,
  schema: z.ZodType<Body<T>>,
  prefetch = false,
): Fetcher<Body<T>> {
  return async (held) => {
    const r = await apiGetConditional(path, schema, held?.etag, { prefetch });
    if ('notModified' in r) return { notModified: true };
    return { data: r.value, asOf: r.value.asOf, ...(r.etag ? { etag: r.etag } : {}) };
  };
}

/** Fetch a read ahead (a product page a list is likely to open); errors are ignored. */
export function prefetchQuery<T>(path: string, schema: z.ZodType<Body<T>>): void {
  queryCache.prefetch(path, fetcherFor(path, schema, true));
}

type Failed<T> = Settled<T> & { path: string };

/**
 * GET an account or catalogue read (`{ data, asOf }`) through the phone's query cache
 * (Ruling 396, replacing Ruling 43's memory-only rule for these reads): a held copy (from this
 * run, or the encrypted saved copies) shows at once with its as-of time, and the server is asked
 * again every time the screen opens or the read is invalidated. Without a connection the copy
 * stays and the offline bar says so; without a copy the screen says it could not load. The sync
 * errors map to screen states as on the web. Everything is wiped on sign-out, a 401 and a firm
 * switch (session.tsx).
 */
export function useAccountQuery<T>(
  asked: string | null,
  schema: z.ZodType<Body<T>>,
): AccountQuery<T> {
  // Owner 08-12-2026: a brand login never asks a store read (the server would refuse it).
  const path = gatePath(asked);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (path === null ? undefined : queryCache.subscribe(path, changed)), [path]);
  const entry = path === null ? undefined : heldCopy(path, schema);
  const stale = path === null ? false : queryCache.isStale(path);
  const [failed, setFailed] = useState<Failed<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Review P0 point 62: the one quiet retry after a 429, per read.
  const [busyRetried, setBusyRetried] = useState<string | null>(null);

  useEffect(() => {
    if (stale) retry();
  }, [stale, retry]);

  useEffect(() => {
    if (path === null) return;
    let live = true;
    let busyTimer: ReturnType<typeof setTimeout> | undefined;
    setFailed((f) => (f?.path === path ? f : null));
    queryCache.fetch(path, fetcherFor(path, schema)).then(
      () => {
        if (!live) return;
        setFailed(null);
        setBusyRetried(null);
      },
      (err: unknown) => {
        if (!live || err instanceof CacheClearedError) return;
        const fail = (s: Settled<T>) => setFailed({ ...s, path });
        // Review P0 point 62: refused as busy (429): wait the stated seconds and ask once more
        // before showing anything.
        if (err instanceof ApiError && err.code === 'rate_limited' && busyRetried !== path) {
          busyTimer = setTimeout(
            () => {
              if (!live) return;
              setBusyRetried(path);
              retry();
            },
            busyWait(err.details?.retryAfterSeconds) * 1000,
          );
          return;
        }
        if (err instanceof ApiError && err.code === 'not_synced') {
          queryCache.remove(path);
          fail({ state: 'not_synced' });
        } else if (err instanceof ApiError && err.code === 'data_stale') {
          queryCache.remove(path);
          fail({ state: 'stale', asOf: staleAsOf(err) });
        } else if (err instanceof ApiError && err.status === 404) {
          queryCache.remove(path);
          fail({ state: 'not_found' });
        } else fail({ state: 'error', code: err instanceof ApiError ? err.code : undefined });
      },
    );
    return () => {
      live = false;
      if (busyTimer !== undefined) clearTimeout(busyTimer);
    };
    // busyRetried is read, not watched: setting it goes with a retry, which re-runs this.
  }, [path, schema, attempt]);

  if (path === null) return { state: 'off', retry };
  const f = failed?.path === path ? failed : null;
  // A network or server failure keeps the copy on screen (the offline bar says why).
  if (f && f.state !== 'error') return { state: f.state, asOf: f.asOf, retry };
  if (entry) return { state: 'ok', data: entry.data.data, asOf: entry.data.asOf, retry };
  if (f) return { state: 'error', code: f.code, retry };
  return { state: 'loading', retry };
}
