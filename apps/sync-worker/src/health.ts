import Fastify, { type FastifyInstance } from 'fastify';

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

/** Plain Fastify. Always 200; the booleans say what is reachable. Caller binds 127.0.0.1 only. */
export function buildHealthServer(checks: HealthChecks): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/health', async () => {
    const [redis, db] = await Promise.all([safe(checks.checkRedis), safe(checks.checkDb)]);
    return { status: 'ok', redis, db };
  });
  return app;
}
