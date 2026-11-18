import type { RouteOptions } from 'fastify';

/**
 * Collects `METHOD /url` for every route registered on a Fastify instance.
 * Fastify's auto-generated HEAD twin of a GET (same handler) is dropped;
 * explicit HEAD and OPTIONS routes are kept.
 */
export function createRouteRecorder() {
  const routes: string[] = [];
  const getHandlers = new Map<string, unknown>();
  const onRoute = (route: RouteOptions): void => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const m of methods) {
      if (m === 'GET') getHandlers.set(route.url, route.handler);
      if (m === 'HEAD' && getHandlers.get(route.url) === route.handler) continue;
      routes.push(`${m} ${route.url}`);
    }
  };
  return { routes, onRoute };
}
