import { randomUUID } from 'node:crypto';
import { ApiErrorBody, LOGIN_COOKIE, PRIVACY_NOTICE, toE164 } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import { Infra } from '../src/infra.js';
import { makeApp, ORIGIN } from './helpers.js';
import { cookieOf, LoginDriver, readIssuedCode, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, redisKeyOf, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Ruling 514 (owner 26-11-2026, "middle path"): new sign-in stays India-only, but a session
 * started in India on a trusted device keeps working abroad, with an audit event and a notice to
 * the partner once per device per 24 hours. Abroad, acknowledging the "New login" banner is
 * refused; logging out and removing devices stay allowed.
 */

const OVER = { TRUST_PROXY_HEADER: 'cf-connecting-ip', COUNTRY_HEADER: 'cf-ipcountry' };
const IN = { 'cf-ipcountry': 'IN' };
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;
let firm: string;

beforeAll(async () => {
  // Own database: request_otp/verify_otp counters and the login-alert caps are global.
  await useIsolatedDatabase('trusted_abroad');
  seed = await Seeder.open();
  app = await makeApp(OVER);
  login = new LoginDriver(app);
  firm = await seed.firm();
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

async function partner(o: { privacy?: boolean } = {}) {
  const mobile = testMobile();
  const personId = await seed.person('active', toE164(mobile));
  await seed.membership(personId, firm, 'owner');
  if (o.privacy !== false)
    await seed.sync.query(
      'UPDATE auth.person SET privacy_version = $2, privacy_accepted_at = now() WHERE id = $1',
      [personId, PRIVACY_NOTICE.version],
    );
  return { mobile, personId };
}

/** A real OTP login from India (the edge says IN). */
const signIn = (mobile: string, tdid?: string) =>
  login.web(mobile, { headers: IN, ...(tdid !== undefined && { tdid }) });

const send = (method: 'GET' | 'POST' | 'DELETE', url: string, cred: string, country?: string) => {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred }
    : { cookie: cred, 'user-agent': CHROME_UA, origin: ORIGIN, 'x-portal-csrf': '1' };
  if (country !== undefined) headers['cf-ipcountry'] = country;
  return app.inject({ method, url, headers });
};
const me = (cred: string, country?: string) => send('GET', '/v1/me', cred, country);

const q = async <T>(sql: string, args: unknown[]): Promise<T[]> =>
  (await seed.admin.query(sql, args)).rows as T[];
const abroadEvents = (personId: string) =>
  q<{ detail: Record<string, string> }>(
    `SELECT detail FROM audit.event WHERE actor_person_id = $1 AND action = 'session.abroad'
      ORDER BY id`,
    [personId],
  );
const abroadNotices = (personId: string) =>
  q<{ params: Record<string, unknown> }>(
    `SELECT params FROM auth.message_outbox WHERE person_id = $1 AND params ? 'abroad' ORDER BY id`,
    [personId],
  );
const killed = (personId: string) =>
  q<{ detail: Record<string, string> }>(
    `SELECT detail FROM audit.alert WHERE code = 'session_binding_killed'
      AND detail->>'personId' = $1`,
    [personId],
  );
const deviceIdOf = async (personId: string): Promise<string[]> =>
  (
    await q<{ id: string }>(
      'SELECT id FROM auth.trusted_device WHERE person_id = $1 ORDER BY created_at',
      [personId],
    )
  ).map((r) => r.id);
const sessionAlive = async (cookie: string) =>
  (await app.get(Infra).redis.exists(redisKeyOf(cookie))) === 1;

describe('new sign-in from outside India stays blocked', () => {
  it('OTP request abroad is refused; a missing or unknown country is refused too', async () => {
    const { mobile } = await partner();
    const tries: Record<string, string>[] = [
      { 'cf-ipcountry': 'US' },
      {},
      { 'cf-ipcountry': 'XX1' },
    ];
    for (const headers of tries) {
      const res = await login.request(mobile, { headers });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('region_blocked');
    }
  });

  it('OTP verify abroad is refused, even with a code asked for in India', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile, { headers: IN });
    expect(req.statusCode).toBe(202);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const code = await readIssuedCode(mobile);
    const abroad = await login.verify(mobile, code, { cookie, headers: { 'cf-ipcountry': 'US' } });
    expect(abroad.statusCode).toBe(403);
    expect(errorOf(abroad).code).toBe('region_blocked');
    // The same code still works from India: the refusal spent nothing.
    const india = await login.verify(mobile, code, { cookie, headers: IN });
    expect(india.statusCode).toBe(200);
  });

  it('the privacy or firm step abroad is refused', async () => {
    const { mobile } = await partner({ privacy: false });
    const req = await login.request(mobile, { headers: IN });
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const verified = await login.verify(mobile, await readIssuedCode(mobile), {
      cookie,
      headers: IN,
    });
    expect(verified.json<{ next: string }>().next).toBe('privacy');
    const res = await login.complete(
      { acceptPrivacyVersion: PRIVACY_NOTICE.version },
      { cookie, headers: { 'cf-ipcountry': 'AE' } },
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('region_blocked');
  });

  it('a trusted device cannot sign in again (or trust another device) from abroad', async () => {
    const { mobile, personId } = await partner();
    const first = await signIn(mobile);
    const again = await login.request(mobile, {
      cookie: `__Host-tdid=${first.tdid}`,
      headers: { 'cf-ipcountry': 'US' },
    });
    expect(again.statusCode).toBe(403);
    expect(errorOf(again).code).toBe('region_blocked');
    expect(await deviceIdOf(personId)).toHaveLength(1);
  });
});

describe('a trusted device keeps working abroad', () => {
  it('a session started in India continues abroad and back, web and app', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    expect((await me(cookie, 'IN')).statusCode).toBe(200);
    expect((await me(cookie, 'US')).statusCode).toBe(200);
    expect((await me(cookie, 'AE')).statusCode).toBe(200);
    expect((await me(cookie, 'IN')).statusCode).toBe(200);
    expect(await sessionAlive(cookie)).toBe(true);
    expect(await killed(personId)).toEqual([]);

    const bearer = await loginAs(app, {
      personId,
      firmId: firm,
      role: 'owner',
      kind: 'phone',
      transport: 'bearer',
    });
    expect((await me(bearer, 'SG')).statusCode).toBe(200);
  });

  it('each use abroad is audited with the country code only', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    const [dev] = await deviceIdOf(personId);
    await me(cookie, 'US');
    await me(cookie, 'US');
    await me(cookie, 'AE');
    const events = await abroadEvents(personId);
    // One per device and country per hour, so a busy hour is one row, not hundreds.
    expect(events.map((e) => e.detail)).toEqual([
      { deviceId: dev, country: 'US' },
      { deviceId: dev, country: 'AE' },
    ]);
  });

  it('the partner is told once per device per 24 hours', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    const [dev] = await deviceIdOf(personId);
    await me(cookie, 'US');
    await me(cookie, 'US');
    await me(cookie, 'GB');
    let notices = await abroadNotices(personId);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.params).toMatchObject({ abroad: 'US', deviceId: dev, city: null });
    // The database holds the 24 hours even when the API's shortcut (Redis) is lost.
    await app.get(Infra).redis.del(`abroad:alert:${dev}`);
    await me(cookie, 'US');
    expect(await abroadNotices(personId)).toHaveLength(1);
    // A day later the same device is told again.
    await seed.admin.query(
      `UPDATE auth.message_outbox SET created_at = now() - interval '25 hours'
        WHERE person_id = $1 AND params ? 'abroad'`,
      [personId],
    );
    await app.get(Infra).redis.del(`abroad:alert:${dev}`);
    await me(cookie, 'US');
    notices = await abroadNotices(personId);
    expect(notices).toHaveLength(2);
    // A second trusted device gets its own notice.
    const second = await loginAs(app, { personId, firmId: firm, role: 'owner', kind: 'pc' });
    await me(second, 'US');
    expect(await abroadNotices(personId)).toHaveLength(3);
  });

  it('use from India writes no abroad event and sends no notice', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    for (let i = 0; i < 3; i++) expect((await me(cookie, 'IN')).statusCode).toBe(200);
    expect(await abroadEvents(personId)).toEqual([]);
    expect(await abroadNotices(personId)).toEqual([]);
  });
});

