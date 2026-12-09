import { z } from 'zod';
import { ApiErrorBody, CSRF_HEADER, PREFETCH_HEADER, SESSION_ROTATED } from '@mygronext/shared';

const BASE = '/v1';

export const API_BASE = BASE;

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly requestId?: string,
    message?: string,
    /** From the error envelope, e.g. `triesLeft` after a wrong code. */
    readonly details?: { triesLeft?: number; retryAfterSeconds?: number; asOf?: string },
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
}

/** Programmer-error guard: paths are fixed strings in code, never user input. */
export function assertApiPath(path: string): void {
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('://') ||
    path.includes('\\') ||
    path.split(/[/?#]/).includes('..')
  ) {
    throw new Error(`Invalid API path: ${path}`);
  }
}

let onUnauthenticated: ((code?: string) => void) | null = null;

/**
 * Register the hook called once for every 401 response (pass null to clear), with the 401's code
 * (review 09-12 L2: `role_changed` / `store_blocked` say why on the sign-in screen).
 */
export function setOnUnauthenticated(fn: ((code?: string) => void) | null): void {
  onUnauthenticated = fn;
}

/** For callers that fetch outside `request` (file downloads): report a 401 the same way. */
export function notifyUnauthenticated(): void {
  onUnauthenticated?.();
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
): Promise<T> {
  assertApiPath(path);
  const headers = new Headers({ accept: 'application/json' });
  const init: RequestInit = { method, credentials: 'include', headers };
  if (method !== 'GET') headers.set(CSRF_HEADER, '1');
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    headers.set('content-type', 'application/json');
    init.body = JSON.stringify(body ?? {});
  }

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new ApiError('network', 0);
  }

  const payload: unknown = await res.json().catch(() => undefined);

  if (!res.ok) {
    const env = ApiErrorBody.safeParse(payload);
    // Ruling 543: `session_rotated` is a late answer to a request that left with the cookie a
    // store switch has just replaced. The browser already holds the new cookie: not signed out.
    if (res.status === 401 && !(env.success && env.data.error.code === SESSION_ROTATED))
      onUnauthenticated?.(env.success ? env.data.error.code : undefined);
    if (env.success) {
      const { code, message, requestId, details } = env.data.error;
      throw new ApiError(code, res.status, requestId, message, details);
    }
    throw new ApiError(`http_${res.status}`, res.status);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ApiError('bad_response', res.status);
  return parsed.data;
}

export const apiGet = <T>(path: string, schema: z.ZodType<T>): Promise<T> =>
  request('GET', path, schema);

/** A conditional GET's answer: the server's 304, or the body with its ETag. */
export type Conditional<T> = { notModified: true } | { value: T; etag?: string };

/**
 * GET with `If-None-Match` from the in-memory cache (Ruling 396). `cache: 'no-store'` keeps the
 * browser's own HTTP cache out of it: nothing read through here is written to the disk cache,
 * and a 304 comes back to us as a 304 (the copy is ours, in memory). Errors as `apiGet`.
 */
export async function apiGetConditional<T>(
  path: string,
  schema: z.ZodType<T>,
  etag?: string,
  /** Review P0 point 62: a look-ahead, counted in the API's own small bucket. */
  opts: { prefetch?: boolean } = {},
): Promise<Conditional<T>> {
  assertApiPath(path);
  const headers = new Headers({ accept: 'application/json' });
  if (etag !== undefined) headers.set('if-none-match', etag);
  if (opts.prefetch === true) headers.set(PREFETCH_HEADER, '1');
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: 'GET',
      credentials: 'include',
      headers,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('network', 0);
  }
  if (res.status === 304) return { notModified: true };
  const payload: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ApiErrorBody.safeParse(payload);
    // Ruling 543: `session_rotated` is a late answer to a request that left with the cookie a
    // store switch has just replaced. The browser already holds the new cookie: not signed out.
    if (res.status === 401 && !(env.success && env.data.error.code === SESSION_ROTATED))
      onUnauthenticated?.(env.success ? env.data.error.code : undefined);
    if (env.success) {
      const { code, message, requestId, details } = env.data.error;
      throw new ApiError(code, res.status, requestId, message, details);
    }
    throw new ApiError(`http_${res.status}`, res.status);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ApiError('bad_response', res.status);
  const tag = res.headers.get('etag');
  return tag ? { value: parsed.data, etag: tag } : { value: parsed.data };
}

export const apiPost = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('POST', path, schema, body);

export const apiPut = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('PUT', path, schema, body);

export const apiPatch = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('PATCH', path, schema, body);

/** A DELETE that answers a body (plan 13: removing a cart line answers the cart). */
export const apiDeleteFor = <T>(path: string, schema: z.ZodType<T>): Promise<T> =>
  request('DELETE', path, schema);

/** DELETE answers 204 with no body. */
export const apiDelete = async (path: string): Promise<void> => {
  await request('DELETE', path, z.unknown());
};
