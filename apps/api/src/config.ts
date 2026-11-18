import { z } from 'zod';

const origins = z
  .string()
  .min(1)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((a) => a.length > 0, 'at least one origin');

const Env = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PORTAL_ORIGINS: origins,
  DATABASE_URL_API: z.string().min(1),
  DATABASE_URL_AUTH: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Header carrying the client IP behind the proxy (e.g. cf-connecting-ip). Used by later tasks. */
  TRUST_PROXY_HEADER: z.string().min(1).optional(),
});

export interface AppConfig {
  port: number;
  portalOrigins: string[];
  databaseUrlApi: string;
  databaseUrlAuth: string;
  redisUrl: string;
  trustProxyHeader: string | undefined;
}

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const e = Env.parse(env);
  return {
    port: e.PORT,
    portalOrigins: e.PORTAL_ORIGINS,
    databaseUrlApi: e.DATABASE_URL_API,
    databaseUrlAuth: e.DATABASE_URL_AUTH,
    redisUrl: e.REDIS_URL,
    trustProxyHeader: e.TRUST_PROXY_HEADER?.toLowerCase(),
  };
}
