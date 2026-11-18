import { Redis } from 'ioredis';
import pg from 'pg';
import { loadConfig } from './config.js';
import { buildHealthServer } from './health.js';
import { createLogger } from './logger.js';
import { createSyncQueue } from './queues.js';
import { SapReader } from './sap/sap-reader.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger(undefined, config.logLevel);

  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', (err: Error) => log.warn({ err }, 'redis error'));
  // Own client for the health PING: fails fast while Redis is down instead of queueing.
  const healthRedis = new Redis(config.redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  healthRedis.on('error', () => undefined);
  const db = new pg.Pool({ connectionString: config.databaseUrl, max: 2, connectionTimeoutMillis: 2000 });
  db.on('error', (err) => log.warn({ err }, 'postgres pool error'));
  const syncQueue = createSyncQueue(redis);
  // Lazy: connects to SAP on first query. The only SAP client in the whole system.
  const sap = SapReader.fromConfig(config.sap, log);

  const health = buildHealthServer({
    checkRedis: async () => (await healthRedis.ping()) === 'PONG',
    checkDb: async () => {
      await db.query('SELECT 1');
      return true;
    },
  });
  await health.listen({ host: config.healthHost, port: config.healthPort });
  log.info({ port: config.healthPort }, 'sync-worker started');

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'sync-worker stopping');
    try {
      await health.close();
      await syncQueue.close();
      await sap.close();
      await db.end();
      redis.disconnect();
      healthRedis.disconnect();
    } catch (err) {
      log.error({ err }, 'error during shutdown');
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('sync-worker failed to start', err instanceof Error ? err.message : err);
  process.exit(1);
});
