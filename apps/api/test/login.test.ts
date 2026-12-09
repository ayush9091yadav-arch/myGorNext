import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  ApiErrorBody,
  DEVICE_COOKIE,
  LOGIN_COOKIE,
  LoginStep,
  OTP_BURNT_CODES_LOCK,
  OTP_LOCK_STEPS_SECONDS,
  OTP_TRIES_PER_CODE,
  OtpRequestResponse,
  PRIVACY_NOTICE,
  SESSION_COOKIE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonVersionCache } from '../src/auth/person-version.cache.js';
import { TURNSTILE, type TurnstileVerifier } from '../src/auth/turnstile.js';
import { Infra } from '../src/infra.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp } from './helpers.js';
import {
  APP_UA,
  cookieOf,
  freshIp,
  LoginDriver,
  readIssuedCode,
  resetOtpState,
  testMobile,
  wrongCode,
} from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';
import { UA } from './helpers/ua.js';

const OVER = { TRUST_PROXY_HEADER: 'cf-connecting-ip' };
const CREDIT = '/v1/home/credit';
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;
let firmA: string;
let firmB: string;

beforeAll(async () => {
  // Own database: request_otp/verify_otp counters are shared by every mobile.
  await useIsolatedDatabase('login');
  seed = await Seeder.open();
  app = await makeApp(OVER);
  login = new LoginDriver(app);
  firmA = await seed.firm();
  firmB = await seed.firm();
  // /v1/home/credit is only an authenticated probe here: a sync time ahead of every (faked)
  // clock in this file keeps it inside the 24-hour rule (Ruling R14).
  const syncedAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
  await seed.snapshot(firmA, { outstanding: '100', overdue: '10', syncedAt });
  await seed.snapshot(firmB, { outstanding: '200', overdue: '20', syncedAt });
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
});

afterAll(async () => {
  await app.close();
  await seed.close();
});

/** An active person with an active membership; returns the 10-digit mobile and id. */
async function partner(
  o: { firms?: string[]; role?: 'owner' | 'viewer'; privacy?: boolean } = {},
): Promise<{ mobile: string; personId: string }> {
  const mobile = testMobile();
  const personId = await seed.person('active', toE164(mobile));
  for (const f of o.firms ?? [firmA]) await seed.membership(personId, f, o.role ?? 'owner');
  if (o.privacy === true)
    await seed.sync.query(
      'UPDATE auth.person SET privacy_version = $2, privacy_accepted_at = now() WHERE id = $1',
      [personId, PRIVACY_NOTICE.version],
    );
  return { mobile, personId };
}

const credit = (cookie: string, ua: string = CHROME_UA) =>
  app.inject({ method: 'GET', url: CREDIT, headers: { cookie, 'user-agent': ua } });

const countRows = async (sql: string, args: unknown[]): Promise<number> => {
  const r = await seed.admin.query<{ n: string }>(sql, args);
  return Number(r.rows[0]?.n ?? 0);
};