describe('what does not work abroad', () => {
  it('a removed (revoked) trusted device is refused abroad', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    const [dev] = await deviceIdOf(personId);
    await seed.admin.query('DELETE FROM auth.trusted_device WHERE id = $1', [dev]);
    app.get(PersonVersionCache).evict(personId);
    const res = await me(cookie, 'US');
    expect(res.statusCode).toBe(401);
    expect(await abroadNotices(personId)).toEqual([]);
  });

  it('a trusted device unused for 90 days (expired) is refused abroad and its session ends', async () => {
    const { personId } = await partner();
    const deviceId = randomUUID();
    const cookie = await loginAs(app, {
      personId,
      firmId: firm,
      role: 'owner',
      kind: 'phone',
      deviceId,
    });
    await seed.admin.query(
      `UPDATE auth.trusted_device SET last_used_at = now() - interval '91 days' WHERE id = $1`,
      [deviceId],
    );
    expect((await me(cookie, 'US')).statusCode).toBe(401);
    expect(await sessionAlive(cookie)).toBe(false);
    expect((await killed(personId)).map((a) => a.detail['reason'])).toEqual(['country']);
    expect(await abroadNotices(personId)).toEqual([]);
  });

  it('a blocked person is refused abroad', async () => {
    const { mobile, personId } = await partner();
    const { cookie } = await signIn(mobile);
    await seed.sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [personId],
    );
    app.get(PersonVersionCache).evict(personId);
    expect((await me(cookie, 'US')).statusCode).toBe(401);
    expect(await abroadNotices(personId)).toEqual([]);
    expect(await abroadEvents(personId)).toEqual([]);
  });

  it('a session with no India record, or a missing or unknown country, is refused as today', async () => {
    const { personId } = await partner();
    const noRecord = await loginAs(app, {
      personId,
      firmId: firm,
      role: 'owner',
      kind: 'pc',
      country: null,
    });
    expect((await me(noRecord, 'US')).statusCode).toBe(401);
    expect(await sessionAlive(noRecord)).toBe(false);
    for (const c of [undefined, 'XX1']) {
      const s = await loginAs(app, { personId, firmId: firm, role: 'owner', kind: 'pc' });
      expect((await me(s, c)).statusCode).toBe(401);
      expect(await sessionAlive(s)).toBe(false);
    }
    expect(await abroadNotices(personId)).toEqual([]);
  });

  it('abroad, acknowledging the "New login" banner is refused; the session stays', async () => {
    const { personId } = await partner();
    const older = randomUUID();
    const cookie = await loginAs(app, {
      personId,
      firmId: firm,
      role: 'owner',
      kind: 'phone',
      deviceId: older,
    });
    const newer = randomUUID();
    await seed.admin.query(
      `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family, created_at)
       VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'Safari on iPhone', 'safari',
               now() + interval '1 second')`,
      [newer, personId],
    );
    app.get(PersonVersionCache).evict(personId);
    const res = await send('POST', `/v1/me/devices/${newer}/ack`, cookie, 'US');
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('region_blocked');
    const row = await q<{ at: Date | null }>(
      'SELECT acknowledged_at AS at FROM auth.trusted_device WHERE id = $1',
      [newer],
    );
    expect(row[0]?.at).toBeNull();
    expect((await me(cookie, 'US')).statusCode).toBe(200);
    // From India it works as before.
    expect((await send('POST', `/v1/me/devices/${newer}/ack`, cookie, 'IN')).statusCode).toBe(204);
  });

  it('abroad, a trusted device may still remove a device, log out everywhere and log out', async () => {
    const { personId } = await partner();
    const a = await loginAs(app, { personId, firmId: firm, role: 'owner', kind: 'phone' });
    const otherDevice = randomUUID();
    const b = await loginAs(app, {
      personId,
      firmId: firm,
      role: 'owner',
      kind: 'pc',
      deviceId: otherDevice,
    });
    expect((await send('DELETE', `/v1/me/devices/${otherDevice}`, a, 'US')).statusCode).toBe(204);
    expect(await sessionAlive(b)).toBe(false);
    expect((await send('POST', '/v1/me/logout-all', a, 'US')).statusCode).toBe(204);
    expect(await sessionAlive(a)).toBe(false);
    const c = await loginAs(app, { personId, firmId: firm, role: 'owner', kind: 'pc' });
    expect((await send('POST', '/v1/auth/logout', c, 'US')).statusCode).toBe(204);
    expect(await sessionAlive(c)).toBe(false);
  });
});
