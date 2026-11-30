import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildHealthServer } from '../src/health.js';
import { FakePushSender } from '../src/notify/push-sender.js';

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

// Security review 30-11: DNS rebinding. A page on another name that resolves to 127.0.0.1 sends
// its own name as Host; only 127.0.0.1:<port> and localhost:<port> are answered.
describe('Host check', () => {
  const checks = { checkRedis: async () => true, checkDb: async () => true, port: 4101 };
  const fake = new FakePushSender('test', 'app');
  const status = async (host: string | undefined, url = '/health') => {
    const app = buildHealthServer(checks, undefined, undefined, undefined, undefined, [fake]);
    const res = await app.inject({
      method: 'GET',
      url,
      headers: host === undefined ? {} : { host },
    });
    await app.close();
    return res.statusCode;
  };

  it('answers 127.0.0.1:<port> and localhost:<port>', async () => {
    for (const url of ['/health', '/dev/push']) {
      expect(await status('127.0.0.1:4101', url), url).toBe(200);
      expect(await status('localhost:4101', url), url).toBe(200);
    }
  });

  it('refuses any other Host with 421, dev routes and /health alike', async () => {
    for (const url of ['/health', '/dev/push', '/dev/inbox'])
      for (const host of [
        'evil.example:4101',
        'evil.example',
        '127.0.0.1',
        '127.0.0.1:80',
        'localhost:4102',
        '127.0.0.1.evil.example:4101',
        '',
      ])
        expect(await status(host, url), `${url} ${host}`).toBe(421);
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

describe('GET /dev/push (plan 15, Ruling 324)', () => {
  it('health: /dev/push exists only in development with a fake push sender and never shows a token', async () => {
    const none = buildHealthServer({ checkRedis: async () => true, checkDb: async () => true });
    expect((await none.inject({ method: 'GET', url: '/dev/push' })).statusCode).toBe(404);
    await none.close();
    const app = new FakePushSender('test', 'app');
    const web = new FakePushSender('test', 'web');
    const n = '6f1c2b8e-1d2a-4c3b-9a8e-0b1c2d3e4f50';
    const firm = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';
    const note = { title: 'T', body: 'B', data: { n, firm }, ttlSeconds: 60, marketing: false };
    await app.send(
      [{ subscriptionId: 's1', platform: 'android', token: 'fcmSECRETTOKEN:APA91b' }],
      note,
    );
    await web.send(
      [
        {
          subscriptionId: 's2',
          platform: 'web',
          endpoint: 'https://fake.push.invalid/SECRETEP',
          p256dh: 'k',
          auth: 'a',
        },
      ],
      note,
    );
    const s = buildHealthServer(
      { checkRedis: async () => true, checkDb: async () => true },
      undefined,
      undefined,
      undefined,
      undefined,
      [app, web],
    );
    const res = await s.inject({ method: 'GET', url: '/dev/push' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { pushes: { subscriptionId: string }[] };
    expect(body.pushes.map((p) => p.subscriptionId)).toEqual(['s1', 's2']);
    expect(res.body).not.toContain('SECRET');
    await s.close();
  });
});
