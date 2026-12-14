import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ApiErrorBody,
  DEVICE_COOKIE,
  DeviceList,
  LOGIN_COOKIE,
  Me,
  type Role,
  SCREEN_CAPTURE_HOURLY_CAP,
  SESSION_COOKIE,
  SwitchFirmResponse,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Infra } from '../src/infra.js';
import { MeController } from '../src/me/me.controller.js';
import { makeApp, ORIGIN } from './helpers.js';
import { cookieOf, LoginDriver, readIssuedCode, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

const ROLES: readonly Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;
let firmA: string;
let firmB: string;
let firmC: string;

beforeAll(async () => {
  // Own database: the device-deletion test calls request_otp/verify_otp.
  await useIsolatedDatabase('me');
  seed = await Seeder.open();
  app = await makeApp({ TRUST_PROXY_HEADER: 'cf-connecting-ip' });
  login = new LoginDriver(app);
  firmA = await seed.firm();
  firmB = await seed.firm();
  firmC = await seed.firm();
  // /v1/home/credit is only an authenticated probe here: a sync time ahead of every (faked)
  // clock in this file keeps it inside the 24-hour rule (Ruling R14).
  const syncedAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
  await seed.snapshot(firmA, { outstanding: '100', overdue: '10', syncedAt });
  await seed.snapshot(firmB, { outstanding: '200', overdue: '20', syncedAt });
  await seed.snapshot(firmC, { outstanding: '300', overdue: '30', syncedAt });
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

/** Cookie (`__Host-sid=...`) or `Bearer <sid>`; sends what a real client would. */
function call(
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  cred: string,
  payload?: Record<string, unknown>,
) {
  const bearer = cred.startsWith('Bearer ');
  const headers: Record<string, string> = bearer
    ? { authorization: cred }
    : { cookie: cred, 'user-agent': CHROME_UA };
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    if (!bearer) headers['origin'] = ORIGIN;
  }
  return app.inject({ method, url, headers, ...(payload !== undefined && { payload }) });
}

const credit = (cred: string) => call('GET', '/v1/home/credit', cred);

/** A person with the given role in each firm. */
const mobiles = new Map<string, string>();
async function person(role: Role = 'owner', firms: string[] = [firmA]): Promise<string> {
  const mobile = testMobile();
  const id = await seed.person('active', toE164(mobile));
  mobiles.set(id, mobile);
  for (const f of firms) await seed.membership(id, f, role);
  return id;
}

/** A trusted device row, created `hoursAgo` hours ago. */
async function device(
  personId: string,
  o: { hoursAgo?: number; label?: string; acknowledged?: boolean } = {},
): Promise<string> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO auth.trusted_device
       (person_id, token_hash, label, ua_family, created_at, last_used_at, acknowledged_at)
     VALUES ($1, $2, $3, 'chrome', now() - make_interval(hours => $4),
             now() - make_interval(hours => $4), CASE WHEN $5 THEN now() END)
     RETURNING id`,
    [
      personId,
      randomBytes(32),
      o.label ?? 'Chrome on Windows',
      o.hoursAgo ?? 0,
      o.acknowledged ?? false,
    ],
  );
  return r.rows[0]?.id ?? '';
}

async function session(
  personId: string,
  deviceId: string,
  o: { role?: Role; firmId?: string; transport?: 'cookie' | 'bearer' } = {},
): Promise<string> {
  return loginAs(app, {
    personId,
    firmId: o.firmId ?? firmA,
    role: o.role ?? 'owner',
    kind: 'pc',
    deviceId,
    ...(o.transport !== undefined && { transport: o.transport }),
  });
}

const auditCount = async (personId: string, action: string): Promise<number> => {
  const r = await seed.admin.query<{ n: string }>(
    'SELECT count(*) AS n FROM audit.event WHERE actor_person_id = $1 AND action = $2',
    [personId, action],
  );
  return Number(r.rows[0]?.n ?? 0);
};

describe('GET /v1/me', () => {
  it("two-person leak: me never shows another person's devices", async () => {
    const a = await person();
    const b = await person('viewer', [firmB]);
    const aDev = await device(a, { hoursAgo: 24 * 10 });
    await device(b, { hoursAgo: 24 * 10 });
    await device(b, { hoursAgo: 1, label: 'Firefox on Linux' });
    const res = await call('GET', '/v1/me', await session(a, aDev));
    expect(res.statusCode).toBe(200);
    const me = Me.parse(res.json());
    expect(me).toEqual({
      displayName: 'Test',
      mobileLast4: mobiles.get(a)?.slice(-4),
      // owner 28-11: the own mobile (the customer card default), never the other person's
      mobile: `+91${mobiles.get(a)}`,
      firm: { id: firmA, name: 'Test Firm', code: expect.stringMatching(/^TST-/) as string },
      role: 'owner',
      // Ruling 433: each firm carries its card code (for "Choose firm"); no city (no source)
      firms: [
        {
          id: firmA,
          name: 'Test Firm',
          role: 'owner',
          code: expect.stringMatching(/^TST-/) as string,
        },
      ],
      newDevice: null,
      features: { deliveries: false, messages: false, ordering: false, push: false },
    });
    const raw = JSON.stringify(res.json());
    expect(raw).not.toContain(firmB);
    expect(raw).not.toContain(b);
    // owner 28-11: a person gets their OWN mobile (the customer card's default phone), never
    // another person's
    expect(raw).not.toContain(mobiles.get(b) ?? 'none');
  });

  it('me reports the deliveries feature', async () => {
    const p = await person();
    const dev = await device(p);
    // Off by default (and in the read-only pilot): the web shows no Deliveries entry.
    const off = await call('GET', '/v1/me', await session(p, dev));
    expect((off.json() as { features: unknown }).features).toEqual({
      deliveries: false,
      messages: false,
      ordering: false,
      push: false,
    });
    const on = await makeApp({
      TRUST_PROXY_HEADER: 'cf-connecting-ip',
      PILOT_READ_ONLY: 'false',
      DELIVERIES_ENABLED: 'true',
    });
    try {
      const cred = await loginAs(on, {
        personId: p,
        firmId: firmA,
        role: 'owner',
        kind: 'pc',
        deviceId: dev,
      });
      const res = await on.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: cred, 'user-agent': CHROME_UA },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { features: unknown }).features).toEqual({
        deliveries: true,
        messages: false,
        ordering: false,
        push: false,
      });
    } finally {
      await on.close();
    }
  });

  it('role: every role can read me', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const res = await call('GET', '/v1/me', await session(p, await device(p), { role }));
      expect(res.statusCode, role).toBe(200);
      expect(Me.parse(res.json()).role, role).toBe(role);
    }
    expect((await app.inject({ method: 'GET', url: '/v1/me' })).statusCode).toBe(401);
  });

  it('new-device banner shows on the older device until acknowledged', async () => {
    const p = await person();
    const older = await device(p, { hoursAgo: 24 * 10 });
    const newer = await device(p, { hoursAgo: 2, label: 'Safari on iPhone' });
    // a new device created more than 72 h ago is no longer news
    await device(p, { hoursAgo: 80, label: 'Edge on Windows' });
    const onOlder = await session(p, older);
    const onNewer = await session(p, newer);
    const meOlder = Me.parse((await call('GET', '/v1/me', onOlder)).json());
    expect(meOlder.newDevice).toMatchObject({ id: newer, label: 'Safari on iPhone' });
    // the new device itself is not told about the older one
    expect(Me.parse((await call('GET', '/v1/me', onNewer)).json()).newDevice).toBeNull();
    const ack = await call('POST', `/v1/me/devices/${newer}/ack`, onOlder);
    expect(ack.statusCode).toBe(204);
    expect(Me.parse((await call('GET', '/v1/me', onOlder)).json()).newDevice).toBeNull();
  });
});

describe('new-device banner window (owner 11-12-2026: 24 h)', () => {
  it('shows at 23 h, hidden at 25 h, answer still works, Devices list unaffected', async () => {
    const p = await person();
    const older = await device(p, { hoursAgo: 24 * 10 });
    const at23 = await device(p, { hoursAgo: 23, label: 'Safari on iPhone' });
    const onOlder = await session(p, older);
    expect(Me.parse((await call('GET', '/v1/me', onOlder)).json()).newDevice).toMatchObject({
      id: at23,
    });
    // "It was me" and "Log it out" still work inside the window
    expect((await call('POST', `/v1/me/devices/${at23}/ack`, onOlder)).statusCode).toBe(204);
    expect(Me.parse((await call('GET', '/v1/me', onOlder)).json()).newDevice).toBeNull();

    const p2 = await person();
    const older2 = await device(p2, { hoursAgo: 24 * 10 });
    const at25 = await device(p2, { hoursAgo: 25, label: 'Edge on Windows' });
    const onOlder2 = await session(p2, older2);
    expect(Me.parse((await call('GET', '/v1/me', onOlder2)).json()).newDevice).toBeNull();
    // the device is still listed, and can still be logged out
    const list = DeviceList.parse((await call('GET', '/v1/me/devices', onOlder2)).json());
    expect(list.devices.map((d) => d.id)).toContain(at25);
    expect((await call('DELETE', `/v1/me/devices/${at25}`, onOlder2)).statusCode).toBe(204);
  });
});

describe('POST /v1/me/devices/:id/seen', () => {
  it('marks the notice seen: it does not come back, the device stays listed and unacknowledged', async () => {
    const p = await person();
    const older = await device(p, { hoursAgo: 24 * 10 });
    const fresh = await device(p, { hoursAgo: 1, label: 'Safari on iPhone' });
    const onOlder = await session(p, older);
    expect(Me.parse((await call('GET', '/v1/me', onOlder)).json()).newDevice).toMatchObject({
      id: fresh,
    });
    expect((await call('POST', `/v1/me/devices/${fresh}/seen`, onOlder)).statusCode).toBe(204);
    expect(Me.parse((await call('GET', '/v1/me', onOlder)).json()).newDevice).toBeNull();
    const list = DeviceList.parse((await call('GET', '/v1/me/devices', onOlder)).json());
    expect(list.devices.map((d) => d.id)).toContain(fresh);
    const row = await seed.admin.query<{ a: Date | null; s: Date | null }>(
      'SELECT acknowledged_at AS a, banner_seen_at AS s FROM auth.trusted_device WHERE id = $1',
      [fresh],
    );
    expect(row.rows[0]?.a).toBeNull();
    expect(row.rows[0]?.s).not.toBeNull();
    expect((await call('DELETE', `/v1/me/devices/${fresh}`, onOlder)).statusCode).toBe(204);
  });

  it("two-person leak: a person cannot mark another person's device seen", async () => {
    const a = await person();
    const b = await person();
    const aDev = await device(a, { hoursAgo: 5 });
    const bDev = await device(b, { hoursAgo: 1 });
    const onA = await session(a, aDev);
    expect((await call('POST', `/v1/me/devices/${aDev}/seen`, onA)).statusCode).toBe(404);
    expect((await call('POST', `/v1/me/devices/${bDev}/seen`, onA)).statusCode).toBe(404);
  });

  it('role: every role can mark its own device seen', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const old = await device(p, { hoursAgo: 24 * 10 });
      const fresh = await device(p, { hoursAgo: 1 });
      const s = await session(p, old, { role });
      expect((await call('POST', `/v1/me/devices/${fresh}/seen`, s)).statusCode, role).toBe(204);
    }
  });
});

describe('GET /v1/me/devices', () => {
  it("two-person leak: devices never shows another person's devices", async () => {
    const a = await person();
    const b = await person();
    const a1 = await device(a, { hoursAgo: 5 });
    const a2 = await device(a, { hoursAgo: 1 });
    await device(b);
    const res = await call('GET', '/v1/me/devices', await session(a, a1));
    expect(res.statusCode).toBe(200);
    const list = DeviceList.parse(res.json());
    expect(list.devices.map((d) => d.id)).toEqual([a2, a1]);
    expect(list.devices.map((d) => d.current)).toEqual([false, true]);
    expect(Object.keys(res.json<{ devices: object[] }>().devices[0] ?? {}).sort()).toEqual([
      'city',
      'createdAt',
      'current',
      'id',
      'kind',
      'label',
      'lastUsedAt',
    ]);
  });

  it('role: every role can read devices', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const d = await device(p);
      const res = await call('GET', '/v1/me/devices', await session(p, d, { role }));
      expect(res.statusCode, role).toBe(200);
      expect(
        DeviceList.parse(res.json()).devices.map((x) => x.id),
        role,
      ).toEqual([d]);
    }
  });
});

describe('DELETE /v1/me/devices/:id', () => {
  it("two-person leak: a person cannot delete another person's device", async () => {
    const a = await person();
    const b = await person();
    const aDev = await device(a);
    const bDev = await device(b);
    const sa = await session(a, aDev);
    const sb = await session(b, bDev);
    for (const id of [bDev, randomUUID(), 'not-a-uuid']) {
      const res = await call('DELETE', `/v1/me/devices/${id}`, sa);
      expect(res.statusCode, id).toBe(404);
    }
    expect((await credit(sb)).statusCode).toBe(200);
    const left = await seed.admin.query('SELECT 1 FROM auth.trusted_device WHERE id = $1', [bDev]);
    expect(left.rowCount).toBe(1);
  });

  it('role: every role can delete its own device', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const keep = await device(p);
      const drop = await device(p);
      const res = await call('DELETE', `/v1/me/devices/${drop}`, await session(p, keep, { role }));
      expect(res.statusCode, role).toBe(204);
      expect(await auditCount(p, 'device.removed'), role).toBe(1);
    }
  });

  it('removing a device ends its sessions on the next request', async () => {
    const p = await person();
    const here = await device(p);
    const there = await device(p);
    const mine = await session(p, here);
    const theirs = await session(p, there);
    const theirsApp = await session(p, there, { transport: 'bearer' });
    expect((await credit(theirs)).statusCode).toBe(200);
    const res = await call('DELETE', `/v1/me/devices/${there}`, mine);
    expect(res.statusCode).toBe(204);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await credit(theirs)).statusCode).toBe(401);
    expect((await credit(theirsApp)).statusCode).toBe(401);
    expect((await credit(mine)).statusCode).toBe(200);
    // removing the current device also clears this browser's cookies
    const self = await call('DELETE', `/v1/me/devices/${here}`, mine);
    expect(self.statusCode).toBe(204);
    expect(self.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
      value: '',
      maxAge: 0,
    });
    expect(self.cookies.find((c) => c.name === DEVICE_COOKIE)).toMatchObject({
      value: '',
      maxAge: 0,
    });
    expect((await credit(mine)).statusCode).toBe(401);
  });

  it('deleting a device voids its live trusted code, so it cannot pass as a new-device code', async () => {
    const mobile = testMobile();
    const p = await seed.person('active', toE164(mobile));
    await seed.membership(p, firmA, 'owner');
    const first = await login.web(mobile);
    // a trusted-device code is now live for this device
    const req = await login.request(mobile, { cookie: `${DEVICE_COOKIE}=${first.tdid}` });
    expect(req.statusCode).toBe(202);
    const flow = cookieOf(req, LOGIN_COOKIE) ?? '';
    const code = await readIssuedCode(mobile);
    const devs = DeviceList.parse((await call('GET', '/v1/me/devices', first.cookie)).json());
    const current = devs.devices.find((d) => d.current);
    expect(current).toBeDefined();
    const del = await call('DELETE', `/v1/me/devices/${current?.id ?? ''}`, first.cookie);
    expect(del.statusCode).toBe(204);
    // without the void, the FK's SET NULL would let this verify as a new-device login
    const ver = await login.verify(mobile, code, { cookie: `${LOGIN_COOKIE}=${flow}` });
    expect(ver.statusCode).toBe(401);
    expect(errorOf(ver).code).toBe('otp_expired');
  });
});

describe('POST /v1/me/devices/:id/ack', () => {
  it("two-person leak: a person cannot ack another person's device", async () => {
    const a = await person();
    const b = await person();
    const aDev = await device(a, { hoursAgo: 24 * 10 });
    await device(b, { hoursAgo: 24 * 10 });
    const bNew = await device(b, { hoursAgo: 1 });
    const res = await call('POST', `/v1/me/devices/${bNew}/ack`, await session(a, aDev));
    expect(res.statusCode).toBe(404);
    const r = await seed.admin.query<{ at: Date | null }>(
      'SELECT acknowledged_at AS at FROM auth.trusted_device WHERE id = $1',
      [bNew],
    );
    expect(r.rows[0]?.at).toBeNull();
  });

  it('role: every role can ack its own device', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const old = await device(p, { hoursAgo: 24 * 10 });
      const fresh = await device(p, { hoursAgo: 1 });
      const s = await session(p, old, { role });
      expect((await call('POST', `/v1/me/devices/${fresh}/ack`, s)).statusCode, role).toBe(204);
      expect((await call('POST', `/v1/me/devices/${fresh}/ack`, s)).statusCode, role).toBe(204);
    }
  });
});

describe('POST /v1/me/firm', () => {
  it('two-firm user: switch rotates the session and refuses foreign firms', async () => {
    const p = await person('owner', [firmA, firmB]);
    const d = await device(p);
    const old = await session(p, d);
    const foreign = await call('POST', '/v1/me/firm', old, { firmId: firmC });
    expect(foreign.statusCode).toBe(403);
    expect(errorOf(foreign).code).toBe('forbidden');
    expect(foreign.headers['set-cookie']).toBeUndefined();
    // the session is unchanged after a refused switch
    expect((await credit(old)).json()).toMatchObject({ data: { outstanding: 100 } });

    const res = await call('POST', '/v1/me/firm', old, { firmId: firmB });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ firm: { id: firmB, name: 'Test Firm' }, role: 'owner' });
    const sid = cookieOf(res, SESSION_COOKIE) ?? '';
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const next = `${SESSION_COOKIE}=${sid}`;
    expect((await credit(old)).statusCode).toBe(401);
    const c = await credit(next);
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ data: { outstanding: 200 } });
    expect(Me.parse((await call('GET', '/v1/me', next)).json()).firm.id).toBe(firmB);
    expect(await auditCount(p, 'firm.switch')).toBe(1);
  });

  it('role: every role can switch to its own other firm', async () => {
    for (const role of ROLES) {
      const p = await person(role, [firmA, firmB]);
      const bearer = await session(p, await device(p), { role, transport: 'bearer' });
      const res = await call('POST', '/v1/me/firm', bearer, { firmId: firmB });
      expect(res.statusCode, role).toBe(200);
      expect(res.headers['set-cookie'], role).toBeUndefined();
      const token = res.json<{ token?: string }>().token ?? '';
      expect(token, role).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect((await credit(bearer)).statusCode, role).toBe(401);
      const c = await credit(`Bearer ${token}`);
      expect(c.statusCode, role).toBe(200);
      expect(c.json(), role).toMatchObject({ data: { outstanding: 200 } });
    }
  });
});

describe('POST /v1/me/logout-all', () => {
  it("two-person leak: logout-all ends only the caller's sessions", async () => {
    const a = await person();
    const b = await person();
    const sa = await session(a, await device(a));
    const sb = await session(b, await device(b));
    expect((await call('POST', '/v1/me/logout-all', sa)).statusCode).toBe(204);
    expect((await credit(sa)).statusCode).toBe(401);
    expect((await credit(sb)).statusCode).toBe(200);
  });

  it('role: every role can log out all devices', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const s = await session(p, await device(p), { role });
      const res = await call('POST', '/v1/me/logout-all', s);
      expect(res.statusCode, role).toBe(204);
      expect(await auditCount(p, 'sessions.logout_all'), role).toBe(1);
    }
  });

  it('logout-all ends every session of the person, including ones created on other devices', async () => {
    const p = await person();
    const d1 = await device(p);
    const d2 = await device(p);
    const here = await session(p, d1);
    const otherBrowser = await session(p, d2);
    const otherApp = await session(p, d2, { transport: 'bearer' });
    const res = await call('POST', '/v1/me/logout-all', here);
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
      value: '',
      maxAge: 0,
    });
    for (const s of [here, otherBrowser, otherApp]) expect((await credit(s)).statusCode).toBe(401);
    // trusted devices stay
    const left = await seed.admin.query('SELECT 1 FROM auth.trusted_device WHERE person_id = $1', [
      p,
    ]);
    expect(left.rowCount).toBe(2);
  });
});

// Ruling 455: the admin's "clear everyone's cache" (admin cache:clear-everyone).
describe('GET /v1/me: clearCache', () => {
  const setEpoch = async (n: number) => {
    await seed.admin.query('UPDATE auth.login_control SET cache_epoch = $1 WHERE id = 1', [n]);
    app.get(MeController).forgetCacheEpoch();
  };
  const me = (cred: string) => call('GET', '/v1/me', cred);
  afterAll(async () => setEpoch(0));

  it('nothing to clear until the admin asks; then once per session, web and app', async () => {
    await setEpoch(0);
    const p = await person();
    const web = await session(p, await device(p));
    const appS = await session(p, await device(p), { transport: 'bearer' });
    let r = await me(web);
    expect(r.json()).not.toHaveProperty('clearCache');
    expect(r.headers['clear-site-data']).toBeUndefined();

    await setEpoch(1);
    for (const cred of [web, appS]) {
      r = await me(cred);
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ clearCache: true });
      // the browser's cache only: never the cookies or storage, so the session stays
      expect(r.headers['clear-site-data']).toBe('"cache"');
      r = await me(cred);
      expect(r.json()).not.toHaveProperty('clearCache');
      expect(r.headers['clear-site-data']).toBeUndefined();
    }
    expect((await credit(web)).statusCode).toBe(200);

    // asked again: every session clears once more
    await setEpoch(2);
    expect((await me(web)).json()).toMatchObject({ clearCache: true });
    expect((await me(web)).json()).not.toHaveProperty('clearCache');
  });

  it('two-person leak: one session clearing does not mark another person or session', async () => {
    await setEpoch(3);
    const a = await person();
    const b = await person();
    const sa = await session(a, await device(a));
    const sb = await session(b, await device(b));
    expect((await me(sa)).json()).toMatchObject({ clearCache: true });
    expect((await me(sb)).json()).toMatchObject({ clearCache: true });
    expect((await me(sa)).json()).not.toHaveProperty('clearCache');
  });
});

// Ruling 221: the app's screenshot report.
describe('POST /v1/me/screen-capture', () => {
  const shot = { screen: 'ledger', platform: 'ios' } as const;
  const shots = async (personId: string) =>
    (
      await seed.admin.query<{ firm_id: string; detail: Record<string, string> }>(
        `SELECT firm_id, detail FROM audit.event
          WHERE actor_person_id = $1 AND action = 'app.screenshot' ORDER BY id`,
        [personId],
      )
    ).rows;

  it('two-firm leak: a screenshot is logged for the session person and firm only', async () => {
    const a = await person('owner', [firmA, firmB]);
    const b = await person('owner', [firmA]);
    const dev = await device(a);
    const s = await session(a, dev, { firmId: firmB, transport: 'bearer' });
    const res = await call('POST', '/v1/me/screen-capture', s, shot);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    // ids, the screen and the platform only: never a figure, a document or the raw body
    expect(await shots(a)).toEqual([
      { firm_id: firmB, detail: { screen: 'ledger', platform: 'ios', sessionDeviceId: dev } },
    ]);
    expect(await shots(b)).toEqual([]);
    const other = await seed.admin.query(
      `SELECT 1 FROM audit.event WHERE action = 'app.screenshot' AND firm_id = $1
          AND actor_person_id = $2`,
      [firmA, a],
    );
    expect(other.rowCount).toBe(0);
  });

  it('role: every role can report a screenshot; a bad body is 400; no session is 401', async () => {
    for (const role of ROLES) {
      const p = await person(role);
      const s = await session(p, await device(p), { role, transport: 'bearer' });
      const res = await call('POST', '/v1/me/screen-capture', s, {
        screen: 'home',
        platform: 'android',
      });
      expect(res.statusCode, role).toBe(204);
      expect(await auditCount(p, 'app.screenshot'), role).toBe(1);
    }
    const p = await person();
    const s = await session(p, await device(p), { transport: 'bearer' });
    for (const bad of [
      {},
      { screen: 'notifications', platform: 'ios' },
      { screen: 'home', platform: 'web' },
      { screen: 'home', platform: 'ios', extra: 'x' },
    ]) {
      const res = await call('POST', '/v1/me/screen-capture', s, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(errorOf(res).code).toBe('bad_request');
    }
    expect(await auditCount(p, 'app.screenshot')).toBe(0);
    const anon = await app.inject({
      method: 'POST',
      url: '/v1/me/screen-capture',
      headers: { 'x-portal-csrf': '1', 'content-type': 'application/json' },
      payload: JSON.stringify(shot),
    });
    expect(anon.statusCode).toBe(401);
  });

  it('at most the hourly cap is written per person on a device; more answer 204 unwritten', async () => {
    const p = await person();
    const dev = await device(p);
    const s = await session(p, dev, { transport: 'bearer' });
    for (let i = 0; i < SCREEN_CAPTURE_HOURLY_CAP + 3; i++) {
      const res = await call('POST', '/v1/me/screen-capture', s, shot);
      expect(res.statusCode, String(i)).toBe(204);
    }
    expect(await auditCount(p, 'app.screenshot')).toBe(SCREEN_CAPTURE_HOURLY_CAP);
    // deep review L1: a new sid on the same device (a sign-in again, a store switch) does not
    // start the budget again...
    const again = await session(p, dev, { transport: 'bearer' });
    expect((await call('POST', '/v1/me/screen-capture', again, shot)).statusCode).toBe(204);
    expect(await auditCount(p, 'app.screenshot')).toBe(SCREEN_CAPTURE_HOURLY_CAP);
    // ...but another device of the same person has its own
    const other = await session(p, await device(p), { transport: 'bearer' });
    expect((await call('POST', '/v1/me/screen-capture', other, shot)).statusCode).toBe(204);
    expect(await auditCount(p, 'app.screenshot')).toBe(SCREEN_CAPTURE_HOURLY_CAP + 1);
    // the counter is keyed by person and device, never by the sid or its hash
    const sid = s.slice('Bearer '.length);
    const redis = app.get(Infra).redis;
    const hash = createHash('sha256').update(sid).digest('hex');
    expect(await redis.exists(`rate:shot:${sid}`, `rate:shot:${hash}`)).toBe(0);
    expect(Number(await redis.get(`rate:shot:${p}:${dev}`))).toBe(SCREEN_CAPTURE_HOURLY_CAP + 4);
    expect(await redis.ttl(`rate:shot:${p}:${dev}`)).toBeGreaterThan(3500);
  });
});

describe('me review fixes', () => {
  it('a newer device can ack neither itself nor an older new device; the older one still sees the banner', async () => {
    const p = await person();
    const old = await device(p, { hoursAgo: 24 * 10 });
    const n1 = await device(p, { hoursAgo: 2, label: 'Safari on iPhone' });
    const n2 = await device(p, { hoursAgo: 1, label: 'Firefox on Linux' });
    const onN2 = await session(p, n2);
    // acking its own current device would silence the "New login, Block?" banner
    expect((await call('POST', `/v1/me/devices/${n2}/ack`, onN2)).statusCode).toBe(404);
    // n1 is newer than the old device but enrolled before n2: n2 may not ack it either
    expect((await call('POST', `/v1/me/devices/${n1}/ack`, onN2)).statusCode).toBe(404);
    const acked = await seed.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM auth.trusted_device WHERE person_id = $1 AND acknowledged_at IS NOT NULL',
      [p],
    );
    expect(acked.rows[0]?.n).toBe('0');
    const onOld = await session(p, old);
    expect(Me.parse((await call('GET', '/v1/me', onOld)).json()).newDevice).toMatchObject({
      id: n2,
    });
    // a device enrolled before the acked one may ack it
    const onN1 = await session(p, n1);
    expect((await call('POST', `/v1/me/devices/${n2}/ack`, onN1)).statusCode).toBe(204);
    // n1 itself is still news on the old device
    expect(Me.parse((await call('GET', '/v1/me', onOld)).json()).newDevice).toMatchObject({
      id: n1,
    });
  });

  it('GET /v1/me with a firm gone destroys the session and clears the cookie', async () => {
    const firm = await seed.firm();
    const p = await person('owner', [firm]);
    const s = await session(p, await device(p), { firmId: firm });
    expect((await call('GET', '/v1/me', s)).statusCode).toBe(200);
    // a firm deactivation does not notify the cache, so the guard still passes for up to 15 s
    await seed.sync.query('UPDATE core.firm SET active = false WHERE id = $1', [firm]);
    const res = await call('GET', '/v1/me', s);
    expect(res.statusCode).toBe(401);
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toMatchObject({
      value: '',
      maxAge: 0,
    });
    const key = `sess:${createHash('sha256')
      .update(s.slice(SESSION_COOKIE.length + 1))
      .digest('hex')}`;
    expect(await app.get(Infra).redis.exists(key)).toBe(0);
  });

  it('a failed firm.switch audit hands out no session; asking again gives one, with its audit row (Ruling 543)', async () => {
    const p = await person('owner', [firmA, firmB]);
    const s = await session(p, await device(p));
    const pool = app.get(Infra).authPool;
    const real = pool.query.bind(pool) as (...a: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      const sql = typeof args[0] === 'string' ? args[0] : '';
      if (sql.includes('audit.event')) return Promise.reject(new Error('audit down'));
      return real(...args);
    }) as typeof pool.query);
    try {
      const res = await call('POST', '/v1/me/firm', s, { firmId: firmB });
      expect(res.statusCode).toBe(500);
      // The audit row is written after the rotation (so a lost race leaves no row); when it
      // cannot be written no session id is handed out.
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await auditCount(p, 'firm.switch')).toBe(0);
    } finally {
      spy.mockRestore();
    }
    // The client still holds the old id: it is "replaced", not "ended", and the same switch
    // asked again is answered, now with its audit row.
    const late = await credit(s);
    expect(late.statusCode).toBe(401);
    expect(late.json()).toMatchObject({ error: { code: 'session_rotated' } });
    expect(late.headers['set-cookie']).toBeUndefined();
    const again = await call('POST', '/v1/me/firm', s, { firmId: firmB });
    expect(again.statusCode).toBe(200);
    expect(await auditCount(p, 'firm.switch')).toBe(1);
    const fresh = again.cookies.find((c) => c.name === SESSION_COOKIE);
    const c = await credit(`${SESSION_COOKIE}=${fresh?.value ?? ''}`);
    expect(c.statusCode).toBe(200);
    expect(c.json()).toMatchObject({ data: { outstanding: 200 } });
  });

  it('the firm switch response matches the shared contract', async () => {
    const p = await person('viewer', [firmA, firmB]);
    const s = await session(p, await device(p), { role: 'viewer' });
    const res = await call('POST', '/v1/me/firm', s, { firmId: firmB });
    expect(SwitchFirmResponse.parse(res.json())).toEqual({
      firm: { id: firmB, name: 'Test Firm' },
      role: 'viewer',
    });
  });
});
