import { useCallback, useEffect, useReducer, useState } from 'react';
import type { z } from 'zod';
import {
  CacheClearedError,
  QueryCache,
  busyWait,
  deliveryDraft,
  type CacheEntry,
  type Fetcher,
} from '@mygronext/shared';
import { ApiError, apiGetConditional } from '../api/client';
import { useMe } from '../session';
import { usage } from '../usage';

/** `off`: the read was not asked for (the role may not see it). */
export type AccountQueryState =
  'off' | 'loading' | 'ok' | 'not_synced' | 'stale' | 'not_found' | 'error';

export interface AccountQuery<T> {
  state: AccountQueryState;
  data?: T;
  /** ISO time the figures were last synced: with `ok`, and with `stale` when the server says. */
  asOf?: string;
  /** With `error`: the API's error code when it sent one (a page may act on a known one). */
  code?: string;
  /** Load again. */
  retry(): void;
}

/** A copy older than this is dropped, not shown (Ruling 396: half an hour, was 5 minutes). */
export const CACHE_TTL_MS = 30 * 60_000;
/**
 * Review 09-12 (web M4): one page open asks each read once. The shell keeps the page in the
 * hash, so a new hash is a new page open (Ruling 83: every page open asks the server again);
 * within one, a part that mounts later (Home's hero, its rails and every Wish List heart read
 * `/wishlist`) uses the answer already asked for. An invalidated read or a retry always asks.
 */
let page = { hash: '', epoch: 0 };
function pageEpoch(): number {
  const hash = typeof window === 'undefined' ? '' : window.location.hash;
  if (page.epoch === 0 || hash !== page.hash) page = { hash, epoch: page.epoch + 1 };
  return page.epoch;
}
/** The page open in which each read was last asked for. */
const askedIn = new Map<string, number>();
/** Figures synced longer ago than this are never shown (Ruling 78; the API answers 503). */
const STALE_MS = 24 * 60 * 60_000;

/**
 * Ruling 396: the shared stale-while-revalidate cache (@mygronext/shared query-cache), in
 * memory only on the web: never browser storage, never the browser's HTTP disk cache (reads
 * go with `cache: 'no-store'` and the ETag held here). A page shows the copy at once and
 * always asks the server again (Ruling 83); a 304 keeps the copy. Two pages asking for the
 * same read at once share one request. The shell clears it on firm switch and on log out.
 */
export const queryCache = new QueryCache({
  isNetworkError: (e) => e instanceof ApiError && e.code === 'network',
  maxEntries: 300,
});
/** Which firm each copy belongs to: another firm's copy is never shown (a second guard). */
const firmOf = new Map<string, string>();

/** Other in-memory per-firm state that must go with the cache (registered once per module). */
const onClear = new Set<() => void>();
export function onAccountCacheClear(fn: () => void): void {
  onClear.add(fn);
}

export function clearAccountCache(): void {
  firmOf.clear();
  askedIn.clear();
  // Ruling 398: unsent usage events belong to this firm's session; they go too.
  usage.wipe();
  // Ruling 402: the delivery choice (memory only) is this session's too.
  deliveryDraft.clear();
  void queryCache.clear();
  for (const fn of onClear) fn();
}

/** This firm's copy of a read, whatever its age (a render snapshot: the same object until it changes). */
function held<T>(path: string, firmId: string): CacheEntry<{ data: T; asOf: string }> | undefined {
  const hit = queryCache.peek<{ data: T; asOf: string }>(path);
  return hit && firmOf.get(path) === firmId ? hit : undefined;
}

/** A copy received before this page opened may be shown only while young enough. */
function young(hit: CacheEntry<{ asOf: string }>): boolean {
  const now = Date.now();
  const synced = hit.asOf === undefined ? now : new Date(hit.asOf).getTime();
  return now - hit.fetchedAt <= CACHE_TTL_MS && now - synced <= STALE_MS;
}

/** The read's copy for this firm when still usable, else undefined. */
function usable<T>(
  path: string,
  firmId: string,
): CacheEntry<{ data: T; asOf: string }> | undefined {
  const hit = held<T>(path, firmId);
  return hit && young(hit) ? hit : undefined;
}

/**
 * A fresh in-memory copy of a read, if one is held for this firm; never asks the server. For
 * labels only (the product list names its group from the catalogue home it may already hold).
 */
export function peekAccountCache<T>(path: string, firmId: string): T | undefined {
  return usable<T>(path, firmId)?.data.data;
}

/**
 * Keep a server's answer to a change as this firm's copy of the read (Ruling 400: the Wish List
 * answers the whole list after an add or a remove), so every page showing it updates at once.
 */
export function keepAccountCopy<T>(path: string, firmId: string, value: { data: T; asOf: string }) {
  firmOf.set(path, firmId);
  queryCache.set(path, { data: value, asOf: value.asOf });
}

