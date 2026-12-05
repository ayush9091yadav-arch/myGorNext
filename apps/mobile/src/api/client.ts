import { z } from 'zod';
import Constants from 'expo-constants';
import {
  APP_UPGRADE_REQUIRED,
  APP_VERSION_HEADER,
  ApiErrorBody,
  CSRF_HEADER,
  PREFETCH_HEADER,
} from '@mygronext/shared';
import { tokenStore } from '../auth/token-store';

/** React Native sets the global __DEV__ in development builds only. */
export const isDev = (): boolean => (globalThis as { __DEV__?: unknown }).__DEV__ === true;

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

/**
 * The app's own version (app.config.ts `version`), sent as X-App-Version on every request so the
 * API can refuse a build older than MIN_APP_VERSION (Ruling 225).
 */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

/** The headers every request of the app carries, also the photo requests (Ruling 133). */
export const appHeaders = (): Record<string, string> => ({ [APP_VERSION_HEADER]: APP_VERSION });
/** The portal's origin: the Turnstile token page and the web-only pages live there. */
export const PORTAL_ORIGIN = new URL(BASE).origin;

/**
 * The absolute URL of an API path, for requests the client does not make itself (a catalogue
 * photo's image request carries the bearer header; see shop/ui.tsx).
 */
export function apiUrl(path: string): string {
  assertApiPath(path);
  return `${BASE}${path}`;
}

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
    readonly details?: { triesLeft?: number; retryAfterSeconds?: number; asOf?: string },
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
}

let onUnauthenticated: (() => void) | null = null;

/** Register the hook called once for every 401 response (pass null to clear). */
export function setOnUnauthenticated(fn: (() => void) | null): void {
  onUnauthenticated = fn;
}

let onUpgradeRequired: (() => void) | null = null;

/** Register the hook called when the API says this app is too old (426, Ruling 226). */
export function setOnUpgradeRequired(fn: (() => void) | null): void {
  onUpgradeRequired = fn;
}

let onNetwork: ((reached: boolean) => void) | null = null;

/**
 * Ruling 396: told after every call whether the server was reached (any answer) or not (no
 * connection), so the offline bar and "Place order" follow the real connection.
 */
