import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildHealthServer } from '../src/health.js';

const baseEnv = {
  DATABASE_URL_SYNC: 'postgres://u:p@localhost:5432/d',
  REDIS_URL: 'redis://localhost:6379',
  SYNC_HEALTH_PORT: '4101',
  SAP_SQL_HOST: 'sap.invalid',
  SAP_SQL_DB: 'db',
  SAP_SQL_USER: 'u',
  SAP_SQL_PASSWORD: 'p',
  NODE_ENV: 'test',
  OTP_SENDER: 'fake',
  MAILER: 'fake',
};

describe('GET /health', () => {
  it('returns 200 with both booleans true', async () => {
    const app = buildHealthServer({ checkRedis: async () => true, checkDb: async () => true });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', redis: true, db: true });
    await app.close();
  });

  it('returns 200 with false booleans when a check fails or throws', async () => {
    const app = buildHealthServer({
      checkRedis: async () => false,
      checkDb: async () => {
        throw new Error('down');
      },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', redis: false, db: false });
    await app.close();
  });
});

describe('loadConfig', () => {
  it('defaults the health host to 127.0.0.1 and trust-cert to false', () => {
    const c = loadConfig(baseEnv);
    expect(c.healthHost).toBe('127.0.0.1');
    expect(c.healthPort).toBe(4101);
    expect(c.sap.trustServerCertificate).toBe(false);
  });

  it('refuses to bind the health server to 0.0.0.0 or any non-loopback host', () => {
    expect(() => loadConfig({ ...baseEnv, SYNC_HEALTH_HOST: '0.0.0.0' })).toThrow();
    expect(() => loadConfig({ ...baseEnv, SYNC_HEALTH_HOST: '10.0.0.5' })).toThrow();
  });

  it('requires the SAP variables', () => {
    const rest: Record<string, string> = { ...baseEnv };
    delete rest.SAP_SQL_PASSWORD;
    expect(() => loadConfig(rest)).toThrow();
  });
});
