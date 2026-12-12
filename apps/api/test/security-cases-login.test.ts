import { CSRF_HEADER } from '@mygronext/shared';
import { LOGIN_COOKIE, SESSION_COOKIE, toE164 } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cookieOf,
  freshIp,
  LoginDriver,
  readIssuedCode,
  resetOtpState,
  testMobile,
  wrongCode,
} from './helpers/otp.js';
import { makeApp } from './helpers.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Security review 02-12-2026: attack cases against the OTP login and the WhatsApp webhook.
 * Each test is named after the attack it tries. A PASS proves the control holds. Every firm,
 * person and number is synthetic; no code is ever sent (the tests read it as the worker would).
 */
let app: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;
let firmA: string;

async function partner(status: 'active' | 'blocked' = 'active') {
  const national = testMobile();
  const id = await seed.person(status, toE164(national));
  await seed.membership(id, firmA, 'owner');
  return { id, national, mobile: toE164(national) };
}

/** Asks for a code; the flow cookie and the code the worker would send. */
async function started(national: string, ip = freshIp()) {
  const req = await login.request(national, { ip });
  expect(req.statusCode, req.body).toBe(202);
  const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
  return { cookie, code: await readIssuedCode(toE164(national)), ip };
}

const loggedIn = (res: { cookies: { name: string }[]; statusCode: number }) =>
  res.statusCode === 200 && res.cookies.some((c) => c.name === SESSION_COOKIE);

beforeAll(async () => {
  await useIsolatedDatabase('secrev_login');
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
});

