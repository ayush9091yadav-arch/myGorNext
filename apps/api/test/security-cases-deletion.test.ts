import { randomUUID } from 'node:crypto';
import { DEVICE_COOKIE, LOGIN_COOKIE, type Role, toE164 } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// The worker's real erase (Ruling 504), so "erased" here is exactly what production does.
import { erasePerson } from '../../sync-worker/src/account-deletion/erase.js';
import { Infra } from '../src/infra.js';
import {
  cookieOf,
  freshIp,
  LoginDriver,
  readIssuedCode,
  resetOtpState,
  testMobile,
  wrongCode,
} from './helpers/otp.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Security review 02-12-2026: attack cases against "Delete my account" (Rulings 501-510).
 * Each test is named after the attack it tries. A PASS proves the control holds.
 * Tests marked `VULNERABLE (finding ...)` assert the SAFE behaviour and fail until the fix lands.
 * Every firm, person and number is synthetic; nothing is ever sent (no sender runs in API tests).
 */
let app: NestFastifyApplication;
let seed: Seeder;
let firmA: string;
let login: LoginDriver;

interface Who {
  id: string;
  /** National 10 digits, as typed on the login page. */
  national: string;
  mobile: string;
  cred: string;
  ref: string;
  device: string;
}

function call(
  method: 'GET' | 'POST',
  url: string,
  cred: string | null,
  payload?: unknown,
  extra: Record<string, string | undefined> = {},
) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) headers['cookie'] = cred;
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}
const errCode = (r: { json: () => unknown }) =>
  (r.json() as { error?: { code?: string } }).error?.code;

async function who(role: Role = 'owner', firm = firmA): Promise<Who> {
  const national = testMobile();
  const mobile = toE164(national);
  const id = await seed.person('active', mobile);
  const ref = `PU-${randomUUID().slice(0, 8)}`;
  await seed.admin.query(
    'UPDATE auth.person SET ext_ref = $2, version = version + 1 WHERE id = $1',
    [id, ref],
  );
  await seed.membership(id, firm, role);
  const device = randomUUID();
  const cred = await loginAs(app, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: device,
  });
  return { id, national, mobile, cred, ref, device };
}

async function codeFor(w: Who): Promise<string> {
  const r = await call('POST', '/v1/me/account-deletion/code', w.cred);
  expect(r.statusCode, r.body).toBe(202);
  return readIssuedCode(w.mobile);
}

const requests = async (personId: string) =>
  (await seed.admin.query('SELECT * FROM auth.deletion_request WHERE person_id = $1', [personId]))
    .rows as Record<string, unknown>[];

/**
 * The number waited out its resend gaps (60 seconds, and 3 codes in 15 minutes): the request log
 * rows are aged and the person's deletion-code gap is cleared; nothing else changes (a waiting
 * code stays live).
 */
const waitedAMinute = async (w: Who) => {
  await seed.admin.query(
    `UPDATE otp.request_log SET at = at - interval '16 minutes' WHERE mobile = $1`,
    [w.mobile],
  );
  // ... and the person's own 60-second gap between deletion codes (kept in Redis).
  await app.get(Infra).redis.del(`rate:acctdel:gap:${w.id}`);
};

/** Erases the person with the worker's own code, in one transaction, as the status job does. */
async function erase(w: Who): Promise<void> {
  await seed.sync.query('BEGIN');
  try {
    const out = await erasePerson(
      seed.sync as unknown as pg.PoolClient,
      w.id,
      w.ref,
      'PADR-TEST',
      new Date(),
    );
    expect(out.erased).toBe(true);
    await seed.sync.query('COMMIT');
  } catch (err) {
    await seed.sync.query('ROLLBACK');
    throw err;
  }
}

beforeAll(async () => {
  await useIsolatedDatabase('secrev_deletion');
  seed = await Seeder.open();
  app = await makeApp();
  login = new LoginDriver(app);
  firmA = await seed.firm();
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
  // No Redis wipe: each test has its own person and so its own rate keys; a global wipe would
  // reset the limits of a test running at the same time in another file (shared Redis).
});

