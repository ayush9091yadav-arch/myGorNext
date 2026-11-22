import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { ApiError, apiGet } from '../api/client';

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

/** data_stale carries when the figures were last synced (`details.asOf`), when the server says. */
export function staleAsOf(err: ApiError): string | undefined {
  const at = err.details?.asOf;
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : undefined;
}

/**
 * GET an account read (`{ data, asOf }`) and map the portal's sync errors to screen states, as
 * the web does. Memory only: nothing is kept on the phone (Ruling 43); the signed-in tree is
 * remounted on every firm switch and sign-out, so nothing carries over.
 */
export function useAccountQuery<T>(
  path: string | null,
  schema: z.ZodType<{ data: T; asOf: string }>,
): AccountQuery<T> {
  const [result, setResult] = useState<Settled<T>>(() =>
    path === null ? { state: 'off' } : { state: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (path === null) {
      setResult({ state: 'off' });
      return;
    }
    let live = true;
    setResult((r) => (r.state === 'ok' ? r : { state: 'loading' }));
    apiGet(path, schema).then(
      (r) => {
        if (live) setResult({ state: 'ok', data: r.data, asOf: r.asOf });
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof ApiError && err.code === 'not_synced')
          setResult({ state: 'not_synced' });
        else if (err instanceof ApiError && err.code === 'data_stale')
          setResult({ state: 'stale', asOf: staleAsOf(err) });
        else if (err instanceof ApiError && err.status === 404) setResult({ state: 'not_found' });
        else setResult({ state: 'error', code: err instanceof ApiError ? err.code : undefined });
      },
    );
    return () => {
      live = false;
    };
  }, [path, schema, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...result, retry };
}
