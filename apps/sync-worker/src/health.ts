import Fastify, { type FastifyInstance } from 'fastify';
import { type DevInboxSource, registerDevInbox } from './notify/dev-inbox.js';

export interface HealthChecks {
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
}

const CHECK_TIMEOUT_MS = 2000;

async function safe(check: () => Promise<boolean>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
    });
    return (await Promise.race([check(), timeout])) === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Plain Fastify. Always 200; the booleans say what is reachable. Caller binds 127.0.0.1 only.
 * `devInbox` (development with the fake sender only, see devInboxSource) adds `GET /dev/inbox`.
 */
export function buildHealthServer(
  checks: HealthChecks,
  devInbox?: DevInboxSource,
): FastifyInstance {
  const app = Fastify({ logger: false });
  if (devInbox !== undefined) registerDevInbox(app, devInbox);
  app.get('/health', async () => {
    const [redis, db] = await Promise.all([safe(checks.checkRedis), safe(checks.checkDb)]);
    return { status: 'ok', redis, db };
  });
  return app;
}
