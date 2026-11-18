import { CSRF_HEADER } from '@mygronext/shared';
import type { FastifyInstance } from 'fastify';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Request id, no-store, and CSRF checks. Register after helmet.
 *
 * CSRF (Ruling 42): every unsafe request needs `X-Portal-CSRF: 1`. With a Cookie header (any
 * cookie: the browser sends them ambiently) it also needs an allowed Origin. Without cookies
 * (the app, `Authorization: Bearer`) there is no ambient authority, and the custom header
 * forces a CORS preflight the API never grants, so Origin may be absent; if present, it must
 * be allowed.
 */
export function registerSecurityHooks(fastify: FastifyInstance, origins: readonly string[]): void {
  const allowed = new Set(origins);
  fastify.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', String(req.id));
    reply.header('cache-control', 'no-store');
    // Every unsafe method, whatever the path: the router decodes percent-escapes
    // (/%761/x is /v1/x), so a path prefix test here would be bypassable.
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    const hasCookies = req.headers.cookie !== undefined;
    const originOk =
      origin === undefined ? !hasCookies : typeof origin === 'string' && allowed.has(origin);
    if (req.headers[CSRF_HEADER] !== '1' || !originOk) {
      await reply.code(403).send({
        error: { code: 'csrf_failed', message: 'CSRF check failed', requestId: String(req.id) },
      });
    }
  });
}
