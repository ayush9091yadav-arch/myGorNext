import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { FakeAccountDeletionChannel } from '../src/account-deletion/channel.js';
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

  it('returns 200 with a false boolean when one check fails or throws', async () => {
    const app = buildHealthServer({
      checkRedis: async () => true,
      checkDb: async () => {
        throw new Error('down');
      },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', redis: true, db: false });
    await app.close();
  });

  it('Ruling 549: returns 503 down when the database and Redis are both unreachable', async () => {
    const app = buildHealthServer({
      checkRedis: async () => false,
      checkDb: async () => {
        throw new Error('down');
      },
      checkJobs: () => true,
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'down', redis: false, db: false });
    await app.close();
  });
});

describe('GET /health with the job watch (push review 09-12, finding 6)', () => {
  it('answers 200 with jobs true while every loop runs, 503 stalled when one has stopped', async () => {
    let ok = true;
    const app = buildHealthServer({
      checkRedis: async () => true,
      checkDb: async () => false,
      checkJobs: () => ok,
    });
    const a = await app.inject({ method: 'GET', url: '/health' });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toEqual({ status: 'ok', redis: true, db: false, jobs: true });
    ok = false;
    const b = await app.inject({ method: 'GET', url: '/health' });
    expect(b.statusCode).toBe(503);
    expect(b.json()).toEqual({ status: 'stalled', redis: true, db: false, jobs: false });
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

describe('dev account deletions (Ruling 502)', () => {
  it('lists what the fake got and decides a request; refuses a bad decision and an unknown id', async () => {
    const fake = new FakeAccountDeletionChannel('test');
    const id = '00000000-0000-4000-8000-0000000000c1';
    await fake.push(
      id,
      Buffer.from(
        JSON.stringify({
          v: 1,
          kind: 'account_deletion_request',
          id,
          personRef: 'PU-1',
          name: 'Partner One',
          mobileLast4: '1234',
          firms: [{ cardCode: 'C1', role: 'owner' }],
          lastOwnerOf: [],
          source: 'web',
          reason: null,
          createdAt: '2026-12-01T06:00:00.000Z',
        }),
      ),
    );
    const app = buildHealthServer(
      { checkRedis: async () => true, checkDb: async () => true },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fake,
    );
    const list = await app.inject({ method: 'GET', url: '/dev/account-deletions' });
    expect(list.json().requests).toMatchObject([{ id, status: 'requested', source: 'web' }]);
    const bad = await app.inject({
      method: 'POST',
      url: `/dev/account-deletions/${id}/decide`,
      payload: { status: 'cancelled' },
    });
    expect(bad.statusCode).toBe(400);
    const none = await app.inject({
      method: 'POST',
      url: '/dev/account-deletions/00000000-0000-4000-8000-0000000000c2/decide',
      payload: { status: 'approved' },
    });
    expect(none.statusCode).toBe(404);
    const ok = await app.inject({
      method: 'POST',
      url: `/dev/account-deletions/${id}/decide`,
      payload: { status: 'rejected', reason: 'Open invoices' },
    });
    expect(ok.statusCode).toBe(200);
    expect(fake.recent(1)[0]).toMatchObject({ status: 'rejected', reason: 'Open invoices' });
    // without the fake (production, or any non-development run) the routes do not exist
    const off = buildHealthServer({ checkRedis: async () => true, checkDb: async () => true });
    expect((await off.inject({ method: 'GET', url: '/dev/account-deletions' })).statusCode).toBe(
      404,
    );
    await app.close();
    await off.close();
  });

  it('the fake refuses to exist outside development and test', () => {
    expect(() => new FakeAccountDeletionChannel('production')).toThrow(
      /only in development or test/,
    );
  });
});