describe('account deletion: the fresh code cannot be skipped, guessed, replayed or borrowed', () => {
  it('positive control: the right fresh code stores exactly one request for the session person', async () => {
    const w = await who();
    const c = await codeFor(w);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(r.statusCode, r.body).toBe(201);
    const rows = await requests(w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ person_ref: w.ref, status: 'requested', source: 'web' });
  });

  it('a stolen session alone cannot delete the account: no code, no request', async () => {
    const w = await who();
    for (const body of [
      {},
      { code: '' },
      { code: '00000000' },
      { code: null },
      { confirm: true },
    ]) {
      const r = await call('POST', '/v1/me/account-deletion', w.cred, body);
      expect([400, 422], r.body).toContain(r.statusCode);
    }
    expect(await requests(w.id)).toHaveLength(0);
  });

  it('replayed account-deletion code is refused', async () => {
    const w = await who();
    const c = await codeFor(w);
    expect((await call('POST', '/v1/me/account-deletion', w.cred, { code: c })).statusCode).toBe(
      201,
    );
    // Sales Connect refuses the push for good, so the person may ask again: the attacker who saw
    // the first code replays it.
    await seed.admin.query(
      `UPDATE auth.deletion_request SET push_state = 'refused' WHERE person_id = $1`,
      [w.id],
    );
    const replay = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(replay.statusCode).toBe(422);
    expect(errCode(replay)).toBe('deletion_code_expired');
    // ... also while a fresh code is waiting: the old one is still dead
    await waitedAMinute(w);
    const fresh = await codeFor(w);
    expect(fresh).not.toBe(c);
    const replay2 = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(replay2.statusCode).toBe(422);
    expect(errCode(replay2)).toBe('deletion_code_wrong');
    expect(await requests(w.id)).toHaveLength(1);
  });

  it("another person's valid deletion code does not work on my session", async () => {
    const victim = await who();
    const attacker = await who();
    const victimCode = await codeFor(victim);
    // the attacker has no code of their own waiting
    const a = await call('POST', '/v1/me/account-deletion', attacker.cred, { code: victimCode });
    expect(errCode(a)).toBe('deletion_code_expired');
    // ... and with their own code waiting, the victim's code is simply a wrong guess
    const own = await codeFor(attacker);
    expect(own).not.toBe(victimCode);
    const b = await call('POST', '/v1/me/account-deletion', attacker.cred, { code: victimCode });
    expect(errCode(b)).toBe('deletion_code_wrong');
    expect(await requests(attacker.id)).toHaveLength(0);
    expect(await requests(victim.id)).toHaveLength(0);
  });

  it('naming another person in the body or the query never deletes them', async () => {
    const victim = await who();
    const attacker = await who();
    const c = await codeFor(attacker);
    for (const extra of [
      { personId: victim.id },
      { person_id: victim.id },
      { personRef: victim.ref },
      { mobile: victim.national },
    ]) {
      const r = await call('POST', '/v1/me/account-deletion', attacker.cred, { code: c, ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    const q = await call(
      'POST',
      `/v1/me/account-deletion?personId=${victim.id}&person_id=${victim.id}`,
      attacker.cred,
      { code: c },
    );
    expect(q.statusCode, q.body).toBe(201);
    expect(await requests(victim.id)).toHaveLength(0);
    expect(await requests(attacker.id)).toHaveLength(1);
  });

  it('brute force: three wrong guesses burn the code, then even the right code is refused', async () => {
    const w = await who();
    const c = await codeFor(w);
    let guess = c;
    for (let i = 0; i < 3; i++) {
      guess = wrongCode(guess);
      const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: guess });
      expect(r.statusCode).toBe(422);
    }
    const right = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(right.statusCode).not.toBe(201);
    expect(await requests(w.id)).toHaveLength(0);
  });

  it('brute force: the sixth try in ten minutes is 429, whatever codes were asked for in between', async () => {
    const w = await who();
    let last = 0;
    let guesses = 0;
    for (let round = 0; round < 3 && last !== 429; round++) {
      await waitedAMinute(w);
      let guess = await codeFor(w);
      for (let i = 0; i < 2 && last !== 429; i++) {
        guess = wrongCode(guess);
        last = (await call('POST', '/v1/me/account-deletion', w.cred, { code: guess })).statusCode;
        guesses++;
      }
    }
    expect(last).toBe(429);
    expect(guesses).toBe(6);
    // the right code is refused too while the limit holds
    await waitedAMinute(w);
    const c = await codeFor(w);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    expect(r.statusCode).toBe(429);
    expect(await requests(w.id)).toHaveLength(0);
  });

  it('code flood: a session cannot make more than 5 codes an hour go to the number', async () => {
    const w = await who();
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) {
      await waitedAMinute(w);
      seen.push((await call('POST', '/v1/me/account-deletion/code', w.cred)).statusCode);
    }
    expect(seen).toEqual([202, 202, 202, 202, 202, 429, 429]);
  });

  it('a deletion code cannot be used to sign in on a new device', async () => {
    const w = await who();
    const c = await codeFor(w);
    // The thief of a session asks for the deletion code, somehow learns it, and tries to turn it
    // into a login of their own: no login flow holds this code.
    const noFlow = await login.verify(w.national, c, { ip: freshIp() });
    expect(noFlow.statusCode).not.toBe(200);
    const made = await login.verify(w.national, c, {
      ip: freshIp(),
      cookie: `${LOGIN_COOKIE}=${'A'.repeat(43)}`,
    });
    expect(made.statusCode).not.toBe(200);
    expect(cookieOf(made, '__Host-sid')).toBeUndefined();
  });

  it('a login code for the same number does not confirm a deletion', async () => {
    const w = await who();
    const req = await login.request(w.national, { ip: freshIp() });
    expect(req.statusCode).toBe(202);
    const loginCode = await readIssuedCode(w.mobile);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: loginCode });
    expect(r.statusCode).toBe(422);
    expect(await requests(w.id)).toHaveLength(0);
  });

  it('CSRF: a cross-site form post cannot ask for a code or file a request', async () => {
    const w = await who();
    const before = await seed.admin.query('SELECT count(*)::int AS n FROM otp.challenge');
    for (const extra of [
      { origin: 'https://evil.example' },
      { origin: undefined },
      { 'x-portal-csrf': undefined },
      { origin: 'null' },
      { origin: `${ORIGIN}.evil.example` },
    ] as Record<string, string | undefined>[]) {
      for (const url of [
        '/v1/me/account-deletion/code',
        '/v1/me/account-deletion',
        '/v1/me/account-deletion/cancel',
      ]) {
        const r = await call('POST', url, w.cred, { code: '12345678' }, extra);
        expect(r.statusCode, `${url} ${JSON.stringify(extra)}`).toBe(403);
      }
    }
    const after = await seed.admin.query('SELECT count(*)::int AS n FROM otp.challenge');
    expect(after.rows[0]).toEqual(before.rows[0]);
    // the session survived the forged posts
    expect((await call('GET', '/v1/me/account-deletion', w.cred)).statusCode).toBe(200);
  });

  it('no session: every account-deletion route is 401 and sends nothing', async () => {
    for (const [m, url] of [
      ['GET', '/v1/me/account-deletion'],
      ['POST', '/v1/me/account-deletion/code'],
      ['POST', '/v1/me/account-deletion'],
      ['POST', '/v1/me/account-deletion/cancel'],
      ['POST', '/v1/me/account-deletion/seen'],
    ] as const) {
      expect(
        (await call(m, url, null, m === 'POST' ? { code: '12345678' } : undefined)).statusCode,
      ).toBe(401);
      expect(
        (
          await call(
            m,
            url,
            `__Host-sid=${'B'.repeat(43)}`,
            m === 'POST' ? { code: '12345678' } : undefined,
          )
        ).statusCode,
      ).toBe(401);
    }
    expect((await seed.admin.query('SELECT 1 FROM otp.challenge')).rowCount).toBe(0);
  });

  it('a colleague (even the Owner) cannot cancel or mark seen my request', async () => {
    const me = await who('purchaser');
    const boss = await who('owner');
    const c = await codeFor(me);
    expect((await call('POST', '/v1/me/account-deletion', me.cred, { code: c })).statusCode).toBe(
      201,
    );
    const cancel = await call('POST', '/v1/me/account-deletion/cancel', boss.cred);
    expect(cancel.statusCode).toBe(409);
    await call('POST', '/v1/me/account-deletion/seen', boss.cred);
    const row = (await requests(me.id))[0];
    expect(row).toMatchObject({ cancel_requested_at: null, notice_seen_at: null });
    // the Owner's own state shows nothing of it
    const state = await call('GET', '/v1/me/account-deletion', boss.cred);
    expect(state.json()).toMatchObject({ data: { request: null } });
  });

  it('the API role cannot approve a request or erase anyone by itself (database grants)', async () => {
    const w = await who();
    const c = await codeFor(w);
    expect((await call('POST', '/v1/me/account-deletion', w.cred, { code: c })).statusCode).toBe(
      201,
    );
    const { authPool, apiPool } = app.get(Infra);
    for (const pool of [authPool, apiPool]) {
      await expect(
        pool.query(`UPDATE auth.deletion_request SET status = 'approved' WHERE person_id = $1`, [
          w.id,
        ]),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        pool.query('SELECT auth.erase_login_data($1, $2)', [w.id, w.mobile]),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        pool.query(`UPDATE auth.person SET erased_at = now() WHERE id = $1`, [w.id]),
      ).rejects.toMatchObject({ code: '42501' });
    }
    expect((await requests(w.id))[0]).toMatchObject({ status: 'requested' });
  });
});

