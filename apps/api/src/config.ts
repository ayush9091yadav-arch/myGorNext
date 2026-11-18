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

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An exact origin (scheme://host[:port], nothing more), https only; http://localhost in dev/test. */
function originProblem(o: string, devOrTest: boolean): string | null {
  let u: URL;
  try {
    u = new URL(o);
  } catch {
    return `not a URL: ${o}`;
  }
  if (u.origin !== o) return `not an exact origin (no path, slash, query or credentials): ${o}`;
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && devOrTest && LOCAL_HOSTS.has(u.hostname)) return null;
  return `must use https: ${o}`;
}

const Env = z.object({
  NODE_ENV: z.string().optional(),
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
  const e = Env.superRefine((v, ctx) => {
    const devOrTest = v.NODE_ENV === 'development' || v.NODE_ENV === 'test';
    for (const o of v.PORTAL_ORIGINS) {
      const problem = originProblem(o, devOrTest);
      if (problem !== null)
        ctx.addIssue({ code: 'custom', path: ['PORTAL_ORIGINS'], message: problem });
    }
  }).parse(env);
  return {
    port: e.PORT,
    portalOrigins: e.PORTAL_ORIGINS,
    databaseUrlApi: e.DATABASE_URL_API,
    databaseUrlAuth: e.DATABASE_URL_AUTH,
    redisUrl: e.REDIS_URL,
    trustProxyHeader: e.TRUST_PROXY_HEADER?.toLowerCase(),
  };
}
