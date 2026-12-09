import { randomUUID } from 'node:crypto';
import type { Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// Push reach (owner 08-12-2026): PUT /v1/device-info stores what the app says about itself.
const ROLES: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const URL_ = '/v1/device-info';
const UPDATE = '0b1c2d3e-4f50-4c3b-9a8e-6f1c2b8e1d2a';

let app: NestFastifyApplication;
let seed: Seeder;
let firm: string;

beforeAll(async () => {
  await useIsolatedDatabase('devinfo');
  seed = await Seeder.open();
  app = await makeApp({});
  firm = await seed.firm();
});
afterAll(async () => {
  await app.close();
  await seed.close();
});
beforeEach(async () => {
  await seed.admin.query('TRUNCATE auth.device_info');
});

const body = (o: Record<string, unknown> = {}) => ({
  appVersion: '1.1.0',
  build: '12',
  updateId: UPDATE,
  runtimeVersion: '1.1.0',
  os: 'ios',
  osVersion: '19.2',
  pushCapable: true,
  pushPermission: 'undetermined',
  ...o,
});

async function who(transport: 'cookie' | 'bearer' = 'bearer', role: Role = 'owner') {
  const personId = await seed.person();
  await seed.membership(personId, firm, role);
  const deviceId = randomUUID();
  const cred = await loginAs(app, {
    personId,
    firmId: firm,
    role,
    kind: transport === 'bearer' ? 'phone' : 'pc',
    deviceId,
    transport,
  });
  return { personId, deviceId, cred };
}

function put(cred: string, payload: unknown) {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred, 'x-portal-csrf': '1' }
    : { cookie: cred, 'user-agent': CHROME_UA, 'x-portal-csrf': '1', origin: ORIGIN };
  return app.inject({
    method: 'PUT',
    url: URL_,
    headers,
    payload: payload as Record<string, unknown>,
  });
}

const rows = async () =>
  (await seed.admin.query('SELECT * FROM auth.device_info ORDER BY reported_at')).rows;

describe('PUT /v1/device-info', () => {
  it("two-person leak: a device report is stored for the caller's own device only", async () => {
    const a = await who();
    const b = await who();
    expect((await put(a.cred, body())).statusCode).toBe(204);
    expect(
      (await put(b.cred, body({ appVersion: '1.0.1', pushPermission: 'granted' }))).statusCode,
    ).toBe(204);
    const r = await rows();
    expect(r).toHaveLength(2);
    const ra = r.find((x) => x.device_id === a.deviceId);
    const rb = r.find((x) => x.device_id === b.deviceId);
    expect(ra).toMatchObject({ app_version: '1.1.0', push_permission: 'undetermined', os: 'ios' });
    expect(rb).toMatchObject({ app_version: '1.0.1', push_permission: 'granted' });
  });

  it('role: every role can report its device; a bad body or a web session is 400', async () => {
    for (const role of ROLES) {
      const w = await who('bearer', role);
      expect((await put(w.cred, body())).statusCode).toBe(204);
    }
    const w = await who();
    for (const bad of [
      body({ appVersion: 'latest' }),
      body({ appVersion: '1.1.0'.repeat(10) }),
      body({ build: 'x'.repeat(21) }),
      body({ updateId: 'not-a-uuid' }),
      body({ os: 'windows' }),
      body({ osVersion: '<script>' }),
      body({ pushPermission: 'maybe' }),
      body({ pushCapable: 'yes' }),
      { ...body(), extra: 1 },
      {},
    ])
      expect((await put(w.cred, bad)).statusCode).toBe(400);
    const web = await who('cookie');
    expect((await put(web.cred, body())).statusCode).toBe(400);
    const none = await app.inject({
      method: 'PUT',
      url: URL_,
      headers: { 'x-portal-csrf': '1' },
      payload: body() as Record<string, unknown>,
    });
    expect(none.statusCode).toBe(401);
  });

  it('keeps the latest values, nullable fields stay null, and a repeat does not rewrite the row', async () => {
    const w = await who();
    await put(w.cred, body({ build: null, updateId: null, runtimeVersion: null, osVersion: null }));
    const [first] = await rows();
    expect(first).toMatchObject({
      build: null,
      update_id: null,
      runtime_version: null,
      os_version: null,
    });
    // the same report again: reported_at is not moved
    await put(w.cred, body({ build: null, updateId: null, runtimeVersion: null, osVersion: null }));
    expect((await rows())[0]!.reported_at).toEqual(first.reported_at);
    // a change is written at once
    await put(w.cred, body({ pushPermission: 'granted' }));
    const [second] = await rows();
    expect(second).toMatchObject({ push_permission: 'granted', build: '12' });
    expect(second.reported_at.getTime()).toBeGreaterThan(first.reported_at.getTime());
    // an old unchanged row is refreshed
    await seed.admin.query(`UPDATE auth.device_info SET reported_at = now() - interval '2 hours'`);
    await put(w.cred, body({ pushPermission: 'granted' }));
    const age = await seed.admin.query(
      `SELECT now() - reported_at < interval '1 minute' AS fresh FROM auth.device_info`,
    );
    expect(age.rows[0].fresh).toBe(true);
  });

  it('stores the phone maker and model (09-12-2026), rewrites on change, and accepts apps that send neither', async () => {
    const w = await who();
    await put(w.cred, body());
    expect((await rows())[0]).toMatchObject({ maker: null, model: null });
    expect(
      (await put(w.cred, body({ os: 'android', maker: 'OnePlus', model: 'KB2001' }))).statusCode,
    ).toBe(204);
    expect((await rows())[0]).toMatchObject({ maker: 'OnePlus', model: 'KB2001', os: 'android' });
    for (const bad of [{ model: '<b>x</b>' }, { maker: 'x'.repeat(31) }, { model: '' }])
      expect((await put(w.cred, body(bad))).statusCode).toBe(400);
  });

  it('a removed device takes its row with it', async () => {
    const w = await who();
    await put(w.cred, body());
    await seed.admin.query('DELETE FROM auth.trusted_device WHERE id = $1', [w.deviceId]);
    expect(await rows()).toHaveLength(0);
  });
});