describe('login', () => {
  it('a code request logs where its time went: milliseconds and outcome, never the number, code or token', async () => {
    const lines: string[] = [];
    const logged = await makeApp(OVER, { write: (l: string) => void lines.push(l) });
    try {
      const { mobile } = await partner();
      const req = await new LoginDriver(logged).request(mobile);
      expect(req.statusCode).toBe(202);
      const timing = lines
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l['msg'] === 'otp.request timing');
      expect(timing).toMatchObject({ outcome: 'accepted', client: 'web' });
      for (const k of ['totalMs', 'turnstileMs', 'dbMs']) expect(typeof timing?.[k]).toBe('number');
      const all = lines.join('\n');
      expect(all).not.toContain(mobile);
      expect(all).not.toMatch(/turnstileToken|fake-pass/);
    } finally {
      await logged.close();
    }
  });

  it('web login end to end', async () => {
    const { mobile, personId } = await partner();
    const req = await login.request(mobile);
    expect(req.statusCode).toBe(202);
    expect(OtpRequestResponse.parse(req.json())).toEqual({
      resendAfterSeconds: 60,
      codeLength: 6,
    });
    const flowCookie = req.cookies.find((c) => c.name === LOGIN_COOKIE);
    expect(flowCookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 600,
    });
    expect(flowCookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const cookie = `${LOGIN_COOKIE}=${flowCookie?.value ?? ''}`;

    const code = await readIssuedCode(mobile);
    const ver = await login.verify(mobile, code, { cookie });
    expect(ver.statusCode).toBe(200);
    expect(LoginStep.parse(ver.json())).toEqual({ next: 'privacy', privacy: PRIVACY_NOTICE });

    const done = await login.complete({ acceptPrivacyVersion: PRIVACY_NOTICE.version }, { cookie });
    expect(done.statusCode).toBe(200);
    expect(LoginStep.parse(done.json())).toEqual({
      next: 'done',
      firm: { id: firmA, name: 'Test Firm' },
    });
    const sid = done.cookies.find((c) => c.name === SESSION_COOKIE);
    const tdid = done.cookies.find((c) => c.name === DEVICE_COOKIE);
    const cleared = done.cookies.find((c) => c.name === LOGIN_COOKIE);
    expect(sid).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
    expect(tdid).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 90 * 24 * 3600,
    });
    expect(tdid?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cleared).toMatchObject({ value: '', maxAge: 0 });

    expect((await credit(`${SESSION_COOKIE}=${sid?.value ?? ''}`)).statusCode).toBe(200);
    expect(
      await countRows(
        `SELECT count(*) AS n FROM auth.message_outbox WHERE person_id = $1 AND kind = 'login_alert'`,
        [personId],
      ),
    ).toBe(1);
    const alert = await seed.admin.query<{ params: Record<string, unknown> }>(
      'SELECT params FROM auth.message_outbox WHERE person_id = $1',
      [personId],
    );
    expect(Object.keys(alert.rows[0]?.params ?? {}).sort()).toEqual(['at', 'city', 'deviceLabel']);
    expect(alert.rows[0]?.params['deviceLabel']).toBe('Chrome on Windows');
    expect(
      await countRows(
        `SELECT count(*) AS n FROM audit.event WHERE actor_person_id = $1 AND action = 'login.new_device'`,
        [personId],
      ),
    ).toBe(1);
    const person = await seed.admin.query<{ last: Date | null; pv: string | null }>(
      'SELECT last_login_at AS last, privacy_version AS pv FROM auth.person WHERE id = $1',
      [personId],
    );
    expect(person.rows[0]?.last).not.toBeNull();
    expect(person.rows[0]?.pv).toBe(PRIVACY_NOTICE.version);
  });

  it('app login returns tokens and sets no cookie', async () => {
    const { mobile } = await partner({ privacy: true });
    const req = await login.request(mobile, { client: 'app' });
    expect(req.statusCode).toBe(202);
    expect(req.headers['set-cookie']).toBeUndefined();
    const { flowToken } = OtpRequestResponse.parse(req.json());
    expect(flowToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const code = await readIssuedCode(mobile);
    const ver = await login.verify(mobile, code, { client: 'app', flow: flowToken ?? '' });
    expect(ver.statusCode).toBe(200);
    expect(ver.headers['set-cookie']).toBeUndefined();
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'done') throw new Error(`expected done, got ${step.next}`);
    expect(step.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(step.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const res = await app.inject({
      method: 'GET',
      url: CREDIT,
      headers: { authorization: `Bearer ${step.token ?? ''}`, 'user-agent': APP_UA },
    });
    expect(res.statusCode).toBe(200);
  });

  it('a login is one usage event (Ruling 398): person, firm, device, client; nothing else', async () => {
    const { mobile, personId } = await partner({ privacy: true });
    const req = await login.request(mobile, { client: 'app' });
    const { flowToken } = OtpRequestResponse.parse(req.json());
    const ver = await login.verify(mobile, await readIssuedCode(mobile), {
      client: 'app',
      flow: flowToken ?? '',
    });
    expect(LoginStep.parse(ver.json()).next).toBe('done');
    // a wrong code or a request alone records nothing; the event is written off the request
    await vi.waitFor(async () => {
      await app.get(UsageEvents).flush();
      const r = await seed.admin.query<Record<string, unknown>>(
        `SELECT firm_id, client, kind, subject_type, props, device_id IS NOT NULL AS dev
           FROM analytics.event WHERE person_id = $1`,
        [personId],
      );
      expect(r.rows).toEqual([
        { firm_id: firmA, client: 'app', kind: 'login', subject_type: null, props: {}, dev: true },
      ]);
    });
  });

  it('unknown number: same response as a registered one', async () => {
    const { mobile } = await partner();
    const known = await login.request(mobile);
    const unknown = await login.request(testMobile());
    expect(unknown.statusCode).toBe(known.statusCode);
    expect(unknown.json()).toEqual(known.json());
    const shape = (res: typeof known) => ({
      headers: Object.keys(res.headers)
        .filter((h) => h !== 'date')
        .sort(),
      cookies: res.cookies.map((c) => ({ ...c, value: c.value.length })),
    });
    expect(shape(unknown)).toEqual(shape(known));
    // nothing is queued for the unknown number
    expect(
      await countRows(`SELECT count(*) AS n FROM otp.challenge WHERE send_state = 'pending'`, []),
    ).toBe(1);
  });

  it('code from another browser is refused', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const flow = cookieOf(req, LOGIN_COOKIE) ?? '';
    const code = await readIssuedCode(mobile);
    const noCookie = await login.verify(mobile, code);
    expect(noCookie.statusCode).toBe(401);
    expect(errorOf(noCookie).code).toBe('otp_expired');
    const other = randomBytes(32).toString('base64url');
    const otherCookie = await login.verify(mobile, code, { cookie: `${LOGIN_COOKIE}=${other}` });
    expect(otherCookie.statusCode).toBe(401);
    expect(errorOf(otherCookie).code).toBe('otp_expired');
    const right = await login.verify(mobile, code, { cookie: `${LOGIN_COOKIE}=${flow}` });
    expect(right.statusCode).toBe(200);
    expect(LoginStep.parse(right.json()).next).toBe('privacy');
  });

  it('wrong code returns triesLeft', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const code = await readIssuedCode(mobile);
    const first = await login.verify(mobile, wrongCode(code), { cookie });
    expect(first.statusCode).toBe(401);
    expect(errorOf(first)).toMatchObject({ code: 'otp_wrong', details: { triesLeft: 2 } });
    const second = await login.verify(mobile, wrongCode(code), { cookie });
    expect(errorOf(second).details).toEqual({ triesLeft: 1 });
  });

  it('turnstile failure sends nothing', async () => {
    const { mobile } = await partner();
    const spy = vi.spyOn(app.get(Infra).authPool, 'query');
    const res = await login.request(mobile, { turnstileToken: 'not-a-pass' });
    // review 09-12 L7: not even the sender warm-up (a pg_notify) before the check has passed
    const sql = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(sql.filter((q) => q.includes('otp_warm'))).toEqual([]);
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('turnstile_failed');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(
      await countRows('SELECT count(*) AS n FROM otp.request_log WHERE mobile = $1', [
        toE164(mobile),
      ]),
    ).toBe(0);
    // a request that passes the check does warm the sender
    const ok = vi.spyOn(app.get(Infra).authPool, 'query');
    expect((await login.request(mobile)).statusCode).toBe(202);
    const after = ok.mock.calls.map((c) => String(c[0]));
    ok.mockRestore();
    expect(after.some((q) => q.includes('otp_warm'))).toBe(true);
  });

  it('non-India request is refused before turnstile', async () => {
    const geo = await makeApp({ ...OVER, COUNTRY_HEADER: 'cf-ipcountry' });
    try {
      const spy = vi.spyOn(geo.get<TurnstileVerifier>(TURNSTILE), 'verify');
      const { mobile } = await partner();
      const driver = new LoginDriver(geo);
      const res = await driver.request(mobile, { headers: { 'cf-ipcountry': 'US' } });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('region_blocked');
      const none = await driver.request(mobile);
      expect(errorOf(none).code).toBe('region_blocked');
      expect(spy).not.toHaveBeenCalled();
      expect(
        await countRows('SELECT count(*) AS n FROM otp.request_log WHERE mobile = $1', [
          toE164(mobile),
        ]),
      ).toBe(0);
      const india = await driver.request(mobile, { headers: { 'cf-ipcountry': 'IN' } });
      expect(india.statusCode).toBe(202);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      await geo.close();
    }
  });

  it('trusted device login sends no new-device alert and uses the trusted quota', async () => {
    const { mobile, personId } = await partner();
    const first = await login.web(mobile);
    const second = await login.web(mobile, { tdid: first.tdid });
    expect((await credit(second.cookie)).statusCode).toBe(200);
    expect(
      await countRows('SELECT count(*) AS n FROM auth.message_outbox WHERE person_id = $1', [
        personId,
      ]),
    ).toBe(1);
    const actions = await seed.admin.query<{ action: string }>(
      'SELECT action FROM audit.event WHERE actor_person_id = $1 ORDER BY id',
      [personId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual(['login.new_device', 'login.ok']);
    const log = await seed.admin.query<{ trusted: boolean }>(
      'SELECT trusted FROM otp.request_log WHERE mobile = $1 ORDER BY at',
      [toE164(mobile)],
    );
    expect(log.rows.map((r) => r.trusted)).toEqual([false, true]);
    expect(
      await countRows('SELECT count(*) AS n FROM auth.trusted_device WHERE person_id = $1', [
        personId,
      ]),
    ).toBe(1);
    // the trusted lane is not held back by the new-device 60 s limit
    const third = await login.web(mobile, { tdid: first.tdid });
    expect((await credit(third.cookie)).statusCode).toBe(200);
  });

  it('two-firm user must pick a firm; a firm outside their memberships is refused', async () => {
    const { mobile } = await partner({ firms: [firmA, firmB], privacy: true });
    const foreign = await seed.firm();
    const req = await login.request(mobile);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const ver = await login.verify(mobile, await readIssuedCode(mobile), { cookie });
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'pick_firm') throw new Error(`expected pick_firm, got ${step.next}`);
    expect(step.firms.map((f) => f.id).sort()).toEqual([firmA, firmB].sort());
    const none = await login.complete({}, { cookie });
    expect(none.statusCode).toBe(400);
    expect(errorOf(none).code).toBe('firm_required');
    const bad = await login.complete({ firmId: foreign }, { cookie });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).code).toBe('firm_required');
    const random = await login.complete({ firmId: randomUUID() }, { cookie });
    expect(errorOf(random).code).toBe('firm_required');
    const ok = await login.complete({ firmId: firmB }, { cookie });
    expect(LoginStep.parse(ok.json())).toEqual({
      next: 'done',
      firm: { id: firmB, name: 'Test Firm' },
    });
    const res = await credit(`${SESSION_COOKIE}=${cookieOf(ok, SESSION_COOKIE) ?? ''}`);
    expect(res.json()).toMatchObject({ data: { outstanding: 200 } });
    // the ticket is single use
    const again = await login.complete({ firmId: firmA }, { cookie });
    expect(again.statusCode).toBe(401);
    expect(errorOf(again).code).toBe('login_ticket_missing');
  });

  it('login ignores a stale negative cache entry', async () => {
    const personId = randomUUID();
    const isolated = await makeApp(OVER);
    try {
      const stale = isolated.get(PersonVersionCache);
      expect(await stale.verdict(personId, firmA, 1, 'owner', randomUUID())).toBe('revoke_person');
      await stale.stopListening();
      const mobile = testMobile();
      seed.track(personId);
      await seed.sync.query(
        `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Test', 'active')`,
        [personId, toE164(mobile)],
      );
      await seed.membership(personId, firmA, 'owner');
      const s = await new LoginDriver(isolated).web(mobile);
      const res = await isolated.inject({
        method: 'GET',
        url: CREDIT,
        headers: { cookie: s.cookie, 'user-agent': CHROME_UA },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await isolated.close();
    }
  });

  it('fourth device evicts the least recently used and ends its sessions', async () => {
    const { mobile, personId } = await partner({ privacy: true });
    const devices: string[] = [];
    for (const ago of [3, 2, 1]) {
      const r = await seed.sync.query<{ id: string }>(
        `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, last_used_at)
         VALUES ($1, $2, 'Chrome on Windows', 'chrome', now() - make_interval(days => $3))
         RETURNING id`,
        [personId, randomBytes(32), ago],
      );
      devices.push(r.rows[0]?.id ?? '');
    }
    const [lru, mid, recent] = devices;
    const sessionOf = (deviceId: string | undefined) =>
      loginAs(app, { personId, firmId: firmA, role: 'owner', kind: 'pc', deviceId });
    const onLru = await sessionOf(lru);
    const onMid = await sessionOf(mid);
    expect((await credit(onLru)).statusCode).toBe(200);

    const s = await login.web(mobile);
    expect((await credit(s.cookie)).statusCode).toBe(200);
    const left = await seed.admin.query<{ id: string }>(
      'SELECT id FROM auth.trusted_device WHERE person_id = $1',
      [personId],
    );
    expect(left.rows.map((r) => r.id)).not.toContain(lru);
    expect(left.rows.map((r) => r.id)).toEqual(expect.arrayContaining([mid, recent]));
    expect(left.rowCount).toBe(3);
    expect((await credit(onLru)).statusCode).toBe(401);
    expect((await credit(onMid)).statusCode).toBe(200);
    expect(
      await countRows(
        `SELECT count(*) AS n FROM audit.alert WHERE code = 'trusted_device_evicted'
           AND detail->>'personId' = $1 AND detail->>'deviceId' = $2`,
        [personId, lru],
      ),
    ).toBe(1);
  });

  it('csrf: login POST never reaches request_otp without the header', async () => {
    const { mobile } = await partner();
    const spy = vi.spyOn(app.get(Infra).authPool, 'query');
    try {
      const res = await login.request(mobile, { headers: { 'x-portal-csrf': '0' } });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('csrf_failed');
      const noOrigin = await login.request(mobile, {
        cookie: `${DEVICE_COOKIE}=x`,
        headers: { origin: 'https://evil.example' },
      });
      expect(errorOf(noOrigin).code).toBe('csrf_failed');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('login logs contain no code, flow secret, sid or full mobile', async () => {
    const lines: string[] = [];
    const logged = await makeApp(OVER, { write: (l: string) => void lines.push(l) });
    try {
      const { mobile } = await partner();
      const driver = new LoginDriver(logged);
      const s = await driver.web(mobile);
      const wrong = await driver.request(mobile, { client: 'app', ip: freshIp() });
      expect(wrong.statusCode).toBe(429);
      const out = lines.join('');
      expect(out).toContain('/v1/auth/otp/verify');
      // A 6-digit code can sit by chance inside other digits (time, pid), so the code
      // is checked as a standalone digit run; the long secrets stay a plain substring check.
      expect(out).not.toMatch(new RegExp(`(?<!\\d)${s.code}(?!\\d)`));
      for (const secret of [s.flow, s.sid, s.tdid, mobile, toE164(mobile)])
        expect(out).not.toContain(secret);
    } finally {
      await logged.close();
    }
  });

  it('request limits map to 429 with retryAfterSeconds', async () => {
    const { mobile } = await partner();
    expect((await login.request(mobile)).statusCode).toBe(202);
    const again = await login.request(mobile);
    expect(again.statusCode).toBe(429);
    const e = errorOf(again);
    expect(e.code).toBe('rate_limited');
    expect(e.details?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(again.headers['retry-after']).toBe(String(e.details?.retryAfterSeconds));
  });

  it('a paused login is 503 login_paused and a locked number is 429 login_locked', async () => {
    const { mobile } = await partner();
    await seed.admin.query(
      `UPDATE auth.login_control SET otp_paused_until = now() + interval '5 minutes'`,
    );
    const paused = await login.request(mobile);
    expect(paused.statusCode).toBe(503);
    expect(errorOf(paused).code).toBe('login_paused');
    // Code M2: the header too, not only the body.
    expect(Number(paused.headers['retry-after'])).toBeGreaterThan(0);
    await resetOtpState(seed.admin);
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')`,
      [toE164(mobile)],
    );
    const locked = await login.request(mobile);
    expect(locked.statusCode).toBe(429);
    expect(errorOf(locked).code).toBe('login_locked');
  });

  it('a code asked for from a network the spray breaker then paused is 429 rate_limited at verify (security review 30-11)', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    expect(req.statusCode).toBe(202);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const code = await readIssuedCode(mobile);
    await seed.admin.query(
      `INSERT INTO otp.network_pause (net_key, paused_until)
       SELECT net_key, now() + interval '15 minutes' FROM otp.challenge WHERE mobile = $1`,
      [toE164(mobile)],
    );
    const ver = await login.verify(mobile, code, { cookie });
    expect(ver.statusCode).toBe(429);
    expect(errorOf(ver).code).toBe('rate_limited');
    expect(errorOf(ver).details?.retryAfterSeconds).toBeGreaterThan(14 * 60);
  });

  it('a bad body is 400 and never reaches request_otp', async () => {
    const res = await login.request('12345');
    expect(res.statusCode).toBe(400);
    expect(await countRows('SELECT count(*) AS n FROM otp.request_log', [])).toBe(0);
  });

  /** What the worker's held contact change does (apps/sync-worker/src/provisioning/jobs.ts). */
  async function changeNumber(personId: string): Promise<void> {
    await seed.admin.query('DELETE FROM auth.trusted_device WHERE person_id = $1', [personId]);
    await seed.admin.query(
      'UPDATE auth.person SET mobile = $2, version = version + 1 WHERE id = $1',
      [personId, toE164(testMobile())],
    );
  }

  it('security I1: a ticket verified before a number change cannot finish after it (privacy)', async () => {
    const { mobile, personId } = await partner();
    const req = await login.request(mobile);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const v = await login.verify(mobile, await readIssuedCode(mobile), { cookie });
    expect(LoginStep.parse(v.json()).next).toBe('privacy');
    await changeNumber(personId);
    const res = await login.complete({ acceptPrivacyVersion: PRIVACY_NOTICE.version }, { cookie });
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('login_ticket_missing');
    expect(cookieOf(res, SESSION_COOKIE)).toBeUndefined();
    const dev = await countRows(
      'SELECT count(*) AS n FROM auth.trusted_device WHERE person_id = $1',
      [personId],
    );
    expect(dev).toBe(0);
  });

  it('security I1: a ticket verified before a number change cannot finish after it (firm choice)', async () => {
    const { mobile, personId } = await partner({ privacy: true, firms: [firmA, firmB] });
    const req = await login.request(mobile);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const v = await login.verify(mobile, await readIssuedCode(mobile), { cookie });
    expect(LoginStep.parse(v.json()).next).toBe('pick_firm');
    await changeNumber(personId);
    const res = await login.complete({ firmId: firmA }, { cookie });
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('login_ticket_missing');
    expect(cookieOf(res, SESSION_COOKIE)).toBeUndefined();
  });

  it('code M3: verify renews the login cookie for the steps that follow', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const flow = cookieOf(req, LOGIN_COOKIE) ?? '';
    const v = await login.verify(mobile, await readIssuedCode(mobile), {
      cookie: `${LOGIN_COOKIE}=${flow}`,
    });
    expect(LoginStep.parse(v.json()).next).toBe('privacy');
    expect(v.cookies.find((c) => c.name === LOGIN_COOKIE)).toMatchObject({
      value: flow,
      maxAge: 600,
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
    });
  });

  it('complete without a ticket is 401 login_ticket_missing', async () => {
    const res = await login.complete(
      { acceptPrivacyVersion: PRIVACY_NOTICE.version },
      { cookie: `${LOGIN_COOKIE}=${randomBytes(32).toString('base64url')}` },
    );
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('login_ticket_missing');
  });

  it('a stale privacy version is refused', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    await login.verify(mobile, await readIssuedCode(mobile), { cookie });
    const old = await login.complete({ acceptPrivacyVersion: 'pilot-0' }, { cookie });
    expect(old.statusCode).toBe(400);
    expect(errorOf(old).code).toBe('privacy_required');
    const firmOnly = await login.complete({ firmId: firmA }, { cookie });
    expect(errorOf(firmOnly).code).toBe('privacy_required');
  });

  it('a session from a mobile browser login gets the phone lifetimes', async () => {
    const { mobile, personId } = await partner({ privacy: true });
    const s = await login.web(mobile, { userAgent: UA.chromeAndroid });
    const res = await credit(s.cookie, UA.chromeAndroid);
    expect(res.statusCode).toBe(200);
    const dev = await seed.admin.query<{ label: string }>(
      'SELECT label FROM auth.trusted_device WHERE person_id = $1',
      [personId],
    );
    expect(dev.rows[0]?.label).toBe('Chrome on Android');
  });
});

