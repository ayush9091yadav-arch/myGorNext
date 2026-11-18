import { CSRF_HEADER } from '@mygronext/shared';
import type { FastifyInstance } from 'fastify';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Request id, no-store, and CSRF checks. Register after helmet. */
export function registerSecurityHooks(fastify: FastifyInstance, origins: readonly string[]): void {
  const allowed = new Set(origins);
  fastify.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', String(req.id));
    reply.header('cache-control', 'no-store');
    // Every unsafe method, whatever the path: the router decodes percent-escapes
    // (/%761/x is /v1/x), so a path prefix test here would be bypassable.
    if (SAFE_METHODS.has(req.method)) return;
    const origin = req.headers.origin;
    if (req.headers[CSRF_HEADER] !== '1' || typeof origin !== 'string' || !allowed.has(origin)) {
      await reply.code(403).send({
        error: { code: 'csrf_failed', message: 'CSRF check failed', requestId: String(req.id) },
      });
    }
  });
}
