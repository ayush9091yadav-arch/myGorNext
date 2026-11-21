import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';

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

interface Entry {
  firmId: string;
  data: unknown;
  asOf: string;
  /** When this copy was received (ms). */
  fetchedAt: number;
}

/** A copy older than this is dropped, not shown. */
export const CACHE_TTL_MS = 5 * 60_000;
/** Figures synced longer ago than this are never shown (Ruling 78; the API answers 503). */
const STALE_MS = 24 * 60 * 60_000;

/**
 * In-memory only (never browser storage): the last successful account read per path. A page
 * shows it at once while it always asks the server again (Ruling 83). The shell clears it on
 * firm switch and on log out.
 */
const store = new Map<string, Entry>();
/** Bumped by every clear, so a reply that was in flight for the old firm is not kept. */
let generation = 0;

/** Other in-memory per-firm state that must go with the cache (registered once per module). */
const onClear = new Set<() => void>();
export function onAccountCacheClear(fn: () => void): void {
  onClear.add(fn);
}

export function clearAccountCache(): void {
  store.clear();
  generation += 1;
  for (const fn of onClear) fn();
}

/**
 * A fresh in-memory copy of a read, if one is held for this firm; never asks the server. For
 * labels only (the product list names its group from the catalogue home it may already hold).
 */
export function peekAccountCache<T>(path: string, firmId: string): T | undefined {
  const hit = store.get(path);
  if (!hit || hit.firmId !== firmId || Date.now() - hit.fetchedAt > CACHE_TTL_MS) return undefined;
  return hit.data as T;
}

type Settled<T> = Omit<AccountQuery<T>, 'retry'>;

function fromCache<T>(path: string, firmId: string): Settled<T> | null {
  const hit = store.get(path);
  // Another firm's copy is never shown (a second guard; the shell clears on switch).
  if (!hit || hit.firmId !== firmId) return null;
  const now = Date.now();
  if (now - hit.fetchedAt > CACHE_TTL_MS || now - new Date(hit.asOf).getTime() > STALE_MS) {
    store.delete(path);
    return null;
  }
  return { state: 'ok', data: hit.data as T, asOf: hit.asOf };
}

/**
 * GET an account read (`{ data, asOf }`) and map the portal's sync errors to page states.
 * A fresh in-memory copy is shown at once; the server is asked again on every page open.
 */
export function useAccountQuery<T>(
  path: string | null,
  schema: z.ZodType<{ data: T; asOf: string }>,
): AccountQuery<T> {
  const firmId = useMe().firm.id;
  const [result, setResult] = useState<Settled<T>>(() =>
    path === null ? { state: 'off' } : (fromCache<T>(path, firmId) ?? { state: 'loading' }),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (path === null) {
      setResult({ state: 'off' });
      return;
    }
    let live = true;
    const gen = generation;
    const hit = fromCache<T>(path, firmId);
    setResult(hit ?? { state: 'loading' });
    apiGet(path, schema).then(
      (r) => {
        if (gen === generation) {
          store.set(path, { firmId, data: r.data, asOf: r.asOf, fetchedAt: Date.now() });
        }
        if (live) setResult({ state: 'ok', data: r.data, asOf: r.asOf });
      },
      (err: unknown) => {
        if (err instanceof ApiError && (err.code === 'not_synced' || err.code === 'data_stale')) {
          if (gen === generation) store.delete(path);
          if (!live) return;
          if (err.code === 'not_synced') setResult({ state: 'not_synced' });
          else setResult({ state: 'stale', asOf: err.details?.asOf });
          return;
        }
        // A record that is not there (a catalogue product no longer listed): say so, keep nothing.
        if (err instanceof ApiError && err.code === 'not_found') {
          if (gen === generation) store.delete(path);
          if (live) setResult({ state: 'not_found' });
          return;
        }
        // A network or server failure keeps a fresh copy on screen; with none, say so.
        if (live && !hit)
          setResult(
            err instanceof ApiError ? { state: 'error', code: err.code } : { state: 'error' },
          );
      },
    );
    return () => {
      live = false;
    };
  }, [path, schema, firmId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...result, retry };
}