describe('POST /v1/auth/logout', () => {
  it('logout destroys the session and clears the cookie', async () => {
    const { mobile } = await partner({ privacy: true });
    const s = await login.web(mobile);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: {
        cookie: s.cookie,
        origin: 'https://my.gronext.in',
        'x-portal-csrf': '1',
        'user-agent': CHROME_UA,
      },
    });
    expect(res.statusCode).toBe(204);
    expect(cookieOf(res, SESSION_COOKIE)).toBe('');
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)?.maxAge).toBe(0);
    expect((await credit(s.cookie)).statusCode).toBe(401);
  });

  it('two-person leak: logout ends only the caller session', async () => {
    const a = await partner({ privacy: true });
    const b = await partner({ privacy: true });
    const sa = await login.web(a.mobile);
    const sb = await login.web(b.mobile);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: {
        cookie: sa.cookie,
        origin: 'https://my.gronext.in',
        'x-portal-csrf': '1',
        'user-agent': CHROME_UA,
      },
    });
    expect(res.statusCode).toBe(204);
    expect((await credit(sa.cookie)).statusCode).toBe(401);
    expect((await credit(sb.cookie)).statusCode).toBe(200);
  });

  it('role: every role can log out; no session is 401', async () => {
    for (const role of ['owner', 'accounts', 'purchaser', 'viewer'] as const) {
      const personId = await seed.person();
      await seed.membership(personId, firmA, role);
      const bearer = await loginAs(app, {
        personId,
        firmId: firmA,
        role,
        kind: 'phone',
        transport: 'bearer',
      });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { authorization: bearer, 'x-portal-csrf': '1' },
      });
      expect(res.statusCode, role).toBe(204);
      expect(res.headers['set-cookie'], role).toBeUndefined();
      const after = await app.inject({
        method: 'GET',
        url: CREDIT,
        headers: { authorization: bearer },
      });
      expect(after.statusCode, role).toBe(401);
    }
    const anon = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { 'x-portal-csrf': '1' },
    });
    expect(anon.statusCode).toBe(401);
  });
});