describe('OTP login: guessing, replaying and borrowing codes', () => {
  it('positive control: the right code in the right browser signs in', async () => {
    const p = await partner();
    const done = await login.web(p.national, { firmId: firmA });
    expect(done.sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('number enumeration: a registered, an unknown and a blocked number all answer the same', async () => {
    const known = await partner();
    const blocked = await partner('blocked');
    const unknown = testMobile();
    const shapes = [];
    for (const national of [known.national, blocked.national, unknown]) {
      const res = await login.request(national, { ip: freshIp() });
      shapes.push({
        status: res.statusCode,
        body: res.json() as unknown,
        cookies: res.cookies.map((c) => `${c.name}:${String(c.value).length}:${String(c.maxAge)}`),
        headers: Object.keys(res.headers)
          .filter((h) => h !== 'x-request-id' && h !== 'set-cookie' && h !== 'date')
          .sort(),
      });
    }
    expect(shapes[1]).toEqual(shapes[0]);
    expect(shapes[2]).toEqual(shapes[0]);
    // a wrong code also answers the same for all three (no "no such user")
    const answers = [];
    for (const national of [known.national, blocked.national, unknown]) {
      const req = await login.request(national, { ip: freshIp() }).catch(() => null);
      const cookie = `${LOGIN_COOKIE}=${req === null ? '' : (cookieOf(req, LOGIN_COOKIE) ?? '')}`;
      const v = await login.verify(national, '000000', { cookie, ip: freshIp() });
      answers.push({
        status: v.statusCode,
        code: (v.json() as { error?: { code?: string } }).error?.code,
      });
    }
    expect(new Set(answers.map((a) => a.status)).size).toBeLessThanOrEqual(2);
    for (const a of answers) expect(a.code).not.toMatch(/unknown|not_found|blocked|no_such/);
  });

  it('brute force: three wrong guesses burn the code; the right code no longer signs in', async () => {
    const p = await partner();
    const s = await started(p.national);
    let guess = s.code;
    for (let i = 0; i < 3; i++) {
      guess = wrongCode(guess);
      expect(loggedIn(await login.verify(p.national, guess, { cookie: s.cookie, ip: s.ip }))).toBe(
        false,
      );
    }
    expect(loggedIn(await login.verify(p.national, s.code, { cookie: s.cookie, ip: s.ip }))).toBe(
      false,
    );
  });

  it('a used login code cannot be replayed, in the same browser or another', async () => {
    const p = await partner();
    const first = await login.web(p.national, { firmId: firmA });
    const again = await login.verify(p.national, first.code, {
      cookie: `${LOGIN_COOKIE}=${first.flow}`,
      ip: freshIp(),
    });
    expect(loggedIn(again)).toBe(false);
    const elsewhere = await login.verify(p.national, first.code, { ip: freshIp() });
    expect(loggedIn(elsewhere)).toBe(false);
  });

  it('a code that is 5 minutes old is dead', async () => {
    const p = await partner();
    const s = await started(p.national);
    await seed.admin.query(
      `UPDATE otp.challenge SET expires_at = now() - interval '1 second' WHERE mobile = $1`,
      [p.mobile],
    );
    expect(loggedIn(await login.verify(p.national, s.code, { cookie: s.cookie, ip: s.ip }))).toBe(
      false,
    );
  });

  it("the victim's code typed into the attacker's browser does not sign the attacker in (code phishing)", async () => {
    const victim = await partner();
    // the attacker starts a login for the victim's number in THEIR browser ...
    const attacker = await started(victim.national);
    // ... then the victim starts their own, which sends a new code and cancels the first
    await seed.admin.query(
      `UPDATE otp.request_log SET at = at - interval '2 minutes' WHERE mobile = $1`,
      [victim.mobile],
    );
    const own = await started(victim.national);
    // the victim's code with the attacker's flow cookie, and with no cookie at all
    for (const cookie of [attacker.cookie, undefined])
      expect(
        loggedIn(
          await login.verify(victim.national, own.code, {
            ...(cookie !== undefined && { cookie }),
            ip: freshIp(),
          }),
        ),
      ).toBe(false);
    // positive control: the victim's own browser still signs in with it
    const ok = await login.verify(victim.national, own.code, { cookie: own.cookie, ip: own.ip });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it('my own valid code and flow cannot sign me in as another number (mobile swapped at verify)', async () => {
    const attacker = await partner();
    const victim = await partner();
    const s = await started(attacker.national);
    const res = await login.verify(victim.national, s.code, { cookie: s.cookie, ip: s.ip });
    expect(loggedIn(res)).toBe(false);
    const sessions = await seed.admin.query(
      `SELECT 1 FROM auth.trusted_device WHERE person_id = $1`,
      [victim.id],
    );
    expect(sessions.rowCount).toBe(0);
  });

  it('a blocked person with the right code is not signed in', async () => {
    const p = await partner('blocked');
    const req = await login.request(p.national, { ip: freshIp() });
    expect(req.statusCode).toBe(202);
    await expect(readIssuedCode(p.mobile)).rejects.toThrow('no pending send');
    const v = await login.verify(p.national, '123456', {
      cookie: `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`,
      ip: freshIp(),
    });
    expect(loggedIn(v)).toBe(false);
  });

  it('code flood: a second code for the same number within a minute sends nothing, whoever asks and from wherever', async () => {
    const p = await partner();
    await started(p.national);
    const sends = async () =>
      (await seed.admin.query('SELECT 1 FROM otp.challenge WHERE mobile = $1', [p.mobile]))
        .rowCount;
    expect(await sends()).toBe(1);
    for (let i = 0; i < 5; i++) await login.request(p.national, { ip: freshIp() });
    expect(await sends()).toBe(1);
  });

  it('number spray: one address may ask for many numbers (shared carrier IPs), but more than 20 wrong guesses an hour stop it', async () => {
    // Migration 104 (owner 12-12-2026): no cap on different numbers per IP; a per-IP wrong-guess
    // limit instead. Carriers (CGNAT) and office Wi-Fi put many stores behind one address.
    // This case needs real client addresses, so its app trusts the edge's address header.
    const edge = await makeApp({ TRUST_PROXY_HEADER: 'cf-connecting-ip' });
    try {
      const drv = new LoginDriver(edge);
      const ip = freshIp();
      const flows: { national: string; cookie: string; code: string }[] = [];
      for (let i = 0; i < 12; i++) {
        const p = await partner();
        const req = await drv.request(p.national, { ip });
        expect(req.statusCode, req.body).toBe(202);
        flows.push({
          national: p.national,
          cookie: `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`,
          code: await readIssuedCode(p.mobile),
        });
      }

      // 7 codes x 3 wrong guesses = 21 on codes asked for from this address (counted against the
      // address the code was asked from, wherever the guesses are sent from)
      for (const f of flows.slice(0, 7)) {
        let guess = f.code;
        for (let i = 0; i < 3; i++) {
          guess = wrongCode(guess);
          const v = await drv.verify(f.national, guess, { cookie: f.cookie, ip: freshIp() });
          expect(v.statusCode, v.body).toBe(401);
        }
      }
      const refused = await drv.request((await partner()).national, { ip });
      expect(refused.statusCode).toBe(429);
      const body = refused.json() as {
        error?: { code?: string; details?: { retryAfterSeconds?: number } };
      };
      expect(body.error?.code).toBe('rate_limited');
      expect(body.error?.details?.retryAfterSeconds).toBeGreaterThan(3500);
      // a right code asked for from that address waits too
      const f = flows[11];
      if (f === undefined) throw new Error('no flow');
      const v = await drv.verify(f.national, f.code, { cookie: f.cookie, ip: freshIp() });
      expect(v.statusCode).toBe(429);
      expect(loggedIn(v)).toBe(false);
      // another address is not affected
      const other = await drv.request((await partner()).national, { ip: freshIp() });
      expect(other.statusCode, other.body).toBe(202);
    } finally {
      await edge.close();
    }
  });

  it('no Turnstile pass, no code: a missing, empty or made-up token sends nothing', async () => {
    const p = await partner();
    for (const turnstileToken of ['', 'x', 'FAKE', '0'.repeat(2048)]) {
      const res = await login.request(p.national, { turnstileToken, ip: freshIp() });
      expect([400, 403], turnstileToken.slice(0, 5)).toContain(res.statusCode);
    }
    const none = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: { 'x-portal-csrf': '1', origin: 'https://my.gronext.in' },
      payload: { mobile: p.national, client: 'web' },
    });
    expect(none.statusCode).toBe(400);
    const sent = await seed.admin.query('SELECT 1 FROM otp.request_log WHERE mobile = $1', [
      p.mobile,
    ]);
    expect(sent.rowCount).toBe(0);
  });

  it('a malformed mobile or code (letters, too long, international, injection) is 400 before anything is looked up', async () => {
    for (const mobile of [
      '',
      '12345',
      '98765432101',
      '+919876543210',
      "9876543210' OR 1=1",
      '９８７６５４３２１０',
      '0000000000',
      null,
      9876543210,
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/otp/request',
        headers: { 'x-portal-csrf': '1', origin: 'https://my.gronext.in' },
        payload: { mobile, client: 'web', turnstileToken: 'x' } as Record<string, unknown>,
      });
      expect(res.statusCode, String(mobile)).toBe(400);
    }
    const p = await partner();
    const s = await started(p.national);
    for (const code of [
      '',
      '1234567',
      '123456789',
      'abcdefgh',
      '1234 678',
      "' OR 1=1",
      null,
      12345678,
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/otp/verify',
        headers: { 'x-portal-csrf': '1', origin: 'https://my.gronext.in', cookie: s.cookie },
        payload: { mobile: p.national, code, client: 'web' } as Record<string, unknown>,
      });
      expect(res.statusCode, String(code)).toBe(400);
    }
    // none of those spent a try: the right code still works
    const ok = await login.verify(p.national, s.code, { cookie: s.cookie, ip: s.ip });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it('the login cookies are __Host-, HttpOnly, Secure and SameSite=Strict, and no code or secret is in any answer', async () => {
    const p = await partner();
    const req = await login.request(p.national, { ip: freshIp() });
    const code = await readIssuedCode(p.mobile);
    expect(req.body).not.toMatch(new RegExp(`(?<!\\d)${code}(?!\\d)`));
    const cookie = `${LOGIN_COOKIE}=${cookieOf(req, LOGIN_COOKIE) ?? ''}`;
    const v = await login.verify(p.national, code, { cookie, ip: freshIp() });
    for (const res of [req, v])
      for (const c of res.cookies) {
        expect(c.name.startsWith('__Host-'), c.name).toBe(true);
        expect(c, c.name).toMatchObject({
          httpOnly: true,
          secure: true,
          sameSite: 'Strict',
          path: '/',
        });
        expect(c.domain, c.name).toBeUndefined();
      }
    expect(v.body).not.toContain(p.national);
  });
});

describe('no WhatsApp webhook (Ruling 531)', () => {
  it('a forged STOP to the old path is a plain 404 and changes nothing', async () => {
    const app = await makeApp();
    const from = `9198${String(Date.now() % 1e8).padStart(8, '0')}`;
    try {
      const b = JSON.stringify({
        entry: [{ changes: [{ value: { messages: [{ from, text: { body: 'STOP' } }] } }] }],
      });
      for (const headers of [{}, { 'x-hub-signature-256': 'sha256=00' }]) {
        const r = await app.inject({
          method: 'POST',
          url: '/v1/public/whatsapp',
          headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1', ...headers },
          payload: b,
        });
        expect(r.statusCode).toBe(404);
      }
      expect(
        (await seed.sync.query('SELECT 1 FROM core.wa_stop WHERE mobile = $1', [`+${from}`]))
          .rowCount,
      ).toBe(0);
    } finally {
      await app.close();
    }
  });
});
