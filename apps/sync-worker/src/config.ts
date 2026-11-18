import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const Env = z.object({
  DATABASE_URL_SYNC: z.string().min(1),
  REDIS_URL: z.string().min(1),
  SYNC_HEALTH_PORT: z.coerce.number().int().min(1).max(65535),
  // Loopback only: the health endpoint is never reachable from another host.
  SYNC_HEALTH_HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  SAP_SQL_HOST: z.string().min(1),
  SAP_SQL_DB: z.string().min(1),
  SAP_SQL_USER: z.string().min(1),
  SAP_SQL_PASSWORD: z.string().min(1),
  SAP_SQL_TRUST_SERVER_CERT: bool,
  LOG_LEVEL: z.string().default('info'),
});

export interface SyncConfig {
  databaseUrl: string;
  redisUrl: string;
  healthHost: '127.0.0.1';
  healthPort: number;
  logLevel: string;
  sap: {
    host: string;
    database: string;
    user: string;
    password: string;
    trustServerCertificate: boolean;
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): SyncConfig {
  const e = Env.parse(env);
  return {
    databaseUrl: e.DATABASE_URL_SYNC,
    redisUrl: e.REDIS_URL,
    healthHost: e.SYNC_HEALTH_HOST,
    healthPort: e.SYNC_HEALTH_PORT,
    logLevel: e.LOG_LEVEL,
    sap: {
      host: e.SAP_SQL_HOST,
      database: e.SAP_SQL_DB,
      user: e.SAP_SQL_USER,
      password: e.SAP_SQL_PASSWORD,
      trustServerCertificate: e.SAP_SQL_TRUST_SERVER_CERT,
    },
  };
}
