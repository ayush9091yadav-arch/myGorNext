import { z } from 'zod';
import Constants from 'expo-constants';
import { ApiErrorBody } from '@mygronext/shared';

/** React Native sets the global __DEV__ in development builds only. */
const isDev = (): boolean => (globalThis as { __DEV__?: unknown }).__DEV__ === true;

function resolveBase(raw: unknown): string {
  let url: URL;
  try {
    url = new URL(typeof raw === 'string' ? raw : '');
  } catch {
    throw new Error('extra.apiBaseUrl must be an absolute http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('extra.apiBaseUrl must be an absolute http(s) URL');
  }
  // Plain http is for a local dev server only; every other build talks https.
  if (url.protocol === 'http:' && !isDev()) {
    throw new Error('extra.apiBaseUrl must use https outside development');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}/v1`;
}

const BASE = resolveBase(Constants.expoConfig?.extra?.['apiBaseUrl']);

/** Programmer-error guard: paths are fixed strings in code, never user input. */
function assertApiPath(path: string): void {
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

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly requestId?: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
}

/**
 * GET a /v1 path and validate the response. No credentials are attached yet:
 * token transport arrives with plan 2. Error codes match the web client.
 */
export async function apiGet<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  assertApiPath(path);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: 'GET', headers: { accept: 'application/json' } });
  } catch {
    throw new ApiError('network', 0);
  }

  const payload: unknown = await res.json().catch(() => undefined);

  if (!res.ok) {
    const env = ApiErrorBody.safeParse(payload);
    if (env.success) {
      const { code, message, requestId } = env.data.error;
      throw new ApiError(code, res.status, requestId, message);
    }
    throw new ApiError(`http_${res.status}`, res.status);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ApiError('bad_response', res.status);
  return parsed.data;
}
