import { z } from 'zod';
import Constants from 'expo-constants';
import {
  APP_UPGRADE_REQUIRED,
  APP_VERSION_HEADER,
  ApiErrorBody,
  CSRF_HEADER,
  PREFETCH_HEADER,
  SESSION_ROTATED,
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

let onSessionRotated: (() => void) | null = null;

/**
 * Ruling 543: register the hook called when the server says the bearer this phone holds was
 * REPLACED by a firm switch (not ended), and the phone has no newer one: the switch's answer was
 * lost on the way. The session asks the switch again there (pass null to clear).
 */
export function setOnSessionRotated(fn: (() => void) | null): void {
  onSessionRotated = fn;
}

/**
 * Ruling 543: a firm switch that got no clear answer (no connection, a timeout, an answer that
 * could not be read or saved, a 5xx). The server may have replaced the bearer all the same, so
 * the bearer the phone still holds is "in doubt": a 401 for it is not taken as signed out before
 * the switch has been asked again.
 */
let unsure: { sid: string; firmId: string } | null = null;
export function markSwitchUnsure(sid: string | null, firmId: string): void {
  unsure = sid === null ? null : { sid, firmId };
}
export const unsureSwitch = (): { sid: string; firmId: string } | null => unsure;
export function clearUnsureSwitch(): void {
  unsure = null;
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

/**
 * A firm switch replaces the bearer (Ruling 543). The server stops the old bearer the moment it
 * answers the switch, but the new one reaches the secure store a little later (the answer has to
 * travel back and be saved). Any other call that went out with the old bearer in that gap came
 * back 401, and a 401 logs the phone out: the owner was logged out this way on 09-12-2026 (the
 * bell count and the push check, sent as the app came to the front during a switch).
 *
 * So while the bearer is being replaced, every other call WAITS here before it reads the bearer,
 * and a 401 waits here before it is judged. One switch runs at a time. A call that waited and
 * finds another bearer afterwards was made for the old store: it is not sent at all (error
 * `firm_switched`), so nothing asked of the old store ever runs as the new store. A switch that
 * did not happen (refused, no connection) lets the waiting calls go on as they were.
 */
let bearerChange: Promise<void> | null = null;
/** No call waits longer than this for a switch (the switch call itself has no such limit). */
export const BEARER_WAIT_MS = 30_000;
/** The error code of a call dropped because the store was switched while it waited. */
export const FIRM_SWITCHED = 'firm_switched';

async function bearerSettled(): Promise<void> {
  const until = Date.now() + BEARER_WAIT_MS;
  while (bearerChange !== null && Date.now() < until) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<void>((ok) => (timer = setTimeout(ok, until - Date.now())));
    await Promise.race([bearerChange, cap]);
    clearTimeout(timer);
  }
}

/**
 * The bearer for a call that is about to go out. `switched` is true when the call had to wait
 * for a firm switch and the bearer is no longer the one it would have used: the caller drops it.
 */
async function bearerForCall(): Promise<{ sid: string | null; switched: boolean }> {
  if (bearerChange === null) return { sid: await tokenStore.getSession(), switched: false };
  const before = await tokenStore.getSession();
  await bearerSettled();
  const sid = await tokenStore.getSession();
  return { sid, switched: sid !== before };
}

/** The one call allowed out while the bearer is being replaced: the switch itself. */
export type BearerChangeCall = <T>(
  method: Method,
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

/**
 * Run `change`, which replaces the bearer in the secure store (a firm switch). Until it has
 * finished, well or badly, no other call reads the bearer and no 401 is judged. `change` makes
 * its own request with the `call` it is given (any other call from inside would wait for itself).
 */
export async function whileBearerChanges<T>(
  change: (call: BearerChangeCall) => Promise<T>,
): Promise<T> {
  while (bearerChange !== null) await bearerChange; // one switch at a time
  let done: () => void = () => undefined;
  const mine = new Promise<void>((ok) => (done = ok));
  bearerChange = mine;
  try {
    return await change(async (method, path, schema, body) => {
      const r = await exchange(method, path, schema, body, undefined, true);
      if ('notModified' in r) throw new ApiError('http_304', 304);
      return r.value;
    });
  } finally {
    if (bearerChange === mine) bearerChange = null;
    done();
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The error code of an API error body, read loosely (only the code matters to a 401). */
function errorCodeOf(payload: unknown): string | undefined {
  const error = (payload as { error?: unknown } | null | undefined)?.error;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * A 401. It ends the session on this phone (the trusted-device token stays) ONLY when it is about
 * the bearer the phone holds now. Ruling 543 and the bug hunt of 09-12-2026:
 * - it is judged only after a firm switch in progress has stored its new bearer (`own` is the
 *   switch call itself, which cannot wait for itself);
 * - a call that did not carry the bearer now in the store says nothing about it: one sent before
 *   or during a switch (the old bearer), or sent with no bearer at all (the keychain could not be
 *   read as the phone locked; a second tap on "Continue" at sign-in);
 * - a keychain that cannot be read now is not "signed out";
 * - `session_rotated`, or a 401 after a switch that got no clear answer: the bearer was replaced,
 *   not ended. The session asks the switch again (`onSessionRotated`); nobody is signed out;
 * - the bearer is deleted only if the store still holds the one the call sent.
 */
async function unauthenticated(sent: string | null, code?: string, own = false): Promise<void> {
  if (!own) await bearerSettled();
  const held = await tokenStore.sessionState();
  if (held.state === 'unavailable') return;
  const now = held.state === 'ok' ? held.sid : null;
  if (now !== null && now !== sent) return;
  if (now !== null && (code === SESSION_ROTATED || unsure?.sid === now)) {
    if (!own) onSessionRotated?.();
    return;
  }
  if (now !== null) {
    // Compare-and-delete: a switch may have stored its new bearer since the read above.
    const again = await tokenStore.sessionState();
    if (again.state !== 'ok' || again.sid !== now) return;
    await tokenStore.clear().catch(() => undefined);
  }
  unsure = null;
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
  /** The firm switch's own call (whileBearerChanges): every other call waits for the switch. */
  own = false,
): Promise<Conditional<T>> {
  assertApiPath(path);
  const headers = new Headers({ accept: 'application/json', ...extra, ...appHeaders() });
  const { sid, switched } = own
    ? { sid: await tokenStore.getSession(), switched: false }
    : await bearerForCall();
  if (switched) throw new ApiError(FIRM_SWITCHED, 0);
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
    const env = ApiErrorBody.safeParse(payload);
    if (res.status === 401) await unauthenticated(sid, errorCodeOf(payload), own);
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
  // Ruling 543: never the old bearer while a firm switch replaces it, nor the new one for a
  // file asked of the old store.
  const { sid, switched } = await bearerForCall();
  if (switched) return { ok: false, status: 0 };
  if (sid) headers.set('authorization', `Bearer ${sid}`);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: 'GET', headers, credentials: 'omit' });
  } catch {
    return { ok: false, status: 0 };
  }
  if (res.status === 401) {
    await unauthenticated(sid, errorCodeOf(await res.json().catch(() => undefined)));
  }
  if (res.status === 426) onUpgradeRequired?.();
  if (!res.ok) return { ok: false, status: res.status };
  try {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { ok: true, bytes, fileName: dispositionName(res.headers.get('content-disposition')) };
  } catch {
    return { ok: false, status: 0 };
  }
}