export function setOnNetwork(fn: ((reached: boolean) => void) | null): void {
  onNetwork = fn;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * A 401: the session is over on this phone (the trusted-device token stays). A firm switch
 * rotates the bearer, so a late 401 for the old one (a call sent just before the switch) says
 * nothing about the session now in the store and must not end it.
 */
async function unauthenticated(sent: string | null): Promise<void> {
  const now = await tokenStore.getSession();
  if (sent && now && now !== sent) return;
  await tokenStore.clear().catch(() => undefined);
  onUnauthenticated?.();
}

/**
 * One /v1 call with bearer transport: `Authorization: Bearer <sid>` when signed in, never
 * cookies, and `X-Portal-CSRF: 1` on every non-GET (the API asks it of every client).
 * `extra` adds the login headers (X-Login-Flow, X-Device-Token). Any 401 ends the session on
 * this phone (the trusted-device token stays) and calls the hook. Error codes match the web.
 */
export async function request<T>(
  method: Method,
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  extra?: Record<string, string>,
): Promise<T> {
  const r = await exchange(method, path, schema, body, extra);
  if ('notModified' in r) throw new ApiError('http_304', 304);
  return r.value;
}

/** A conditional GET's answer: the server's 304, or the body with its ETag. */
export type Conditional<T> = { notModified: true } | { value: T; etag?: string };

/**
 * GET with `If-None-Match` from the app's own cache (Ruling 396): a 304 means the copy held is
 * still right. Errors as `request`.
 */
export const apiGetConditional = <T>(
  path: string,
  schema: z.ZodType<T>,
  etag?: string,
  /** Review P0 point 62: a look-ahead, counted in the API's own small bucket. */
  opts: { prefetch?: boolean } = {},
): Promise<Conditional<T>> =>
  exchange('GET', path, schema, undefined, {
    ...(etag === undefined ? {} : { 'if-none-match': etag }),
    ...(opts.prefetch === true ? { [PREFETCH_HEADER]: '1' } : {}),
  });

async function exchange<T>(
  method: Method,
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  extra?: Record<string, string>,
): Promise<Conditional<T>> {
  assertApiPath(path);
  const headers = new Headers({ accept: 'application/json', ...extra, ...appHeaders() });
  const sid = await tokenStore.getSession();
  if (sid) headers.set('authorization', `Bearer ${sid}`);
  const init: RequestInit = { method, headers, credentials: 'omit' };
  if (method !== 'GET') headers.set(CSRF_HEADER, '1');
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    headers.set('content-type', 'application/json');
    init.body = JSON.stringify(body ?? {});
  }

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch {
    onNetwork?.(false);
    throw new ApiError('network', 0);
  }
  onNetwork?.(true);
  if (res.status === 304 && headers.has('if-none-match')) return { notModified: true };

  const payload: unknown = await res.json().catch(() => undefined);

  if (!res.ok) {
    if (res.status === 401) await unauthenticated(sid);
    const env = ApiErrorBody.safeParse(payload);
    if (res.status === 426 && env.success && env.data.error.code === APP_UPGRADE_REQUIRED)
      onUpgradeRequired?.();
    if (env.success) {
      const { code, message, requestId, details } = env.data.error;
      throw new ApiError(code, res.status, requestId, message, details);
    }
    throw new ApiError(`http_${res.status}`, res.status);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ApiError('bad_response', res.status);
  const etag = res.headers.get('etag');
  return etag ? { value: parsed.data, etag } : { value: parsed.data };
}

/**
 * Security review L5: end one session on the server with its own bearer, outside the signed-in
 * state (a log out done offline). 'done' when the server ended it or it was already gone (any
 * 4xx); 'retry' on a network error or a 5xx. Never touches the session now in the store.
 */
export async function revokeBearer(token: string): Promise<'done' | 'retry'> {
  const headers = new Headers({
    accept: 'application/json',
    authorization: `Bearer ${token}`,
    [CSRF_HEADER]: '1',
    'content-type': 'application/json',
    ...appHeaders(),
  });
  try {
    const res = await fetch(`${BASE}/auth/logout`, {
      method: 'POST',
      headers,
      body: '{}',
      credentials: 'omit',
    });
    return res.status >= 500 ? 'retry' : 'done';
  } catch {
    return 'retry';
  }
}

export const apiGet = <T>(path: string, schema: z.ZodType<T>): Promise<T> =>
  request('GET', path, schema);

export const apiPost = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('POST', path, schema, body);

export const apiPut = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('PUT', path, schema, body);

export const apiPatch = <T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> =>
  request('PATCH', path, schema, body);

/** DELETE answers 204 with no body. */
export const apiDelete = async (path: string): Promise<void> => {
  await request('DELETE', path, z.unknown());
};

export type BytesResult =
  { ok: true; bytes: Uint8Array; fileName: string | null } | { ok: false; status: number };

/** The file name from `content-disposition: attachment; filename="x.pdf"`, if plain. */
export function dispositionName(header: string | null): string | null {
  const m = header ? /filename="([^"/\\]+)"/i.exec(header) : null;
  return m?.[1] ?? null;
}

/**
 * GET a file (a PDF) with the bearer, as `request` does for JSON: never cookies; a 401 ends the
 * session on this phone and calls the hook. A network error is status 0.
 */
export async function requestBytes(path: string, accept: string): Promise<BytesResult> {
  assertApiPath(path);
  const headers = new Headers({ accept, ...appHeaders() });
  const sid = await tokenStore.getSession();
  if (sid) headers.set('authorization', `Bearer ${sid}`);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: 'GET', headers, credentials: 'omit' });
  } catch {
    return { ok: false, status: 0 };
  }
  if (res.status === 401) await unauthenticated(sid);
  if (res.status === 426) onUpgradeRequired?.();
  if (!res.ok) return { ok: false, status: res.status };
  try {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { ok: true, bytes, fileName: dispositionName(res.headers.get('content-disposition')) };
  } catch {
    return { ok: false, status: 0 };
  }
}