/** The fetcher for an account read (`{ data, asOf }`): a conditional GET with the ETag held. */
function fetcherFor<T>(
  path: string,
  schema: z.ZodType<{ data: T; asOf: string }>,
  firmId: string,
  prefetch = false,
): Fetcher<{ data: T; asOf: string }> {
  return async (held) => {
    const r = await apiGetConditional(
      path,
      schema,
      held && firmOf.get(path) === firmId ? held.etag : undefined,
      { prefetch },
    );
    firmOf.set(path, firmId);
    if ('notModified' in r) return { notModified: true };
    return { data: r.value, asOf: r.value.asOf, ...(r.etag ? { etag: r.etag } : {}) };
  };
}

/**
 * Fetch a read ahead (a product page a card is hovered over), unless a fresh copy is held.
 * Errors are ignored; nothing is shown.
 */
export function prefetchAccount<T>(
  path: string,
  schema: z.ZodType<{ data: T; asOf: string }>,
  firmId: string,
): void {
  if (firmOf.has(path) && firmOf.get(path) !== firmId) return;
  queryCache.prefetch(path, fetcherFor(path, schema, firmId, true));
}

type Settled<T> = Omit<AccountQuery<T>, 'retry'>;
type Failed<T> = Settled<T> & { path: string };

/**
 * GET an account read (`{ data, asOf }`) and map the portal's sync errors to page states.
 * A fresh in-memory copy is shown at once; the server is asked again on every page open (once
 * per page open) and whenever the read is invalidated (a cart change, an order placed …).
 */
export function useAccountQuery<T>(
  path: string | null,
  schema: z.ZodType<{ data: T; asOf: string }>,
): AccountQuery<T> {
  const firmId = useMe().firm.id;
  // Re-render when this read's copy changes or is invalidated (subscribed before it is asked).
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (path === null ? undefined : queryCache.subscribe(path, changed)), [path]);
  const hit = path === null ? undefined : held<T>(path, firmId);
  const stale = path === null ? false : queryCache.isStale(path);
  // An answer that came while this page is open is always shown; an older copy only if young.
  const [openedAt] = useState(() => Date.now());
  const entry = hit && (hit.fetchedAt >= openedAt || young(hit)) ? hit : undefined;
  const [failed, setFailed] = useState<Failed<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Review P0 point 62: the one quiet retry after a 429, per read (a new path may retry again).
  const [busyRetried, setBusyRetried] = useState<string | null>(null);

  useEffect(() => {
    if (stale) retry();
  }, [stale, retry]);

  useEffect(() => {
    if (path === null) return;
    let live = true;
    let busyTimer: ReturnType<typeof setTimeout> | undefined;
    setFailed((f) => (f?.path === path ? f : null));
    const epoch = pageEpoch();
    if (
      attempt === 0 &&
      askedIn.get(path) === epoch &&
      usable<T>(path, firmId) !== undefined &&
      !queryCache.isStale(path)
    )
      return;
    askedIn.set(path, epoch);
    const hadCopy = usable<T>(path, firmId) !== undefined;
    queryCache.fetch(path, fetcherFor(path, schema, firmId)).then(
      () => {
        if (!live) return;
        setFailed(null);
        setBusyRetried(null);
      },
      (err: unknown) => {
        if (!live || err instanceof CacheClearedError) return;
        const fail = (s: Settled<T>) => setFailed({ ...s, path });
        // Review P0 point 62: refused as busy (429): wait the stated seconds and ask once more
        // before showing anything (the page stays as it is meanwhile).
        if (err instanceof ApiError && err.code === 'rate_limited' && busyRetried !== path) {
          const wait = busyWait(err.details?.retryAfterSeconds) * 1000;
          busyTimer = setTimeout(() => {
            if (!live) return;
            setBusyRetried(path);
            retry();
          }, wait);
          return;
        }
        if (err instanceof ApiError && (err.code === 'not_synced' || err.code === 'data_stale')) {
          queryCache.remove(path);
          if (err.code === 'not_synced') fail({ state: 'not_synced' });
          else fail({ state: 'stale', asOf: err.details?.asOf });
          return;
        }
        // A record that is not there (a catalogue product no longer listed): say so, keep nothing.
        if (err instanceof ApiError && err.code === 'not_found') {
          queryCache.remove(path);
          fail({ state: 'not_found' });
          return;
        }
        // A network or server failure keeps a fresh copy on screen; with none, say so.
        if (!hadCopy && usable<T>(path, firmId) === undefined)
          fail(err instanceof ApiError ? { state: 'error', code: err.code } : { state: 'error' });
      },
    );
    return () => {
      live = false;
      if (busyTimer !== undefined) clearTimeout(busyTimer);
    };
    // busyRetried is read, not watched: setting it goes with a retry, which re-runs this.
  }, [path, schema, firmId, attempt]);

  if (path === null) return { state: 'off', retry };
  if (failed?.path === path && failed.state !== 'error') return { ...stripPath(failed), retry };
  if (entry) return { state: 'ok', data: entry.data.data, asOf: entry.data.asOf, retry };
  if (failed?.path === path) return { ...stripPath(failed), retry };
  return { state: 'loading', retry };
}

function stripPath<T>(f: Failed<T>): Settled<T> {
  const rest: Partial<Failed<T>> = { ...f };
  delete rest.path;
  return rest as Settled<T>;
}