describe('account deletion: a third party who only knows the mobile number', () => {
  it('a stranger asking for a login code for my number does not kill my waiting deletion code (finding L1 fixed)', async () => {
    const w = await who();
    const c = await codeFor(w);
    await waitedAMinute(w);
    // Anyone on the internet may type the number on the login page (it answers 202 for any number).
    const stranger = await login.request(w.national, { ip: freshIp() });
    expect(stranger.statusCode).toBe(202);
    const r = await call('POST', '/v1/me/account-deletion', w.cred, { code: c });
    // SAFE: the signed-in person's own code still works.
    expect(r.statusCode, r.body).toBe(201);
  });

  it('a stranger asking for login codes for my number does not stop me asking for a deletion code (finding L1 fixed)', async () => {
    const w = await who();
    const stranger = await login.request(w.national, { ip: freshIp() });
    expect(stranger.statusCode).toBe(202);
    // SAFE: the signed-in person, on their trusted device, still gets their code.
    const r = await call('POST', '/v1/me/account-deletion/code', w.cred);
    expect(r.statusCode, r.body).toBe(202);
  });
});

describe('after the erase (the worker’s real erasePerson)', () => {
  it('erased person cannot log in again: old session, old trusted device, old number', async () => {
    const w = await who();
    // a real web login first, to hold a real trusted-device cookie
    const real = await login.web(w.national, { firmId: firmA });
    expect((await call('GET', '/v1/me', real.cookie)).statusCode).toBe(200);
    await resetOtpState(seed.admin);

    await erase(w);

    // every session is dead: the loginAs one and the real one
    expect((await call('GET', '/v1/me', w.cred)).statusCode).toBe(401);
    expect((await call('GET', '/v1/me', real.cookie)).statusCode).toBe(401);
    // the number answers like any unknown number, and no code is ever issued for it
    const again = await login.request(w.national, {
      ip: freshIp(),
      cookie: `${DEVICE_COOKIE}=${real.tdid}`,
    });
    expect(again.statusCode).toBe(202);
    await expect(readIssuedCode(w.mobile)).rejects.toThrow('no pending send');
    const flow = cookieOf(again, LOGIN_COOKIE) ?? '';
    const v = await login.verify(w.national, '12345678', {
      ip: freshIp(),
      cookie: `${LOGIN_COOKIE}=${flow}; ${DEVICE_COOKIE}=${real.tdid}`,
    });
    expect(v.statusCode).not.toBe(200);
    expect(cookieOf(v, '__Host-sid')).toBeUndefined();
  });

  it('erase leaves no personal data behind: number, name, devices, push, cart, history, codes', async () => {
    const w = await who('purchaser');
    const c = await codeFor(w);
    expect((await call('POST', '/v1/me/account-deletion', w.cred, { code: c })).statusCode).toBe(
      201,
    );
    await erase(w);
    const p = await seed.admin.query(
      `SELECT mobile, display_name, email, status, erased_at IS NOT NULL AS erased, ext_ref
         FROM auth.person WHERE id = $1`,
      [w.id],
    );
    expect(p.rows[0]).toEqual({
      mobile: `erased:${w.id}`,
      display_name: 'Former user',
      email: null,
      status: 'blocked',
      erased: true,
      ext_ref: w.ref,
    });
    // nothing anywhere in the login and OTP tables still names the number
    for (const t of [
      'otp.challenge',
      'otp.request_log',
      'otp.fail_log',
      'otp.number_lock',
      'otp.burnt_code',
      'otp.lock_log',
    ]) {
      const r = await seed.admin.query(`SELECT 1 FROM ${t} WHERE mobile = $1`, [w.mobile]);
      expect(r.rowCount, t).toBe(0);
    }
    for (const t of ['auth.trusted_device', 'auth.membership', 'auth.push_subscription']) {
      const r = await seed.admin.query(`SELECT 1 FROM ${t} WHERE person_id = $1`, [w.id]);
      expect(r.rowCount, t).toBe(0);
    }
    // the full number is in no audit row or alert
    const digits = w.mobile.slice(3);
    const leak = await seed.admin.query(
      `SELECT 'event' AS t FROM audit.event WHERE detail::text LIKE '%' || $1 || '%'
       UNION ALL SELECT 'alert' FROM audit.alert WHERE detail::text LIKE '%' || $1 || '%'`,
      [digits],
    );
    expect(leak.rows).toEqual([]);
  });

  it('an erased person cannot be brought back: not unblocked, not re-numbered, not re-joined to a firm', async () => {
    const w = await who();
    await erase(w);
    // even the worker's own role (the most privileged application role) is refused by the database
    await expect(
      seed.sync.query(`UPDATE auth.person SET status = 'active' WHERE id = $1`, [w.id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      seed.sync.query(`UPDATE auth.person SET mobile = $2 WHERE id = $1`, [w.id, w.mobile]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      seed.sync.query(`UPDATE auth.person SET erased_at = NULL WHERE id = $1`, [w.id]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(seed.membership(w.id, firmA, 'owner')).rejects.toMatchObject({ code: '23514' });
  });

  it('the same mobile number given to a NEW person never opens the erased person’s things', async () => {
    const old = await who('owner');
    const real = await login.web(old.national, { firmId: firmA });
    await resetOtpState(seed.admin);
    await erase(old);
    // GroNext later provisions a new Partner User with the same number, as a Viewer of another firm
    const firmB = await seed.firm();
    const fresh = await seed.person('active', old.mobile);
    await seed.membership(fresh, firmB, 'viewer');
    // the erased person's old trusted-device cookie and session do not sign in as the new person
    expect((await call('GET', '/v1/me', real.cookie)).statusCode).toBe(401);
    const signedIn = await login.web(old.national, { tdid: real.tdid });
    const me = await call('GET', '/v1/me', signedIn.cookie);
    expect(me.statusCode, me.body).toBe(200);
    expect(me.json()).toMatchObject({ role: 'viewer', firm: { id: firmB } });
    expect((me.json() as { firms: unknown[] }).firms).toHaveLength(1);
    // a new device was made: the old device token was not honoured as "trusted"
    expect(signedIn.tdid).not.toBe(real.tdid);
  });
});
