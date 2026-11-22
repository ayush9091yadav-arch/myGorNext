import { z } from 'zod';
import Constants from 'expo-constants';
import {
  APP_UPGRADE_REQUIRED,
  APP_VERSION_HEADER,
  ApiErrorBody,
  CSRF_HEADER,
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
    throw new ApiError('network', 0);
  }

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
