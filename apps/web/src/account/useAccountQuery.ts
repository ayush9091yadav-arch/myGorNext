import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { ApiError, apiGet } from '../api/client';
import { useMe } from '../session';

export type AccountQueryState = 'loading' | 'ok' | 'not_synced' | 'stale' | 'error';

export interface AccountQuery<T> {
  state: AccountQueryState;
  data?: T;
  /** ISO time the figures were last synced: with `ok`, and with `stale` when the server says. */
  asOf?: string;
  /** Load again, skipping the in-memory copy. */
  retry(): void;
}

interface Entry {
  firmId: string;
  data: unknown;
  asOf: string;
}

/**
 * In-memory only (never browser storage): successful account reads by path, so moving between
 * pages does not refetch. The shell clears it on firm switch and on log out (Ruling 83).
 */
const store = new Map<string, Entry>();
/** Bumped by every clear, so a reply that was in flight for the old firm is not kept. */
let generation = 0;

export function clearAccountCache(): void {
  store.clear();
  generation += 1;
}

type Settled<T> = Omit<AccountQuery<T>, 'retry'>;

function fromCache<T>(path: string, firmId: string): Settled<T> | null {
  const hit = store.get(path);
  if (!hit || hit.firmId !== firmId) return null;
  return { state: 'ok', data: hit.data as T, asOf: hit.asOf };
}

/** GET an account read (`{ data, asOf }`) and map the portal's sync errors to page states. */
export function useAccountQuery<T>(
  path: string,
  schema: z.ZodType<{ data: T; asOf: string }>,
): AccountQuery<T> {
  const firmId = useMe().firm.id;
  const [result, setResult] = useState<Settled<T>>(
    () => fromCache<T>(path, firmId) ?? { state: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (attempt === 0) {
      const hit = fromCache<T>(path, firmId);
      if (hit) {
        setResult(hit);
        return;
      }
    }
    let live = true;
    const gen = generation;
    setResult({ state: 'loading' });
    apiGet(path, schema).then(
      (r) => {
        if (gen === generation) store.set(path, { firmId, data: r.data, asOf: r.asOf });
        if (live) setResult({ state: 'ok', data: r.data, asOf: r.asOf });
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof ApiError && err.code === 'not_synced')
          setResult({ state: 'not_synced' });
        else if (err instanceof ApiError && err.code === 'data_stale') {
          setResult({ state: 'stale', asOf: err.details?.asOf });
        } else setResult({ state: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [path, schema, firmId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...result, retry };
}
