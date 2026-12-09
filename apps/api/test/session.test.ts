import { randomBytes, randomUUID } from 'node:crypto';
import type { RedisKey } from 'ioredis';
import { fastifyCookie } from '@fastify/cookie';
import { ApiErrorBody, SESSION_COOKIE } from '@mygronext/shared';
import { BadRequestException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AbroadUse } from '../src/auth/abroad-use.js';
import type { ReviewLogin } from '../src/auth/review-login.js';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import { SessionRate } from '../src/auth/session-rate.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { SESSION_COOKIE_OPTIONS, SessionStore } from '../src/auth/session.store.js';
import { Infra } from '../src/infra.js';
import { makeApp, testConfig } from './helpers.js';
import { ProbeModule } from './helpers/probe.js';
import { CHROME_UA, loginAs, redisKeyOf, Seeder, sidOf } from './helpers/session.js';
import { UA } from './helpers/ua.js';

const URL_CREDIT = '/v1/home/credit';
const CLEAR_SID = '__Host-sid=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict';
const H = 3_600_000;
const D = 24 * H;

describe('sessions and revocation', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;

  const get = (cookie?: string, url = URL_CREDIT, ua: string = CHROME_UA) =>
    app.inject({
      method: 'GET',
      url,
      headers: cookie ? { cookie, 'user-agent': ua } : { 'user-agent': ua },
    });
  const exists = async (cookie: string) =>
    (await app.get(Infra).redis.exists(redisKeyOf(cookie))) === 1;
  const expect401 = (
    res: { statusCode: number; json: () => unknown },
    code: 'unauthenticated' | 'role_changed' | 'store_blocked' = 'unauthenticated',
  ) => {
    expect(res.statusCode).toBe(401);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe(code);
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { imports: [ProbeModule] });
    firmA = await seed.firm();
    firmB = await seed.firm();
    // /v1/home/credit is only an authenticated probe here: a sync time ahead of every (faked)
    // clock in this file keeps it inside the 24-hour rule (Ruling R14).
    const at = new Date(Date.now() + 60 * 86_400_000).toISOString();
    await seed.snapshot(firmA, {
      outstanding: '100',
      overdue: '10',
      syncedAt: at,
    });
    await seed.snapshot(firmB, {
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

  /** A trusted device row for direct cache checks (the guard needs one, security M2). */
  async function deviceOf(personId: string): Promise<string> {
    const r = await seed.sync.query<{ id: string }>(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
       VALUES ($1, decode(md5(random()::text), 'hex'), 'Chrome on Windows', 'chrome') RETURNING id`,
      [personId],
    );
    return r.rows[0]?.id ?? '';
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
    expect(denied.headers['set-cookie']).toBe(CLEAR_SID);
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
    // review 09-12 L2: the first refusal says why (still a sign-out)
    await vi.waitFor(async () => expect401(await get(a), 'store_blocked'), {
      timeout: 3000,
      interval: 50,
    });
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
    await vi.waitFor(async () => expect401(await get(a), 'store_blocked'), {
      timeout: 3000,
      interval: 50,
    });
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
    await vi.waitFor(async () => expect401(await get(a), 'role_changed'), {
      timeout: 3000,
      interval: 50,
    });
    expect(await exists(a)).toBe(false);
    // the cookie is cleared with it: a sign-out, not a store switch
    expect401(await get(a));
  });

  it('a session whose stored role differs from the membership is rejected at once', async () => {
    const personId = await activePerson('viewer');
    const forged = await loginAs(app, { personId, firmId: firmA, role: 'owner', kind: 'pc' });
    expect401(await get(forged, '/v1/test-probe/receipts'), 'role_changed');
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
    expect401(await get(s), 'store_blocked');
    expect(await exists(s)).toBe(false);
  });

  // Security review 30-11: core.firm notifies person_changed for its members, so a firm switched
  // off ends their sessions at once, not after the 15 s cache.
  it('firm deactivated → 401 at once (notify), without advancing the clock', async () => {
    const firmD = await seed.firm();
    const personId = await activePerson('viewer', [firmD]);
    const s = await loginAs(app, { personId, firmId: firmD, role: 'viewer', kind: 'pc' });
    vi.useFakeTimers({ toFake: ['Date'] });
    expect((await get(s)).statusCode).toBe(404); // no snapshot for D, but authenticated
    await seed.sync.query(`UPDATE core.firm SET active = false WHERE id = $1`, [firmD]);
    await vi.waitFor(async () => expect401(await get(s), 'store_blocked'), {
      timeout: 3000,
      interval: 50,
    });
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
      const req = () =>
        solo.inject({
          method: 'GET',
          url: URL_CREDIT,
          headers: { cookie: s, 'user-agent': CHROME_UA },
        });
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
    const dev = await deviceOf(personId);
    expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(true);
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
    expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(true);
    await seed.sync.query(`UPDATE auth.person SET version = version + 1 WHERE id = $1`, [personId]);
    await vi.waitFor(
      async () => expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(false),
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

  // ------------------------------------------------------------ Task 4: hardening
  const store = () => app.get(SessionStore);
  const redis = () => app.get(Infra).redis;
  const alertsFor = async (personId: string) =>
    (
      await seed.sync.query<{ severity: number; code: string; detail: Record<string, unknown> }>(
        `SELECT severity, code, detail FROM audit.alert WHERE detail->>'personId' = $1`,
        [personId],
      )
    ).rows;

  it('destroyAllForPerson is one atomic script', async () => {
    const personId = await activePerson();
    const login = () => loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const before = [await login(), await login(), await login()];
    const smembers = vi.spyOn(redis(), 'smembers');
    const [, ...during] = await Promise.all([
      store().destroyAllForPerson(personId),
      login(),
      login(),
    ]);
    expect(smembers).not.toHaveBeenCalled();
    smembers.mockRestore();
    for (const c of before) expect(await exists(c)).toBe(false);
    // A session created during the teardown either died with it or is still indexed:
    // never a live session missing from the person's set (it could not be revoked).
    const members = await redis().smembers(`person-sess:${personId}`);
    for (const c of during)
      if (await exists(c)) expect(members).toContain(redisKeyOf(c));
      else expect(members).not.toContain(redisKeyOf(c));
    for (const m of members) expect(await redis().exists(m)).toBe(1);
    for (const c of before) expect(members).not.toContain(redisKeyOf(c));
  });

  it('destroyAllForDevice ends only that device’s sessions', async () => {
    const personId = await activePerson('viewer', [firmA, firmB]);
    const phone = randomUUID();
    const pc = randomUUID();
    const p1 = await loginAs(app, {
      personId,
      firmId: firmA,
      role: 'viewer',
      kind: 'pc',
      deviceId: phone,
    });
    const p2 = await loginAs(app, {
      personId,
      firmId: firmB,
      role: 'viewer',
      kind: 'pc',
      deviceId: phone,
    });
    const other = await loginAs(app, {
      personId,
      firmId: firmA,
      role: 'viewer',
      kind: 'pc',
      deviceId: pc,
    });
    expect((await redis().smembers(`device-sess:${phone}`)).sort()).toEqual(
      [redisKeyOf(p1), redisKeyOf(p2)].sort(),
    );
    const smembers = vi.spyOn(redis(), 'smembers');
    await store().destroyAllForDevice(phone);
    expect(smembers).not.toHaveBeenCalled();
    smembers.mockRestore();
    expect(await exists(p1)).toBe(false);
    expect(await exists(p2)).toBe(false);
    expect(await redis().exists(`device-sess:${phone}`)).toBe(0);
    expect((await get(other)).statusCode).toBe(200);
    // the person index keeps only the surviving session
    expect(await redis().smembers(`person-sess:${personId}`)).toEqual([redisKeyOf(other)]);
    expect(await redis().smembers(`device-sess:${pc}`)).toEqual([redisKeyOf(other)]);
  });

  it('rotate replaces the sid, keeps the indexes and applies the patch', async () => {
    const personId = await activePerson('viewer', [firmA, firmB]);
    const deviceId = randomUUID();
    const old = await loginAs(app, {
      personId,
      firmId: firmA,
      role: 'viewer',
      kind: 'pc',
      deviceId,
    });
    const before = await store().get(sidOf(old));
    const sid = await store().rotate(sidOf(old), { firmId: firmB });
    expect(sid).not.toBe(sidOf(old));
    expect(await exists(old)).toBe(false);
    const cookie = `${SESSION_COOKIE}=${sid}`;
    expect(await redis().smembers(`person-sess:${personId}`)).toEqual([redisKeyOf(cookie)]);
    expect(await redis().smembers(`device-sess:${deviceId}`)).toEqual([redisKeyOf(cookie)]);
    const after = await store().get(sid);
    expect(after).toMatchObject({ firmId: firmB, deviceId, uaFamily: 'chrome', country: 'IN' });
    expect(after?.createdAt).toBe(before?.createdAt); // rotation never extends the absolute life
    expect((await get(cookie)).statusCode).toBe(200);
    // Ruling 543: the replaced sid is refused as "replaced" (401 session_rotated), for 30 s
    // (amended 09-12-2026); it reads nothing and cannot be rotated again.
    const late = await get(old);
    expect(late.statusCode).toBe(401);
    expect(ApiErrorBody.parse(late.json()).error.code).toBe('session_rotated');
    await expect(store().rotate(sidOf(old), { firmId: firmB })).rejects.toThrow();
  });

  it('security M2: a session whose trusted device is gone is refused, even from a warm cache', async () => {
    const personId = await activePerson();
    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(cookie)).statusCode).toBe(200); // the cache now holds this person
    // The row goes, but the Redis step never ran (a crash between the two, or a racing login).
    await seed.admin.query('DELETE FROM auth.trusted_device WHERE person_id = $1', [personId]);
    expect401(await get(cookie));
  });

  it('PersonVersionCache.evict drops one person at once', async () => {
    const cache = app.get(PersonVersionCache);
    const personId = await activePerson();
    const dev = await deviceOf(personId);
    expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(true);
    await seed.sync.query(`UPDATE auth.membership SET role = 'owner' WHERE person_id = $1`, [
      personId,
    ]);
    cache.evict(personId);
    expect(await cache.check(personId, firmA, 1, 'viewer', dev)).toBe(false);
  });

  it('401 clears the session cookie', async () => {
    const res = await get(`${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`);
    expect401(res);
    expect(res.headers['set-cookie']).toBe(CLEAR_SID);
    expect(String(res.headers['set-cookie'])).toContain('__Host-sid=;');
    expect(String(res.headers['set-cookie'])).toContain('Max-Age=0');
  });

  it('browser family change kills the session and raises an alert', async () => {
    const personId = await activePerson();
    const s = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(s)).statusCode).toBe(200);
    const res = await get(s, URL_CREDIT, UA.firefox);
    expect401(res);
    expect(res.headers['set-cookie']).toBe(CLEAR_SID);
    expect(await exists(s)).toBe(false);
    expect401(await get(s)); // dead for the original browser too
    const alerts = await alertsFor(personId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 1, code: 'session_binding_killed' });
    expect(Object.keys(alerts[0]?.detail ?? {}).sort()).toEqual(
      ['deviceId', 'firmId', 'personId', 'reason'].sort(),
    );
    expect(JSON.stringify(alerts[0])).not.toContain(sidOf(s));
  });

  it('browser update within the same family keeps the session', async () => {
    const personId = await activePerson();
    const s = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(s, URL_CREDIT, UA.chrome130)).statusCode).toBe(200);
    expect((await get(s, URL_CREDIT, UA.chrome131)).statusCode).toBe(200);
    expect(await alertsFor(personId)).toEqual([]);
  });

  describe('with COUNTRY_HEADER configured', () => {
    let geo: NestFastifyApplication;
    beforeAll(async () => {
      geo = await makeApp({ COUNTRY_HEADER: 'cf-ipcountry' }, undefined, {
        imports: [ProbeModule],
      });
    });
    afterAll(async () => {
      await geo.close();
    });
    const geoGet = (cookie: string, c?: string) =>
      geo.inject({
        method: 'GET',
        url: URL_CREDIT,
        headers: { cookie, 'user-agent': CHROME_UA, ...(c ? { 'cf-ipcountry': c } : {}) },
      });

    // Ruling 514: an India session on a trusted device continues abroad (trusted-abroad.test.ts);
    // a session with no India record still dies there.
    it('non-India country kills a session not started in India', async () => {
      const personId = await activePerson();
      const s = await loginAs(geo, {
        personId,
        firmId: firmA,
        role: 'viewer',
        kind: 'pc',
        country: null,
      });
      expect((await geoGet(s, 'IN')).statusCode).toBe(200);
      const res = await geoGet(s, 'US');
      expect401(res);
      expect(res.headers['set-cookie']).toBe(CLEAR_SID);
      expect(await exists(s)).toBe(false);
      expect401(await geoGet(s, 'IN'));
      const alerts = await alertsFor(personId);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        severity: 1,
        code: 'session_binding_killed',
        detail: { reason: 'country' },
      });
    });

    it('missing country header with header configured kills the session', async () => {
      const personId = await activePerson();
      const s = await loginAs(geo, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
      expect((await geoGet(s, 'IN')).statusCode).toBe(200);
      expect401(await geoGet(s));
      expect(await exists(s)).toBe(false);
      expect(await alertsFor(personId)).toHaveLength(1);
    });
  });

  it('bearer token works without cookie; cookie+bearer is 400; bearer sid sent as cookie is 401', async () => {
    const personId = await activePerson();
    const bearer = await loginAs(app, {
      personId,
      firmId: firmA,
      role: 'viewer',
      kind: 'phone',
      transport: 'bearer',
    });
    const asBearer = await app.inject({
      method: 'GET',
      url: URL_CREDIT,
      headers: { authorization: bearer },
    });
    expect(asBearer.statusCode).toBe(200);

    const cookie = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    const both = await app.inject({
      method: 'GET',
      url: URL_CREDIT,
      headers: { authorization: bearer, cookie, 'user-agent': CHROME_UA },
    });
    expect(both.statusCode).toBe(400);
    expect(ApiErrorBody.parse(both.json()).error.code).toBe('ambiguous_credentials');

    // A sid on the wrong transport means it left its container: kill it and alert.
    const asCookie = await get(`${SESSION_COOKIE}=${sidOf(bearer)}`);
    expect401(asCookie);
    expect(asCookie.headers['set-cookie']).toBe(CLEAR_SID);
    expect(await redis().exists(redisKeyOf(`${SESSION_COOKIE}=${sidOf(bearer)}`))).toBe(0);
    let alerts = await alertsFor(personId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      severity: 1,
      code: 'session_binding_killed',
      detail: { reason: 'transport' },
    });
    // and a cookie session replayed as a bearer token dies the same way
    const cookieAsBearer = await app.inject({
      method: 'GET',
      url: URL_CREDIT,
      headers: { authorization: `Bearer ${sidOf(cookie)}` },
    });
    expect401(cookieAsBearer);
    expect(await exists(cookie)).toBe(false);
    expect401(await get(cookie));
    alerts = await alertsFor(personId);
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.detail['reason'])).toEqual(['transport', 'transport']);
    for (const bad of [
      'Bearer',
      'Bearer abc',
      `Basic ${sidOf(bearer)}`,
      `bearer  ${sidOf(bearer)}`,
    ]) {
      const r = await app.inject({
        method: 'GET',
        url: URL_CREDIT,
        headers: { authorization: bad },
      });
      expect401(r);
    }
  });

  it('121st request in a minute is 429 with retryAfterSeconds', async () => {
    const personId = await activePerson();
    const s = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    for (let i = 0; i < 120; i++) expect((await get(s)).statusCode).toBe(200);
    const res = await get(s);
    expect(res.statusCode).toBe(429);
    const body = ApiErrorBody.parse(res.json());
    expect(body.error.code).toBe('rate_limited');
    const wait = body.error.details?.retryAfterSeconds ?? -1;
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    expect(res.headers['retry-after']).toBe(String(wait));
    // another session of the same person has its own budget
    const other = await loginAs(app, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(other)).statusCode).toBe(200);
  });

  it('guard logs never contain a sid (bearer, cookie, binding kill, 429)', async () => {
    const lines: string[] = [];
    const logged = await makeApp(
      { COUNTRY_HEADER: 'cf-ipcountry' },
      {
        write: (l: string) => void lines.push(l),
      },
    );
    try {
      // the alert insert fails here, so the guard logs its error path too
      vi.spyOn(logged.get(Infra).apiPool, 'query').mockRejectedValueOnce(new Error('db down'));
      const personId = await activePerson();
      const c = await loginAs(logged, { personId, firmId: firmA, role: 'viewer', kind: 'pc' });
      const b = await loginAs(logged, {
        personId,
        firmId: firmA,
        role: 'viewer',
        kind: 'phone',
        transport: 'bearer',
      });
      const send = (headers: Record<string, string>) =>
        logged.inject({
          method: 'GET',
          url: URL_CREDIT,
          headers: { 'cf-ipcountry': 'IN', ...headers },
        });
      expect((await send({ authorization: b })).statusCode).toBe(200);
      expect((await send({ authorization: b, cookie: c })).statusCode).toBe(400);
      // 429: one bearer session past its 120-per-minute budget
      for (let i = 1; i < 120; i++) await send({ authorization: b });
      const limited = await send({ authorization: b });
      expect(limited.statusCode).toBe(429);
      const wait = ApiErrorBody.parse(limited.json()).error.details?.retryAfterSeconds ?? -1;
      expect(wait).toBeGreaterThanOrEqual(1);
      expect(wait).toBeLessThanOrEqual(60);
      expect(limited.headers['retry-after']).toBe(String(wait));
      expect((await send({ cookie: c, 'user-agent': UA.firefox })).statusCode).toBe(401);
      expect(lines.join('')).toContain('session_binding_killed');
      for (const secret of [sidOf(c), sidOf(b), SessionStore.hashOf(sidOf(c))])
        expect(lines.join('')).not.toContain(secret);
    } finally {
      await logged.close();
    }
  });
});

describe('SessionGuard credential check', () => {
  // The onRequest hook refuses cookie + Authorization before any guard runs, so no HTTP test
  // reaches the guard's own check. Drive the guard directly: the defence in depth must hold.
  it("the guard's own ambiguous_credentials check refuses a session cookie plus a bearer", async () => {
    const reached: string[] = [];
    const never = new Proxy(
      {},
      {
        get: (_t, k) => () => {
          reached.push(String(k));
          throw new Error(`dependency reached: ${String(k)}`);
        },
      },
    );
    const guard = new SessionGuard(
      new Reflector(),
      never as SessionStore,
      never as PersonVersionCache,
      never as SessionRate,
      never as Infra,
      testConfig(),
      pino({ enabled: false }),
      never as AbroadUse,
      never as ReviewLogin,
    );
    const req = {
      cookies: { [SESSION_COOKIE]: randomBytes(32).toString('base64url') },
      headers: { authorization: `Bearer ${randomBytes(32).toString('base64url')}` },
    };
    const reply = { header: vi.fn() };
    const ctx = {
      getHandler: () => function handler() {},
      getClass: () => class Ctl {},
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => reply }),
    } as unknown as ExecutionContext;
    const err: unknown = await guard.canActivate(ctx).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({
      code: 'ambiguous_credentials',
    });
    expect(reached).toEqual([]);
    expect(reply.header).not.toHaveBeenCalled();
  });
});
