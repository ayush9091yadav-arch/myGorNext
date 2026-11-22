import { z } from 'zod';
import { ApiErrorBody, CSRF_HEADER } from '@mygronext/shared';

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

let onUnauthenticated: (() => void) | null = null;

/** Register the hook called once for every 401 response (pass null to clear). */
export function setOnUnauthenticated(fn: (() => void) | null): void {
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
    if (res.status === 401) onUnauthenticated?.();
    const env = ApiErrorBody.safeParse(payload);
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