describe('login hardening (Ruling 47, review minors)', () => {
  const asWebCookie = (flow: string) => `${LOGIN_COOKIE}=${flow}`;

  it('verify refuses a flow secret sent through the other client type', async () => {
    const { mobile } = await partner({ privacy: true });
    // web request, secret replayed as an app header
    const web = await login.request(mobile);
    const webFlow = cookieOf(web, LOGIN_COOKIE) ?? '';
    const code = await readIssuedCode(mobile);
    const asApp = await login.verify(mobile, code, { client: 'app', flow: webFlow });
    expect(asApp.statusCode).toBe(401);
    expect(errorOf(asApp).code).toBe('otp_expired');
    // no try was spent: the right browser still gets in with the same code
    const ok = await login.verify(mobile, code, { cookie: asWebCookie(webFlow) });
    expect(ok.statusCode).toBe(200);

    // app request, flowToken replayed as the web cookie
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    const app2 = await login.request(mobile, { client: 'app' });
    const appFlow = OtpRequestResponse.parse(app2.json()).flowToken ?? '';
    const code2 = await readIssuedCode(mobile);
    const asWeb = await login.verify(mobile, code2, { cookie: asWebCookie(appFlow) });
    expect(asWeb.statusCode).toBe(401);
    expect(errorOf(asWeb).code).toBe('otp_expired');
    const appOk = await login.verify(mobile, code2, { client: 'app', flow: appFlow });
    expect(LoginStep.parse(appOk.json()).next).toBe('done');
  });

  it('a trusted-device token from the other client type is treated as no device', async () => {
    const { mobile, personId } = await partner({ privacy: true });
    const web = await login.web(mobile);
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    // the web __Host-tdid value sent as X-Device-Token on an app login
    const req = await login.request(mobile, { client: 'app', deviceToken: web.tdid });
    expect(req.statusCode).toBe(202);
    const flow = OtpRequestResponse.parse(req.json()).flowToken ?? '';
    const code = await readIssuedCode(mobile);
    const ver = await login.verify(mobile, code, {
      client: 'app',
      flow,
      deviceToken: web.tdid,
    });
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'done') throw new Error(`expected done, got ${step.next}`);
    expect(step.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const lanes = await seed.admin.query<{ trusted: boolean }>(
      'SELECT trusted FROM otp.request_log WHERE mobile = $1 ORDER BY at',
      [toE164(mobile)],
    );
    expect(lanes.rows.map((r) => r.trusted)).toEqual([false, false]);
    const actions = await seed.admin.query<{ action: string }>(
      `SELECT action FROM audit.event WHERE actor_person_id = $1 AND action LIKE 'login.%' ORDER BY id`,
      [personId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual(['login.new_device', 'login.new_device']);

    // and the reverse: the app's device token sent as the web cookie
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    const back = await login.web(mobile, { tdid: step.deviceToken ?? '' });
    expect((await credit(back.cookie)).statusCode).toBe(200);
    const lanes2 = await seed.admin.query<{ trusted: boolean }>(
      'SELECT trusted FROM otp.request_log WHERE mobile = $1 ORDER BY at',
      [toE164(mobile)],
    );
    expect(lanes2.rows.map((r) => r.trusted)).toEqual([false, false, false]);
    expect(
      await countRows(
        `SELECT count(*) AS n FROM auth.message_outbox WHERE person_id = $1 AND kind = 'login_alert'`,
        [personId],
      ),
    ).toBe(3);
  });

  it('the ticket device comes from the code lane, not from the token sent at verify', async () => {
    const { mobile, personId } = await partner({ privacy: true });
    const first = await login.web(mobile);
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    // a new-device code, then verified with a valid trusted-device cookie
    const req = await login.request(mobile);
    const flow = cookieOf(req, LOGIN_COOKIE) ?? '';
    const code = await readIssuedCode(mobile);
    const ver = await login.verify(mobile, code, {
      cookie: `${asWebCookie(flow)}; ${DEVICE_COOKIE}=${first.tdid}`,
    });
    expect(LoginStep.parse(ver.json()).next).toBe('done');
    const actions = await seed.admin.query<{ action: string }>(
      `SELECT action FROM audit.event WHERE actor_person_id = $1 AND action LIKE 'login.%' ORDER BY id`,
      [personId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual(['login.new_device', 'login.new_device']);
    expect(
      await countRows(
        `SELECT count(*) AS n FROM auth.message_outbox WHERE person_id = $1 AND kind = 'login_alert'`,
        [personId],
      ),
    ).toBe(2);
  });

  it('a successful login ends the session presented in __Host-sid', async () => {
    const { mobile } = await partner({ privacy: true });
    const first = await login.web(mobile);
    const second = await login.web(mobile, {
      tdid: first.tdid,
      extraCookie: `${SESSION_COOKIE}=${first.sid}`,
    });
    expect(second.sid).not.toBe(first.sid);
    expect((await credit(first.cookie)).statusCode).toBe(401);
    expect((await credit(second.cookie)).statusCode).toBe(200);
  });

  it('a locked or paused verify carries retryAfterSeconds', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const cookie = asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? '');
    const code = await readIssuedCode(mobile);
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')`,
      [toE164(mobile)],
    );
    const locked = await login.verify(mobile, code, { cookie });
    expect(locked.statusCode).toBe(429);
    const le = errorOf(locked);
    expect(le.code).toBe('login_locked');
    expect(le.details?.retryAfterSeconds).toBeGreaterThan(3500);
    expect(locked.headers['retry-after']).toBe(String(le.details?.retryAfterSeconds));
    await seed.admin.query('DELETE FROM otp.number_lock WHERE mobile = $1', [toE164(mobile)]);
    await seed.admin.query(
      `UPDATE auth.login_control SET otp_paused_until = now() + interval '10 minutes'`,
    );
    const paused = await login.verify(mobile, code, { cookie });
    expect(paused.statusCode).toBe(503);
    const pe = errorOf(paused);
    expect(pe.code).toBe('login_paused');
    expect(pe.details?.retryAfterSeconds).toBeGreaterThan(500);
  });

  it('Rulings 57/391: three codes used up by wrong tries lock the number for 15 min (login_locked)', async () => {
    const { mobile } = await partner();
    for (let n = 0; n < OTP_BURNT_CODES_LOCK; n++) {
      const req = await login.request(mobile);
      expect(req.statusCode).toBe(202);
      const cookie = asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? '');
      const code = await readIssuedCode(mobile);
      for (let i = 0; i < OTP_TRIES_PER_CODE; i++)
        expect((await login.verify(mobile, wrongCode(code), { cookie })).statusCode).toBe(401);
      await seed.admin.query(
        `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
        [toE164(mobile)],
      );
    }
    const locked = await login.request(mobile);
    expect(locked.statusCode).toBe(429);
    const le = errorOf(locked);
    expect(le.code).toBe('login_locked');
    expect(le.details?.retryAfterSeconds).toBeGreaterThan(OTP_LOCK_STEPS_SECONDS[0] - 60);
    expect(le.details?.retryAfterSeconds).toBeLessThanOrEqual(OTP_LOCK_STEPS_SECONDS[0]);
    expect(locked.headers['retry-after']).toBe(String(le.details?.retryAfterSeconds));
  });

  it('app login works when the client also sends a Cloudflare __cf_bm cookie (Ruling 48)', async () => {
    const { mobile } = await partner({ privacy: true });
    const cf = { cookie: '__cf_bm=abc.def-123' };
    const req = await login.request(mobile, { client: 'app', ...cf });
    expect(req.statusCode).toBe(202);
    const flow = OtpRequestResponse.parse(req.json()).flowToken ?? '';
    const ver = await login.verify(mobile, await readIssuedCode(mobile), {
      client: 'app',
      flow,
      ...cf,
    });
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'done') throw new Error(`expected done, got ${step.next}`);
    const res = await app.inject({
      method: 'GET',
      url: CREDIT,
      headers: { authorization: `Bearer ${step.token ?? ''}`, ...cf },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('security review 30-11: verify and complete floods', () => {
  const asWebCookie = (flow: string) => `${LOGIN_COOKIE}=${flow}`;
  /** An IP no earlier run used in the last minute (the per-IP counters live in Redis). */
  const randomIp = () => `172.${16 + randomInt(0, 16)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

  it('the sixth verify on one login flow is 429 rate_limited and never reaches the database', async () => {
    const { mobile } = await partner();
    const req = await login.request(mobile);
    const cookie = asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? '');
    const code = await readIssuedCode(mobile);
    const query = vi.spyOn(app.get(Infra).authPool, 'query');
    try {
      for (let i = 0; i < 5; i++)
        expect((await login.verify(mobile, wrongCode(code), { cookie })).statusCode).toBe(401);
      const calls = () =>
        query.mock.calls.filter((c) => String(c[0]).includes('verify_otp_login')).length;
      expect(calls()).toBe(5);
      const sixth = await login.verify(mobile, code, { cookie });
      expect(sixth.statusCode).toBe(429);
      const e = errorOf(sixth);
      expect(e.code).toBe('rate_limited');
      expect(e.details?.retryAfterSeconds).toBeGreaterThan(500);
      expect(e.details?.retryAfterSeconds).toBeLessThanOrEqual(600);
      expect(sixth.headers['retry-after']).toBe(String(e.details?.retryAfterSeconds));
      expect(calls()).toBe(5);
    } finally {
      query.mockRestore();
    }
  });

  it('a fresh login flow gets its own five tries', async () => {
    const { mobile } = await partner({ privacy: true });
    const first = await login.request(mobile);
    const cookie = asWebCookie(cookieOf(first, LOGIN_COOKIE) ?? '');
    const code = await readIssuedCode(mobile);
    for (let i = 0; i < 6; i++) await login.verify(mobile, wrongCode(code), { cookie });
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    const again = await login.request(mobile);
    const ok = await login.verify(mobile, await readIssuedCode(mobile), {
      cookie: asWebCookie(cookieOf(again, LOGIN_COOKIE) ?? ''),
    });
    expect(ok.statusCode).toBe(200);
  });

  /** A real web login flow for a fresh unregistered number, asked for from a fresh IP. */
  async function flow(): Promise<string> {
    const req = await login.request(testMobile());
    expect(req.statusCode).toBe(202);
    return asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? '');
  }

  it('more than 60 verifies a minute on real flows from one IP are 429; another IP is unaffected', async () => {
    const ip = randomIp();
    // 12 flows x 5 verifies, each for a number the flow was not for: expired, nothing logged
    for (let f = 0; f < 12; f++) {
      const cookie = await flow();
      for (let i = 0; i < 5; i++)
        expect((await login.verify(testMobile(), '123456', { ip, cookie })).statusCode).toBe(401);
    }
    const over = await login.verify(testMobile(), '123456', { ip, cookie: await flow() });
    expect(over.statusCode).toBe(429);
    const e = errorOf(over);
    expect(e.code).toBe('rate_limited');
    expect(e.details?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(e.details?.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(over.headers['retry-after']).toBe(String(e.details?.retryAfterSeconds));
    expect(
      (
        await login.verify(testMobile(), '123456', {
          ip: randomIp(),
          cookie: await flow(),
        })
      ).statusCode,
    ).toBe(401);
  });

  it('100 verifies with made-up flows from an IP do not stop a real login from it', async () => {
    const ip = randomIp();
    for (let i = 0; i < 100; i++) {
      const fake = randomBytes(32).toString('base64url');
      const r = await login.verify(testMobile(), '123456', { ip, cookie: asWebCookie(fake) });
      expect(r.statusCode).toBe(401);
    }
    for (let i = 0; i < 100; i++)
      expect((await login.verify(testMobile(), '123456', { ip })).statusCode).toBe(401);
    const { mobile } = await partner({ privacy: true });
    const req = await login.request(mobile, { ip });
    const ok = await login.verify(mobile, await readIssuedCode(mobile), {
      ip,
      cookie: asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? ''),
    });
    expect(ok.statusCode).toBe(200);
  });

  it('more than 60 completes a minute on a real flow from one IP are 429; made-up flows do not count', async () => {
    const ip = randomIp();
    const body = { acceptPrivacyVersion: PRIVACY_NOTICE.version };
    for (let i = 0; i < 100; i++)
      expect((await login.complete(body, { ip, cookie: asWebCookie('x') })).statusCode).toBe(401);
    // a verified login that must still pick a firm keeps its ticket across completes
    const { mobile } = await partner({ firms: [firmA, firmB], privacy: true });
    const req = await login.request(mobile);
    const cookie = asWebCookie(cookieOf(req, LOGIN_COOKIE) ?? '');
    expect((await login.verify(mobile, await readIssuedCode(mobile), { cookie })).statusCode).toBe(
      200,
    );
    for (let i = 0; i < 60; i++)
      expect((await login.complete(body, { ip, cookie })).statusCode).toBe(200);
    const over = await login.complete(body, { ip, cookie });
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
    expect((await login.complete(body, { ip: randomIp(), cookie })).statusCode).toBe(200);
  });
});

describe('security review 30-11: a new login on a trusted device ends its older sessions', () => {
  const bearer = (token: string) =>
    app.inject({
      method: 'GET',
      url: CREDIT,
      headers: { authorization: `Bearer ${token}`, 'user-agent': APP_UA },
    });

  async function appLogin(mobile: string, deviceToken?: string) {
    const dt = deviceToken === undefined ? {} : { deviceToken };
    const req = await login.request(mobile, { client: 'app', ...dt });
    expect(req.statusCode).toBe(202);
    const flow = OtpRequestResponse.parse(req.json()).flowToken ?? '';
    const ver = await login.verify(mobile, await readIssuedCode(mobile), {
      client: 'app',
      flow,
      ...dt,
    });
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'done') throw new Error(`expected done, got ${step.next}`);
    return { token: step.token ?? '', deviceToken: step.deviceToken ?? deviceToken ?? '' };
  }

  it('signing in twice on the same app device: the first bearer is 401, other devices go on', async () => {
    const { mobile } = await partner({ privacy: true });
    const first = await appLogin(mobile);
    expect((await bearer(first.token)).statusCode).toBe(200);
    // Another device of the same person (a browser), signed in in between.
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '61 seconds' WHERE mobile = $1`,
      [toE164(mobile)],
    );
    const web = await login.web(mobile);
    expect((await credit(web.cookie)).statusCode).toBe(200);

    const second = await appLogin(mobile, first.deviceToken);
    expect(second.token).not.toBe(first.token);
    expect((await bearer(first.token)).statusCode).toBe(401);
    expect((await bearer(second.token)).statusCode).toBe(200);
    expect((await credit(web.cookie)).statusCode).toBe(200);
  });
});
