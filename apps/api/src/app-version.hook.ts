import { APP_UPGRADE_REQUIRED, APP_VERSION_HEADER, appVersionBelow } from '@mygronext/shared';
import type { FastifyInstance } from 'fastify';

/**
 * Routes an old app may still reach: the load balancer's checks. Matched by the router's own
 * route (not the raw path), as the WhatsApp webhook exemption is: the router decodes
 * percent-escapes, so a raw path test could be dodged or wrongly matched.
 */
const EXEMPT_ROUTES = new Set(['/v1/health', '/v1/ready']);

/**
 * Ruling 225: the API can retire old app builds. The app sends `X-App-Version: x.y.z` on every
 * request; a request whose version is below `MIN_APP_VERSION` (or unreadable), or that carries
 * an `Authorization` header (the app's bearer) without the header, gets 426
 * `app_upgrade_required` before any guard or route. The web sends no header and no bearer, so a
 * cookie request is never affected. `MIN_APP_VERSION=0.0.0` switches the check off (the undo).
 * Register after registerSecurityHooks, so the 426 still carries the request id and no-store.
 */
export function registerAppVersionHook(fastify: FastifyInstance, minVersion: string): void {
  if (!appVersionBelow('0.0.0', minVersion)) return;
  fastify.addHook('onRequest', async (req, reply) => {
    if (req.routeOptions.url !== undefined && EXEMPT_ROUTES.has(req.routeOptions.url)) return;
    const version = req.headers[APP_VERSION_HEADER];
    const tooOld =
      version !== undefined
        ? appVersionBelow(version, minVersion)
        : req.headers.authorization !== undefined;
    if (!tooOld) return;
    await reply.code(426).send({
      error: { code: APP_UPGRADE_REQUIRED, message: 'Update the app', requestId: String(req.id) },
    });
  });
}
