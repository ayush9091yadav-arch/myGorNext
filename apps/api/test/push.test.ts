import { randomBytes, randomUUID } from 'node:crypto';
import {
  FAKE_APP_TOKEN_PREFIX,
  PRIVACY_NOTICE,
  PushStateResponse,
  type Role,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PushOfferService } from '../src/push/push-offer.service.js';
import { Infra } from '../src/infra.js';
import { makeApp, ORIGIN } from './helpers.js';
import { LoginDriver, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Plan 15 (Rulings 309, 311-314): push on this device. Fake senders only; synthetic rows only.
const ROLES: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const KEY = 'B'.repeat(87);
const URL_ = '/v1/push/subscription';

let app: NestFastifyApplication;
let appOnly: NestFastifyApplication;
let off: NestFastifyApplication;
let seed: Seeder;
let firm: string;
const logs: string[] = [];

beforeAll(async () => {
  await useIsolatedDatabase('push');
  seed = await Seeder.open();
  app = await makeApp(
    { PUSH_APP: 'on', PUSH_WEB: 'on', TRUST_PROXY_HEADER: 'cf-connecting-ip' },
    {
      write: (l: string) => {
        logs.push(l);
      },
    },
  );
  appOnly = await makeApp({ PUSH_APP: 'on', PUSH_WEB: 'off' });
  off = await makeApp({ PUSH_APP: 'off', PUSH_WEB: 'off' });
  firm = await seed.firm();
});
afterAll(async () => {
  await Promise.all([app.close(), appOnly.close(), off.close()]);
  await seed.close();
});

async function beat(appMode: string, webMode: string, key: string | null = null, minutesAgo = 0) {
  await seed.admin.query('TRUNCATE core.push_channel');
  await seed.sync.query(
    `INSERT INTO core.push_channel (channel, mode, public_key, seen_at)
     VALUES ('app', $1, NULL, now() - make_interval(mins => $4)),
            ('web', $2, $3, now() - make_interval(mins => $4))`,
    [appMode, webMode, key, minutesAgo],
  );
  for (const a of [app, appOnly, off]) a.get(PushOfferService).clear();
}

beforeEach(async () => {
  await beat('fake', 'fake');
  await seed.admin.query('TRUNCATE auth.push_subscription');
  await seed.admin.query('TRUNCATE audit.alert');
  await seed.admin.query(`DELETE FROM audit.event WHERE action LIKE 'push.%'`);
  const redis = app.get(Infra).redis;
  await redis.del('push-unknown-host');
});

interface Who {
  personId: string;
  deviceId: string;
  cred: string;
}

async function person(role: Role = 'owner'): Promise<string> {
  const p = await seed.person();
  await seed.membership(p, firm, role);
  return p;
}

async function session(
  personId: string,
  transport: 'cookie' | 'bearer' = 'cookie',
  o: { role?: Role; deviceId?: string; on?: NestFastifyApplication } = {},
): Promise<Who> {
  const deviceId = o.deviceId ?? randomUUID();
  const cred = await loginAs(o.on ?? app, {
    personId,
    firmId: firm,
    role: o.role ?? 'owner',
    kind: transport === 'bearer' ? 'phone' : 'pc',
    deviceId,
    transport,
  });
  return { personId, deviceId, cred };
}

async function who(transport: 'cookie' | 'bearer' = 'cookie', role: Role = 'owner') {
  return session(await person(role), transport, { role });
}

function call(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  url: string,
  cred: string,
  payload?: unknown,
  o: { on?: NestFastifyApplication; csrf?: boolean } = {},
) {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred }
    : { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET' && o.csrf !== false) {
    headers['x-portal-csrf'] = '1';
    if (!bearer) headers['origin'] = ORIGIN;
  }
  return (o.on ?? app).inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

const hex = (n: number) => randomBytes(n).toString('hex');
const iosToken = (fake = true) => (fake ? FAKE_APP_TOKEN_PREFIX + hex(28) : `ab${hex(31)}`);
const androidToken = (fake = true) =>
  `${fake ? FAKE_APP_TOKEN_PREFIX : 'eXyZ'}${randomBytes(30).toString('base64url')}:APA91b`;
const webBody = (host = 'fake.push.invalid') => ({
  platform: 'web',
  endpoint: `https://${host}/send/${randomUUID()}`,
  keys: { p256dh: KEY, auth: 'A'.repeat(22) },
});
const ios = (token = iosToken()) => ({ platform: 'ios', token });
const android = (token = androidToken()) => ({ platform: 'android', token });
const bodyFor = (w: Who) => (w.cred.startsWith('Bearer ') ? ios() : webBody());

const rows = async (personId: string) =>
  (
    await seed.admin.query<{ device_id: string; platform: string }>(
      'SELECT device_id, platform FROM auth.push_subscription WHERE person_id = $1 ORDER BY created_at',
      [personId],
    )
  ).rows;
const allRows = async () =>
  Number(
    (await seed.admin.query<{ n: string }>('SELECT count(*) AS n FROM auth.push_subscription'))
      .rows[0]?.n,
  );
const state = (res: { json: () => unknown }) => PushStateResponse.parse(res.json()).data;

async function device(personId: string, daysAgo = 0): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
     VALUES ($1, $2, 'Chrome on Windows', 'chrome', now() - make_interval(days => $3))
     RETURNING id`,
    [personId, randomBytes(32), daysAgo],
  );
  return r.rows[0]?.id ?? '';
}

describe('GET /v1/push/subscription', () => {
  it("two-person leak: push state never shows another person's device", async () => {
    const a = await who();
    const b = await who();
    expect((await call('PUT', URL_, a.cred, webBody())).statusCode).toBe(200);
    expect(state(await call('GET', URL_, a.cred))).toEqual({
      on: true,
      mode: 'fake',
      vapidPublicKey: null,
    });
    expect(state(await call('GET', URL_, b.cred)).on).toBe(false);
  });

  it('role: every role can read its push state; off is 404; no session is 401', async () => {
    for (const role of ROLES) {
      const w = await who('bearer', role);
      expect((await call('GET', URL_, w.cred)).statusCode, role).toBe(200);
      const o = await session(w.personId, 'bearer', { role, on: off });
      expect((await call('GET', URL_, o.cred, undefined, { on: off })).statusCode, role).toBe(404);
    }
    expect((await app.inject({ method: 'GET', url: URL_ })).statusCode).toBe(401);
  });
});

describe('PUT /v1/push/subscription', () => {
  it('two-person leak: a token registered by a second person leaves the first', async () => {
    const a = await who();
    const b = await who();
    const body = webBody();
    expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
    expect((await call('PUT', URL_, b.cred, body)).statusCode).toBe(200);
    expect(await rows(a.personId)).toEqual([]);
    expect(await rows(b.personId)).toEqual([{ device_id: b.deviceId, platform: 'web' }]);
  });

  it('role: every role can switch push on; a bad body is 400; off is 404', async () => {
    for (const role of ROLES) {
      const w = await who('bearer', role);
      const res = await call('PUT', URL_, w.cred, android());
      expect(res.statusCode, role).toBe(200);
      expect(state(res).on, role).toBe(true);
      for (const bad of [
        {},
        { platform: 'ios', token: 'XYZ' },
        { platform: 'android', token: 'short' },
        { ...ios(), extra: 1 },
      ])
        expect((await call('PUT', URL_, w.cred, bad)).statusCode, JSON.stringify(bad)).toBe(400);
      const o = await session(w.personId, 'bearer', { role, on: off });
      expect((await call('PUT', URL_, o.cred, ios(), { on: off })).statusCode, role).toBe(404);
    }
  });
});

describe('POST /v1/push/subscription/sync', () => {
  it("two-person leak: sync never creates a row and never touches another device's other token", async () => {
    const a = await who('bearer');
    const b = await who('bearer');
    const aBody = ios();
    expect((await call('PUT', URL_, a.cred, aBody)).statusCode).toBe(200);
    // b holds no row: syncing a token creates nothing.
    const res = await call('POST', `${URL_}/sync`, b.cred, ios());
    expect(res.statusCode).toBe(200);
    expect(state(res).on).toBe(false);
    expect(await rows(b.personId)).toEqual([]);
    expect(await rows(a.personId)).toEqual([{ device_id: a.deviceId, platform: 'ios' }]);
  });

  it('role: every role can sync its push state; off is 404', async () => {
    for (const role of ROLES) {
      const w = await who('cookie', role);
      expect((await call('PUT', URL_, w.cred, webBody())).statusCode, role).toBe(200);
      const res = await call('POST', `${URL_}/sync`, w.cred, { none: true });
      expect(res.statusCode, role).toBe(200);
      expect(state(res).on, role).toBe(false);
      const o = await session(w.personId, 'cookie', { role, on: off });
      expect(
        (await call('POST', `${URL_}/sync`, o.cred, { none: true }, { on: off })).statusCode,
        role,
      ).toBe(404);
    }
  });
});

describe('DELETE /v1/push/subscription', () => {
  it("two-person leak: switching push off removes only the caller's device row", async () => {
    const a = await who();
    const b = await who();
    const a2 = await session(a.personId);
    for (const w of [a, a2, b])
      expect((await call('PUT', URL_, w.cred, webBody())).statusCode).toBe(200);
    expect((await call('DELETE', URL_, a.cred)).statusCode).toBe(204);
    expect(await rows(a.personId)).toEqual([{ device_id: a2.deviceId, platform: 'web' }]);
    expect((await rows(b.personId)).length).toBe(1);
  });

  it('role: every role can switch push off; off is 404', async () => {
    for (const role of ROLES) {
      const w = await who('bearer', role);
      expect((await call('PUT', URL_, w.cred, ios())).statusCode, role).toBe(200);
      expect((await call('DELETE', URL_, w.cred)).statusCode, role).toBe(204);
      expect((await call('DELETE', URL_, w.cred)).statusCode, role).toBe(204);
      expect(await rows(w.personId), role).toEqual([]);
      const o = await session(w.personId, 'bearer', { role, on: off });
      expect((await call('DELETE', URL_, o.cred, undefined, { on: off })).statusCode).toBe(404);
    }
  });
});

describe('push routes (plan 15)', () => {
  it('push: every route is 404 while the setting is off, while the heartbeat is stale, and for the other channel only', async () => {
    const routes = [
      ['GET', URL_, undefined],
      ['PUT', URL_, webBody()],
      ['POST', `${URL_}/sync`, { none: true }],
      ['DELETE', URL_, undefined],
    ] as const;
    // App on, web off: a cookie session gets 404, a bearer session does not.
    const web = await session(await person(), 'cookie', { on: appOnly });
    const phone = await session(await person(), 'bearer', { on: appOnly });
    for (const [m, u, b] of routes)
      expect((await call(m, u, web.cred, b, { on: appOnly })).statusCode, `${m} ${u}`).toBe(404);
    expect((await call('GET', URL_, phone.cred, undefined, { on: appOnly })).statusCode).toBe(200);
    // The heartbeat older than 5 minutes: nothing is offered.
    await beat('fake', 'fake', null, 6);
    const w = await who();
    for (const [m, u, b] of routes)
      expect((await call(m, u, w.cred, b)).statusCode, `${m} ${u} stale`).toBe(404);
    await beat('off', 'off');
    for (const [m, u, b] of routes)
      expect((await call(m, u, w.cred, b)).statusCode, `${m} ${u} off`).toBe(404);
  });

  it("push: PUT stores one row for the session's device and a second PUT replaces it", async () => {
    const w = await who('bearer');
    expect((await call('PUT', URL_, w.cred, ios())).statusCode).toBe(200);
    expect((await call('PUT', URL_, w.cred, android())).statusCode).toBe(200);
    expect(await rows(w.personId)).toEqual([{ device_id: w.deviceId, platform: 'android' }]);
  });

  it('push: a web body on a bearer session and an app token on a cookie session are 400', async () => {
    const phone = await who('bearer');
    const pc = await who('cookie');
    expect((await call('PUT', URL_, phone.cred, webBody())).statusCode).toBe(400);
    expect((await call('PUT', URL_, pc.cred, ios())).statusCode).toBe(400);
    expect((await call('PUT', URL_, pc.cred, android())).statusCode).toBe(400);
    expect((await call('POST', `${URL_}/sync`, pc.cred, ios())).statusCode).toBe(400);
    expect(await allRows()).toBe(0);
  });

  it('push: an endpoint on an unknown host is 422 push_unsupported and raises push_unknown_host with the host only, once a day', async () => {
    const w = await who();
    for (let i = 0; i < 3; i++) {
      const res = await call('PUT', URL_, w.cred, webBody('push.example.net'));
      expect(res.statusCode).toBe(422);
      expect((res.json() as { error: { code: string } }).error.code).toBe('push_unsupported');
    }
    const a = await seed.admin.query<{ severity: number; detail: unknown }>(
      `SELECT severity, detail FROM audit.alert WHERE code = 'push_unknown_host'`,
    );
    expect(a.rows).toEqual([{ severity: 3, detail: { host: 'push.example.net' } }]);
    expect(await allRows()).toBe(0);
  });

  it('push: three different unknown hosts raise one push_unknown_host a day, naming the first (Ruling 334)', async () => {
    const w = await who();
    for (const host of ['a.example.net', 'b.example.net', 'c.example.org']) {
      const res = await call('PUT', URL_, w.cred, webBody(host));
      expect(res.statusCode).toBe(422);
    }
    const a = await seed.admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.alert WHERE code = 'push_unknown_host'`,
    );
    expect(a.rows).toEqual([{ detail: { host: 'a.example.net' } }]);
    const redis = app.get(Infra).redis;
    expect(await redis.keys('push-unknown-host*')).toEqual(['push-unknown-host']);
  });

  it('push: http, a port, an IP address and localhost are refused', async () => {
    const w = await who();
    for (const endpoint of [
      `http://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      `https://fcm.googleapis.com:8443/fcm/send/${randomUUID()}`,
      `https://10.0.0.2/send/${randomUUID()}`,
      `https://[::1]/send/${randomUUID()}`,
      `https://localhost/send/${randomUUID()}`,
      `https://user@fcm.googleapis.com/fcm/send/${randomUUID()}`,
    ]) {
      const res = await call('PUT', URL_, w.cred, { ...webBody(), endpoint });
      expect(res.statusCode, endpoint).toBe(422);
    }
    expect(await allRows()).toBe(0);
  });

  it('push: the fake host and a FAKE- token are accepted only while the mode is fake', async () => {
    const pc = await who();
    const phone = await who('bearer');
    expect((await call('PUT', URL_, pc.cred, webBody())).statusCode).toBe(200);
    expect((await call('PUT', URL_, phone.cred, ios(iosToken(true)))).statusCode).toBe(200);
    expect((await call('PUT', URL_, phone.cred, ios(iosToken(false)))).statusCode).toBe(400);
    await beat('live', 'live', KEY);
    expect((await call('PUT', URL_, pc.cred, webBody())).statusCode).toBe(422);
    expect((await call('PUT', URL_, phone.cred, ios(iosToken(true)))).statusCode).toBe(400);
    expect((await call('PUT', URL_, phone.cred, android(androidToken(true)))).statusCode).toBe(400);
    const live = await call('PUT', URL_, pc.cred, webBody('fcm.googleapis.com'));
    expect(live.statusCode).toBe(200);
    expect(state(live)).toEqual({ on: true, mode: 'live', vapidPublicKey: KEY });
    expect((await call('PUT', URL_, phone.cred, ios(iosToken(false)))).statusCode).toBe(200);
    expect((await call('PUT', URL_, phone.cred, android(androidToken(false)))).statusCode).toBe(
      200,
    );
    expect(state(await call('GET', URL_, phone.cred)).vapidPublicKey).toBeNull();
  });

  it("push: logging out removes the device's row; another device of the same person keeps its row", async () => {
    const p = await person();
    const one = await session(p, 'bearer');
    const two = await session(p, 'cookie');
    expect((await call('PUT', URL_, one.cred, ios())).statusCode).toBe(200);
    expect((await call('PUT', URL_, two.cred, webBody())).statusCode).toBe(200);
    expect((await call('POST', '/v1/auth/logout', one.cred)).statusCode).toBe(204);
    expect(await rows(p)).toEqual([{ device_id: two.deviceId, platform: 'web' }]);
  });

  it("push: log out everywhere removes all of the person's rows and nobody else's", async () => {
    const p = await person();
    const one = await session(p, 'bearer');
    const two = await session(p, 'cookie');
    const other = await who();
    for (const w of [one, two, other])
      expect((await call('PUT', URL_, w.cred, bodyFor(w))).statusCode).toBe(200);
    expect((await call('POST', '/v1/me/logout-all', two.cred)).statusCode).toBe(204);
    expect(await rows(p)).toEqual([]);
    expect((await rows(other.personId)).length).toBe(1);
  });

  it('push: "Log out this device" removes that device\'s row', async () => {
    const p = await person();
    const here = await session(p, 'cookie');
    const there = await session(p, 'bearer');
    expect((await call('PUT', URL_, there.cred, ios())).statusCode).toBe(200);
    expect((await call('PUT', URL_, here.cred, webBody())).statusCode).toBe(200);
    expect((await call('DELETE', `/v1/me/devices/${there.deviceId}`, here.cred)).statusCode).toBe(
      204,
    );
    expect(await rows(p)).toEqual([{ device_id: here.deviceId, platform: 'web' }]);
  });

  it('push: a fourth login evicts the oldest device and its row with it', async () => {
    await resetOtpState(seed.admin);
    const mobile = testMobile();
    const p = await seed.person('active', toE164(mobile));
    await seed.membership(p, firm, 'owner');
    await seed.sync.query(
      'UPDATE auth.person SET privacy_version = $2, privacy_accepted_at = now(), version = version + 1 WHERE id = $1',
      [p, PRIVACY_NOTICE.version],
    );
    const lru = await device(p, 3);
    await device(p, 2);
    await device(p, 1);
    const old = await session(p, 'cookie', { deviceId: lru });
    expect((await call('PUT', URL_, old.cred, webBody())).statusCode).toBe(200);
    await new LoginDriver(app).web(mobile);
    expect(await rows(p)).toEqual([]);
  });

  it('push: sync with the device own token keeps the row; with a new token replaces it; with none removes it; without a row creates nothing', async () => {
    const w = await who('bearer');
    const first = ios();
    expect((await call('PUT', URL_, w.cred, first)).statusCode).toBe(200);
    const id1 = await seed.admin.query<{ id: string }>(
      'SELECT id FROM auth.push_subscription WHERE device_id = $1',
      [w.deviceId],
    );
    expect(state(await call('POST', `${URL_}/sync`, w.cred, first)).on).toBe(true);
    const same = await seed.admin.query<{ id: string }>(
      'SELECT id FROM auth.push_subscription WHERE device_id = $1',
      [w.deviceId],
    );
    expect(same.rows).toEqual(id1.rows);
    const next = ios();
    expect(state(await call('POST', `${URL_}/sync`, w.cred, next)).on).toBe(true);
    const tok = await seed.admin.query<{ device_token: string }>(
      'SELECT device_token FROM auth.push_subscription WHERE device_id = $1',
      [w.deviceId],
    );
    expect(tok.rows).toEqual([{ device_token: next.token }]);
    expect(state(await call('POST', `${URL_}/sync`, w.cred, { none: true })).on).toBe(false);
    expect(await rows(w.personId)).toEqual([]);
    expect(state(await call('POST', `${URL_}/sync`, w.cred, next)).on).toBe(false);
    expect(await rows(w.personId)).toEqual([]);
  });

  it("push: sync by a second person holding the first person's token removes the first person's row", async () => {
    // The shared-PC case: one browser profile, two people, one endpoint.
    const a = await who();
    const b = await who();
    const body = webBody();
    expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
    expect(state(await call('POST', `${URL_}/sync`, b.cred, body)).on).toBe(false);
    expect(await rows(a.personId)).toEqual([]);
    expect(await rows(b.personId)).toEqual([]);
  });

  describe('push_token_rebound (security review 30-11)', () => {
    // Each test starts with no rebound alerts, so the hourly cap is its own.
    beforeEach(async () => {
      await seed.admin.query(`DELETE FROM audit.alert WHERE code = 'push_token_rebound'`);
    });
    const rebounds = async () =>
      (
        await seed.admin.query<{ severity: number; detail: Record<string, string> }>(
          `SELECT severity, detail FROM audit.alert WHERE code = 'push_token_rebound' ORDER BY id`,
        )
      ).rows;

    it('push: a token moving to another person raises push_token_rebound with ids only', async () => {
      const a = await who();
      const b = await who();
      const body = webBody();
      expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
      expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
      expect(await rebounds()).toEqual([]);
      expect((await call('PUT', URL_, b.cred, body)).statusCode).toBe(200);
      expect(await rebounds()).toEqual([
        { severity: 2, detail: { fromPersonId: a.personId, toPersonId: b.personId } },
      ]);
      // back and forth between the same two people is the same story: no second alert
      expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
      expect((await call('POST', `${URL_}/sync`, b.cred, body)).statusCode).toBe(200);
      expect((await rebounds()).length).toBe(1);
      expect(JSON.stringify(await rebounds())).not.toContain(body.endpoint);
    });

    it('push: a token flipped between two people 10 times raises one alert; another pair its own', async () => {
      const a = await who();
      const b = await who();
      const body = webBody();
      for (let i = 0; i < 10; i++)
        expect((await call('PUT', URL_, (i % 2 === 0 ? a : b).cred, body)).statusCode).toBe(200);
      expect(await rebounds()).toEqual([
        { severity: 2, detail: { fromPersonId: a.personId, toPersonId: b.personId } },
      ]);
      const c = await who();
      expect((await call('PUT', URL_, c.cred, body)).statusCode).toBe(200);
      expect((await rebounds()).map((x) => x.detail)).toEqual([
        { fromPersonId: a.personId, toPersonId: b.personId },
        { fromPersonId: b.personId, toPersonId: c.personId },
      ]);
    });

    it('push: at most 5 push_token_rebound alerts an hour in all', async () => {
      for (let i = 0; i < 7; i++) {
        const a = await who();
        const b = await who();
        const body = webBody();
        expect((await call('PUT', URL_, a.cred, body)).statusCode).toBe(200);
        expect((await call('PUT', URL_, b.cred, body)).statusCode).toBe(200);
      }
      expect((await rebounds()).length).toBe(5);
    });
  });

  it('push: push.on and push.off are audited with the platform and never the token', async () => {
    const w = await who('bearer');
    const body = ios();
    await call('PUT', URL_, w.cred, body);
    await call('DELETE', URL_, w.cred);
    const ev = await seed.admin.query<{ action: string; detail: Record<string, string> }>(
      `SELECT action, detail FROM audit.event WHERE actor_person_id = $1 AND action LIKE 'push.%'
        ORDER BY id`,
      [w.personId],
    );
    expect(ev.rows.map((r) => r.action)).toEqual(['push.on', 'push.off']);
    expect(ev.rows[0]?.detail).toEqual({ platform: 'ios', sessionDeviceId: w.deviceId });
    expect(JSON.stringify(ev.rows)).not.toContain(body.token);
  });

  it('push: the token, the endpoint and the keys appear in no log line and in no response', async () => {
    logs.length = 0;
    const pc = await who();
    const phone = await who('bearer');
    const web = webBody();
    const tok = android();
    const answers: string[] = [];
    for (const [w, b] of [
      [pc, web],
      [phone, tok],
    ] as const) {
      for (const r of [
        await call('PUT', URL_, w.cred, b),
        await call('POST', `${URL_}/sync`, w.cred, b),
        await call('GET', URL_, w.cred),
        await call('PUT', URL_, w.cred, { ...b, extra: 1 }),
      ])
        answers.push(r.body);
    }
    const all = `${logs.join('\n')}\n${answers.join('\n')}`;
    for (const secret of [web.endpoint, web.keys.auth, tok.token, web.endpoint.slice(-36)])
      expect(all).not.toContain(secret);
  });

  it('push: a missing CSRF header is refused on PUT, POST and DELETE', async () => {
    const w = await who();
    expect((await call('PUT', URL_, w.cred, webBody(), { csrf: false })).statusCode).toBe(403);
    expect(
      (await call('POST', `${URL_}/sync`, w.cred, { none: true }, { csrf: false })).statusCode,
    ).toBe(403);
    expect((await call('DELETE', URL_, w.cred, undefined, { csrf: false })).statusCode).toBe(403);
    expect(await allRows()).toBe(0);
  });
});
