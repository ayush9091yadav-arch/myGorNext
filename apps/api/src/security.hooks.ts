import { CSRF_HEADER } from '@mygronext/shared';
import type { FastifyInstance } from 'fastify';
import { CLEAR_SESSION_COOKIE } from './auth/session.guard.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * True when the Cookie header holds one of the partner portal's own cookies (`__Host-sid`,
 * `__Host-login`, `__Host-tdid`; any `__Host-` name, compared case-insensitively). Ruling 48:
 * a foreign cookie such as Cloudflare's `__cf_bm`, which the app's HTTP stack may store and
 * send, carries no portal authority, so it neither makes a request "cookie" nor ambiguous.
 */
export function hasPortalCookie(header: string | undefined): boolean {
  if (header === undefined) return false;
  return header.split(';').some((pair) => /^__host-/i.test(pair.trim()));
}

/**
 * The only unsafe (body-carrying) routes that are open without a credential: the login flow.
 * Compared with the route pattern the router matched, so percent-escapes cannot slip past it.
 */
const PUBLIC_BODY_ROUTES: ReadonlySet<string> = new Set([
  '/v1/auth/otp/request',
  '/v1/auth/otp/verify',
  '/v1/auth/complete',
  // Ruling 533: the app asks for its attestation challenge before it has any credential.
  '/v1/auth/attest/challenge',
]);

/**
 * Request id, no-store, and CSRF checks. Register after helmet.
 *
 * CSRF (Ruling 42): every unsafe request needs `X-Portal-CSRF: 1`. With a portal cookie (the
 * browser sends them ambiently) it also needs an allowed Origin. Without cookies
 * (the app, `Authorization: Bearer`) there is no ambient authority, and the custom header
 * forces a CORS preflight the API never grants, so Origin may be absent; if present, it must
 * be allowed. A request carrying both a portal cookie and Authorization is refused first.
 * Only portal (`__Host-`) cookies count as cookies here (Ruling 48).
 */
export function registerSecurityHooks(fastify: FastifyInstance, origins: readonly string[]): void {
  const allowed = new Set(origins);
  fastify.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', String(req.id));
    reply.header('cache-control', 'no-store');
    // Portal cookies and a bearer token together: every method and route, public ones included
    // (the login flow's __Host-login cookie vs the app's flowToken). The guard keeps its own
    // check as defence in depth.
    const hasCookies = hasPortalCookie(req.headers.cookie);
    if (hasCookies && req.headers.authorization !== undefined) {
      await reply.code(400).send({
        error: {
          code: 'ambiguous_credentials',
          message: 'Send either cookies or a bearer token, not both',
          requestId: String(req.id),
        },
      });
      return;
    }
    // Every unsafe method, whatever the path: the router decodes percent-escapes
    // (/%761/x is /v1/x), so a path prefix test here would be bypassable.
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    const originOk =
      origin === undefined ? !hasCookies : typeof origin === 'string' && allowed.has(origin);
    if (req.headers[CSRF_HEADER] !== '1' || !originOk) {
      await reply.code(403).send({
        error: { code: 'csrf_failed', message: 'CSRF check failed', requestId: String(req.id) },
      });
      return;
    }
    // Findings L1/L3: a protected route with a body must show some credential (a portal cookie or
    // an Authorization header; not validated here, the guard does that) before the body is read.
    // Without one the answer is 401 now, so an anonymous client cannot make the API parse a
    // 1 MB (5.4 MB on issues) body. The login flow is open and unaffected.
    if (hasCookies || req.headers.authorization !== undefined) return;
    // The matched route pattern (undefined for an unknown path: that is a 404, nothing to protect).
    const route = req.routeOptions.url;
    if (route === undefined || PUBLIC_BODY_ROUTES.has(route)) return;
    // Same answer as the session guard's 401 (it clears the session cookie too).
    await reply
      .code(401)
      .header('set-cookie', CLEAR_SESSION_COOKIE)
      .send({
        error: {
          code: 'unauthenticated',
          message: 'Authentication required',
          requestId: String(req.id),
        },
      });
  });
}
