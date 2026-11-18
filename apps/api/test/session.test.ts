import { randomBytes } from 'node:crypto';
import type { RedisKey } from 'ioredis';
import { fastifyCookie } from '@fastify/cookie';
import { ApiErrorBody, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import { SESSION_COOKIE_OPTIONS, SessionStore } from '../src/auth/session.store.js';
import { Infra } from '../src/infra.js';
import { makeApp } from './helpers.js';
import { ProbeModule } from './helpers/probe.js';
import { loginAs, redisKeyOf, Seeder } from './helpers/session.js';

const URL_CREDIT = '/v1/home/credit';
const H = 3_600_000;
const D = 24 * H;

describe('sessions and revocation', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;

  const get = (cookie?: string, url = URL_CREDIT) =>
    app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
  const exists = async (cookie: string) =>
    (await app.get(Infra).redis.exists(redisKeyOf(cookie))) === 1;
  const expect401 = (res: { statusCode: number; json: () => unknown }) => {
    expect(res.statusCode).toBe(401);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('unauthenticated');
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { imports: [ProbeModule] });
    firmA = await seed.firm();
    firmB = await seed.firm();
    const at = '2026-11-18T06:30:00.000Z';
    await seed.snapshot(firmA, {
      creditLimit: '1000',
      outstanding: '100',
      overdue: '10',
      syncedAt: at,
    });
    await seed.snapshot(firmB, {
      creditLimit: '2000',
      outstanding: '200',
      overdue: '20',
      syncedAt: at,
    });
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function activePerson(role: 'owner' | 'viewer' = 'viewer', firms = [firmA]) {
    const personId = await seed.person();
    for (const f of firms) await seed.membership(personId, f, role);
    return personId;
  }

  it('no cookie → 401 unauthenticated', async () => {
    expect401(await get());
  });

  it('unknown sid → 401', async () => {
    expect401(await get(`${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`));
  });

  it.each(['abc', 'x'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}+`])(
    'malformed cookie %s → 401 without touching Redis',
    async (bad) => {
      const redis = app.get(Infra).redis;
      const spies = [vi.spyOn(redis, 'get'), vi.spyOn(redis, 'exists'), vi.spyOn(redis, 'set')];
      expect401(await get(`${SESSION_COOKIE}=${bad}`));
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    },
  );

  it('public routes need no session', async () => {
    expect((await get(undefined, '/v1/health')).statusCode).toBe(200);
  });

  it('a valid session reads credit; no-store and no Set-Cookie', async () => {
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const res = await get(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
    const denied = await get();
    expect(denied.headers['cache-control']).toBe('no-store');
    expect(denied.headers['set-cookie']).toBeUndefined();
  });

  it('redis keeps only the sid hash, never the raw sid', async () => {
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const sid = cookie.split('=')[1] ?? '';
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const redis = app.get(Infra).redis;
    expect(await redis.exists(`sess:${sid}`)).toBe(0);
    const stored = (await redis.get(redisKeyOf(cookie))) ?? '';
    expect(stored).not.toContain(sid);
    expect(await redis.smembers(`person-sess:${personId}`)).toEqual([redisKeyOf(cookie)]);
    const ttl = await redis.pttl(redisKeyOf(cookie));
    expect(ttl).toBeGreaterThan(2 * H - 5000);
    expect(ttl).toBeLessThanOrEqual(2 * H);
  });

  it('session cookie options are exactly __Host-sid; Path=/; HttpOnly; Secure; SameSite=Strict', () => {
    expect(fastifyCookie.serialize(SESSION_COOKIE, 'v', SESSION_COOKIE_OPTIONS)).toBe(
      '__Host-sid=v; Path=/; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it('pc session idle 2h+1s → 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    vi.setSystemTime(t0 + 2 * H - 1000);
    expect((await get(cookie)).statusCode).toBe(200); // use resets the idle clock
    vi.setSystemTime(t0 + 4 * H - 2000);
    expect((await get(cookie)).statusCode).toBe(200);
    vi.setSystemTime(t0 + 6 * H - 1000);
    expect401(await get(cookie));
    expect(await exists(cookie)).toBe(false);
  });

  it('pc absolute 12h+1s → 401 even when in use', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    for (const t of [
      H,
      2 * H,
      3 * H,
      4 * H,
      5 * H,
      6 * H,
      7 * H,
      8 * H,
      9 * H,
      10 * H,
      11 * H,
      12 * H - 1000,
    ]) {
      vi.setSystemTime(t0 + t);
      expect((await get(cookie)).statusCode).toBe(200);
    }
    vi.setSystemTime(t0 + 12 * H + 1000);
    expect401(await get(cookie));
  });

  it('phone absolute 30d+1s → 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'phone' });
    for (const t of [6 * D, 12 * D, 18 * D, 24 * D, 30 * D - 1000]) {
      vi.setSystemTime(t0 + t);
      expect((await get(cookie)).statusCode).toBe(200);
    }
    vi.setSystemTime(t0 + 30 * D + 1000);
    expect401(await get(cookie));
    expect(await exists(cookie)).toBe(false);
  });

  it('phone idle 7d+1s → 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'phone' });
    vi.setSystemTime(t0 + 7 * D + 1000);
    expect401(await get(cookie));
  });

  it('blocked person is rejected after notify', async () => {
    const personId = await activePerson('viewer', [firmA, firmB]);
    const a = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const b = await loginAs(app, { personId, firmId: firmB, role: 'viewer', kind: 'phone' });
    expect((await get(a)).statusCode).toBe(200); // cache is warm
    await seed.sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [personId],
    );
    await vi.waitFor(async () => expect401(await get(a)), { timeout: 3000, interval: 50 });
    expect(await exists(a)).toBe(false);
    expect(await exists(b)).toBe(false); // every session of the person is gone
    expect(await app.get(Infra).redis.exists(`person-sess:${personId}`)).toBe(0);
    expect401(await get(b));
  });

  it('membership blocked for that firm is rejected after notify; other firm still works', async () => {
    const personId = await activePerson('viewer', [firmA, firmB]);
    const a = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const b = await loginAs(app, { personId, firmId: firmB, role: 'viewer', kind: 'pc' });
    expect((await get(a)).statusCode).toBe(200);
    await seed.sync.query(
      `UPDATE auth.membership SET status = 'blocked' WHERE person_id = $1 AND firm_id = $2`,
      [personId, firmA],
    );
    await vi.waitFor(async () => expect401(await get(a)), { timeout: 3000, interval: 50 });
    expect(await exists(a)).toBe(false);
    expect((await get(b)).statusCode).toBe(200);
  });

  it("cookie for firm A cannot be reused after A's membership deleted", async () => {
    const personId = await activePerson();
    const a = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(a)).statusCode).toBe(200);
    await seed.sync.query(`DELETE FROM auth.membership WHERE person_id = $1`, [personId]);
    await vi.waitFor(async () => expect401(await get(a)), { timeout: 3000, interval: 50 });
    expect(await exists(a)).toBe(false);
  });

  it('role changed in DB → 401 (no silent role upgrade)', async () => {
    const personId = await activePerson('viewer');
    const a = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(a)).statusCode).toBe(200);
    await seed.sync.query(
      `UPDATE auth.membership SET role = 'owner' WHERE person_id = $1 AND firm_id = $2`,
      [personId, firmA],
    );
    await vi.waitFor(async () => expect401(await get(a)), { timeout: 3000, interval: 50 });
    expect(await exists(a)).toBe(false);
  });

  it('a session whose stored role differs from the membership is rejected at once', async () => {
    const personId = await activePerson('viewer');
    const forged = await loginAs(app, { personId, firmId: firmA, role: 'owner', kind: 'pc' });
    expect401(await get(forged, '/v1/test-probe/ledger'));
  });

  it('a session for a firm the person has no membership in is rejected', async () => {
    const personId = await activePerson('viewer', [firmA]);
    const s = await loginAs(app, { personId, firmId: firmB, role: 'viewer', kind: 'pc' });
    expect401(await get(s));
  });

  it('firm deactivated → 401 within 15s', async () => {
    const firmC = await seed.firm();
    const personId = await activePerson('viewer', [firmC]);
    const s = await loginAs(app, { personId, firmId: firmC, role: 'viewer', kind: 'pc' });
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    expect((await get(s)).statusCode).toBe(404); // no snapshot for C, but authenticated
    await seed.sync.query(`UPDATE core.firm SET active = false WHERE id = $1`, [firmC]);
    vi.setSystemTime(t0 + 15_001);
    expect401(await get(s));
    expect(await exists(s)).toBe(false);
  });

  it('stale version without notify is rejected within 15s', async () => {
    const solo = await makeApp();
    try {
      await solo.get(PersonVersionCache).stopListening();
      vi.useFakeTimers({ toFake: ['Date'] });
      const t0 = Date.now();
      const personId = await activePerson();
      const s = await loginAs(solo, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
      const req = () => solo.inject({ method: 'GET', url: URL_CREDIT, headers: { cookie: s } });
      expect((await req()).statusCode).toBe(200);
      await seed.sync.query(`UPDATE auth.person SET version = version + 1 WHERE id = $1`, [
        personId,
      ]);
      vi.setSystemTime(t0 + 15_001);
      const res = await req();
      expect(res.statusCode).toBe(401);
      expect(ApiErrorBody.parse(res.json()).error.code).toBe('unauthenticated');
    } finally {
      await solo.close();
    }
  });

  it('listener connection loss clears the whole cache and the listener reconnects', async () => {
    const cache = app.get(PersonVersionCache);
    const personId = await activePerson();
    expect(await cache.check(personId, firmA, 1, 'viewer')).toBe(true);
    expect(cache.size()).toBeGreaterThan(0);
    const pid = cache.listenerPid();
    expect(pid).not.toBeNull();
    await seed.admin.query('SELECT pg_terminate_backend($1)', [pid]);
    await vi.waitFor(() => expect(cache.size()).toBe(0), { timeout: 3000, interval: 20 });
    await vi.waitFor(
      () => {
        expect(cache.isListening()).toBe(true);
        expect(cache.listenerPid()).not.toBe(pid);
      },
      { timeout: 5000, interval: 50 },
    );
    // the new listener works: a notify evicts again
    expect(await cache.check(personId, firmA, 1, 'viewer')).toBe(true);
    await seed.sync.query(`UPDATE auth.person SET version = version + 1 WHERE id = $1`, [personId]);
    await vi.waitFor(
      async () => expect(await cache.check(personId, firmA, 1, 'viewer')).toBe(false),
      { timeout: 3000, interval: 50 },
    );
  });

  it('a route with neither @Public nor @RequirePermission is denied (deny by default)', async () => {
    const personId = await activePerson('owner');
    const s = await loginAs(app, { personId, firmId: firmA, role: 'owner', kind: 'pc' });
    const res = await get(s, '/v1/test-probe/undeclared');
    expect(res.statusCode).toBe(403);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('forbidden');
  });

  it('get returns null when the session is destroyed between read and touch', async () => {
    const personId = await activePerson();
    const s = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const redis = app.get(Infra).redis;
    const realGet = redis.get.bind(redis);
    vi.spyOn(redis, 'get').mockImplementationOnce(async (key: RedisKey) => {
      const v = await realGet(key);
      await app.get(SessionStore).destroy(s.split('=')[1] ?? ''); // concurrent logout/revoke
      return v;
    });
    expect(await app.get(SessionStore).get(s.split('=')[1] ?? '')).toBeNull();
    expect(await exists(s)).toBe(false);
  });

  it('destroy removes the session and its person index entry', async () => {
    const personId = await activePerson();
    const s = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    await app.get(SessionStore).destroy(s.split('=')[1] ?? '');
    expect(await exists(s)).toBe(false);
    expect(await app.get(Infra).redis.smembers(`person-sess:${personId}`)).toEqual([]);
    expect401(await get(s));
  });
});
