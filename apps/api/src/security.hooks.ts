import { CSRF_HEADER } from '@mygronext/shared';
import { WHATSAPP_WEBHOOK_ROUTE } from './notifications/whatsapp-webhook.controller.js';
import type { FastifyInstance } from 'fastify';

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
    // Ruling 193: Meta's webhook POST carries no CSRF header and no cookie; it is checked by its
    // signature instead. Matched by the router's own route (not the raw path), without cookies.
    if (!hasCookies && req.routeOptions.url === WHATSAPP_WEBHOOK_ROUTE && req.method === 'POST')
      return;
    const origin = req.headers.origin;
    const originOk =
      origin === undefined ? !hasCookies : typeof origin === 'string' && allowed.has(origin);
    if (req.headers[CSRF_HEADER] !== '1' || !originOk) {
      await reply.code(403).send({
        error: { code: 'csrf_failed', message: 'CSRF check failed', requestId: String(req.id) },
      });
    }
  });
}
