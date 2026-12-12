import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { connectAs, Seeder, useIsolatedDatabase, waitUntil } from './helpers/db.js';
import {
  OTP_BURNT_CODES_LOCK,
  OTP_DAILY_CODES,
  OTP_GLOBAL_DAILY_CAP,
  OTP_IP_CODES_PER_DAY,
  OTP_IP_CODES_PER_HOUR,
  OTP_LOCK_STEPS_SECONDS,
  OTP_LOCK_WINDOW_SECONDS,
  OTP_NET_CODES_PER_DAY,
  OTP_NET_CODES_PER_HOUR,
  OTP_TRIES_PER_CODE,
  OTP_WRONG_GUESSES_LOCK,
} from '@mygronext/shared';

/** Ruling 391: the first lock of a day (15 min); the 24-hour lock of Ruling 57 is gone. */
const FIRST_LOCK = OTP_LOCK_STEPS_SECONDS[0];
import { backdate, backdateAll, OtpDriver, sha256, wrongCode } from './helpers/otp.js';

let seed: Seeder;
let auth: pg.Client;
let otp: OtpDriver;
let testStart: Date;

beforeAll(async () => {
  // Own database: the global cap and spray-breaker tests write counters every mobile shares.
  await useIsolatedDatabase('otp');
  seed = await Seeder.open();
  auth = await connectAs('AUTH');
  otp = new OtpDriver(auth, seed.sync, seed.run);
});

/** The database is this file's alone, so every test starts from empty OTP state. */
beforeEach(async () => {
  testStart = new Date();
  await seed.admin.query(
    'TRUNCATE otp.request_log, otp.fail_log, otp.challenge, otp.number_lock, otp.burnt_code, otp.lock_log, otp.network_pause, audit.alert',
  );
  await seed.admin.query(
    'UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL, otp_daily_cap = DEFAULT',
  );
});

afterAll(async () => {
  await auth.end();
  await seed.close();
});

/** An active person with an active membership on an active firm. Returns the mobile. */
async function registered(): Promise<{ mobile: string; personId: string }> {
  const mobile = seed.mobile();
  const personId = await seed.person('active', mobile);
  await seed.membership(personId, await seed.firm(true));
  return { mobile, personId };
}

/** A trusted device for the person; returns the device-token hash the API would pass. */
async function trust(personId: string): Promise<Buffer> {
  const hash = sha256(randomBytes(32));
  await seed.sync.query(
    `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family)
     VALUES ($1, $2, 'Test device', 'chrome')`,
    [personId, hash],
  );
  return hash;
}

/** Insert history straight into request_log (as admin), `ago` seconds in the past. */
async function seedLog(
  n: number,
  o: {
    mobile?: (i: number) => string;
    ip?: (i: number) => string;
    net?: string;
    ago: number;
    real?: boolean;
  },
): Promise<void> {
  // One statement for all rows: the network limits need up to 1000 rows (104).
  const mobiles: string[] = [];
  const ips: string[] = [];
  const nets: string[] = [];
  for (let i = 0; i < n; i++) {
    mobiles.push(o.mobile?.(i) ?? seed.mobile());
    ips.push(o.ip?.(i) ?? otp.key('ip'));
    nets.push(o.net ?? otp.key('net'));
  }
  await seed.admin.query(
    `INSERT INTO otp.request_log (at, mobile, ip_key, net_key, trusted, real)
     SELECT now() - make_interval(secs => $1), m, ip, net, false, $5
       FROM unnest($2::text[], $3::text[], $4::text[]) AS u(m, ip, net)`,
    [o.ago, mobiles, ips, nets, o.real ?? false],
  );
}

async function challenges(mobile: string) {
  return (
    await seed.admin.query<{ status: string; send_state: string; tries_left: number }>(
      'SELECT status, send_state, tries_left FROM otp.challenge WHERE mobile = $1 ORDER BY created_at',
      [mobile],
    )
  ).rows;
}

async function alerts(code: string): Promise<{ severity: number }[]> {
  return (
    await seed.admin.query<{ severity: number }>(
      'SELECT severity FROM audit.alert WHERE code = $1 AND at >= $2',
      [code, testStart],
    )
  ).rows;
}

describe('codes', () => {
  it('a code can be verified once', async () => {
    const { mobile, personId } = await registered();
    const { code, binding } = await otp.issue(mobile);
    expect(await otp.verify(mobile, binding, code)).toEqual({
      outcome: 'ok',
      person_id: personId,
      tries_left: 3,
    });
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('expired');
  });

  it('three wrong tries void the code', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    const bad = wrongCode(code);
    for (const left of [2, 1, 0]) {
      expect(await otp.verify(mobile, binding, bad)).toEqual({
        outcome: 'wrong',
        person_id: null,
        tries_left: left,
      });
    }
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('expired');
    expect((await challenges(mobile)).map((c) => c.status)).toEqual(['void']);
  });

  it('a new code cancels the old one', async () => {
    const { mobile } = await registered();
    const first = await otp.issue(mobile);
    await backdateAll(seed.admin, mobile, 61);
    const second = await otp.issue(mobile, { binding: first.binding });
    expect((await challenges(mobile)).map((c) => c.status)).toEqual(['void', 'live']);
    expect((await otp.verify(mobile, first.binding, first.code)).outcome).toBe('wrong');
    expect((await otp.verify(mobile, second.binding, second.code)).outcome).toBe('ok');
  });

  it('resend keeps the tries left', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    expect((await otp.verify(mobile, binding, wrongCode(code))).tries_left).toBe(2);
    await backdateAll(seed.admin, mobile, 61);
    await otp.issue(mobile);
    expect((await challenges(mobile)).map((c) => [c.status, c.tries_left])).toEqual([
      ['void', 2],
      ['live', 2],
    ]);
  });

  it('a resend after the old code was void or expired gets 3 tries', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    for (let i = 0; i < 3; i++) await otp.verify(mobile, binding, wrongCode(code));
    await backdateAll(seed.admin, mobile, 61);
    await otp.issue(mobile);
    expect((await challenges(mobile)).at(-1)?.tries_left).toBe(3);
    await backdateAll(seed.admin, mobile, 301);
    await otp.issue(mobile);
    expect((await challenges(mobile)).at(-1)?.tries_left).toBe(3);
  });

  it('code expires after 5 minutes', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    await backdate(seed.admin, 'otp.challenge', mobile, 299);
    await backdate(seed.admin, 'otp.challenge', mobile, 2);
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('expired');
  });

  it('wrong binding is expired and costs no try', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    expect(await otp.verify(mobile, sha256(randomBytes(32)), code)).toEqual({
      outcome: 'expired',
      person_id: null,
      tries_left: null,
    });
    expect((await otp.verify(mobile, binding, wrongCode(code))).tries_left).toBe(2);
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('ok');
  });

  it('a malformed code costs a try and never matches', async () => {
    const { mobile } = await registered();
    const { code, binding } = await otp.issue(mobile);
    expect(await otp.verify(mobile, binding, code.slice(0, 5))).toMatchObject({
      outcome: 'wrong',
      tries_left: 2,
    });
  });
});

describe('trust is fixed when the code is requested', () => {
  it('a trusted token on a new-device challenge is still a new-device verify', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const { code, binding } = await otp.issue(mobile); // requested without the device
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')`,
      [mobile],
    );
    expect((await otp.verify(mobile, binding, code, device)).outcome).toBe('locked');
    await seed.admin.query('DELETE FROM otp.number_lock WHERE mobile = $1', [mobile]);
    await seed.admin.query(
      `UPDATE auth.login_control SET otp_paused_until = now() + interval '1 minute'`,
    );
    expect((await otp.verify(mobile, binding, code, device)).outcome).toBe('paused');
    await seed.admin.query('UPDATE auth.login_control SET otp_paused_until = NULL');
    expect((await otp.verify(mobile, binding, wrongCode(code), device)).outcome).toBe('wrong');
    const fails = await seed.admin.query<{ trusted: boolean }>(
      'SELECT trusted FROM otp.fail_log WHERE mobile = $1',
      [mobile],
    );
    expect(fails.rows).toEqual([{ trusted: false }]);
    expect((await otp.verify(mobile, binding, code, device)).outcome).toBe('ok');
  });

  it('wrong guesses on a new-device challenge count toward the lock whatever token is sent', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    for (let round = 0; round < OTP_BURNT_CODES_LOCK; round++) {
      const { code, binding } = await otp.issue(mobile);
      for (let i = 0; i < OTP_TRIES_PER_CODE; i++)
        await otp.verify(mobile, binding, wrongCode(code), device);
      await backdateAll(seed.admin, mobile, 61);
    }
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);
    expect((await otp.request(mobile)).outcome).toBe('locked');
  });

  it('a new-device verify cannot use a trusted challenge', async () => {
    const a = await registered();
    const device = await trust(a.personId);
    const other = await trust((await registered()).personId);
    const { code, binding } = await otp.issue(a.mobile, { device });
    expect(await otp.verify(a.mobile, binding, code)).toEqual({
      outcome: 'expired',
      person_id: null,
      tries_left: null,
    });
    expect((await otp.verify(a.mobile, binding, code, other)).outcome).toBe('expired');
    expect((await challenges(a.mobile)).map((c) => [c.status, c.tries_left])).toEqual([
      ['live', 3],
    ]);
    expect(await otp.verify(a.mobile, binding, code, device)).toEqual({
      outcome: 'ok',
      person_id: a.personId,
      tries_left: 3,
    });
  });
});

describe('Ruling 45: trusted and new-device codes are independent', () => {
  it("a stranger's new-device request neither voids the trusted code nor touches its tries", async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const mine = await otp.issue(mobile, { device });
    expect((await otp.verify(mobile, mine.binding, wrongCode(mine.code), device)).tries_left).toBe(
      2,
    );
    const stranger = await otp.request(mobile);
    expect(stranger.outcome).toBe('accepted');
    for (const left of [2, 1, 0])
      expect((await otp.verify(mobile, stranger.binding, '123456')).tries_left).toBe(left);
    expect(await otp.verify(mobile, mine.binding, mine.code, device)).toEqual({
      outcome: 'ok',
      person_id: personId,
      tries_left: 2,
    });
  });

  it('a trusted request does not void a live new-device code; each lane carries its own tries', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const fresh = await otp.issue(mobile);
    expect((await otp.verify(mobile, fresh.binding, wrongCode(fresh.code))).tries_left).toBe(2);
    const t1 = await otp.issue(mobile, { device });
    expect((await otp.verify(mobile, t1.binding, wrongCode(t1.code), device)).tries_left).toBe(2);
    expect((await otp.verify(mobile, t1.binding, wrongCode(t1.code), device)).tries_left).toBe(1);
    await otp.issue(mobile, { device }); // trusted resend: inherits 1 from its own lane
    const rows = await seed.admin.query<{ lane: string; status: string; tries_left: number }>(
      `SELECT CASE WHEN device_id IS NULL THEN 'new' ELSE 'trusted' END AS lane, status, tries_left
         FROM otp.challenge WHERE mobile = $1 ORDER BY created_at`,
      [mobile],
    );
    expect(rows.rows).toEqual([
      { lane: 'new', status: 'live', tries_left: 2 },
      { lane: 'trusted', status: 'void', tries_left: 1 },
      { lane: 'trusted', status: 'live', tries_left: 1 },
    ]);
    expect((await otp.verify(mobile, fresh.binding, fresh.code)).outcome).toBe('ok');
  });
});

describe('concurrency', () => {
  async function parallel(n: number, call: (c: pg.Client, i: number) => Promise<string>) {
    const clients = await Promise.all(Array.from({ length: n }, () => connectAs('AUTH')));
    try {
      return await Promise.all(clients.map((c, i) => call(c, i)));
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  }
  const req = async (c: pg.Client, mobile: string, ip: string, net: string) =>
    (
      await c.query<{ outcome: string }>(
        'SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)',
        [mobile, ip, net, sha256(randomBytes(32))],
      )
    ).rows[0]?.outcome ?? '';

  it('20 parallel requests from one IP for 20 numbers accept exactly the limit', async () => {
    const ip = otp.key('ip');
    const net = otp.key('net');
    // 50 of the IP's 60 an hour (104) already used, by other numbers
    await seedLog(OTP_IP_CODES_PER_HOUR - 10, { ip: () => ip, net, ago: 600 });
    const mobiles = Array.from({ length: 20 }, () => seed.mobile());
    const out = await parallel(20, (c, i) => req(c, mobiles[i] ?? '', ip, net));
    expect(out.filter((o) => o === 'accepted')).toHaveLength(10);
    expect(out.filter((o) => o !== 'accepted').every((o) => o === 'limited')).toBe(true);
  });

  it('parallel real requests cannot overshoot the global cap', async () => {
    // The cap is configurable (Ruling 391); a small one keeps the test quick.
    await seed.admin.query('UPDATE auth.login_control SET otp_daily_cap = 200');
    await seedLog(195, { real: true, ago: 3600 });
    const people = await Promise.all(Array.from({ length: 20 }, () => registered()));
    const out = await parallel(20, (c, i) =>
      req(c, people[i]?.mobile ?? '', otp.key('ip'), otp.key('net')),
    );
    expect(out.filter((o) => o === 'accepted')).toHaveLength(5);
    expect(out.filter((o) => o !== 'accepted').every((o) => o === 'paused')).toBe(true);
  });
});

describe('send limits', () => {
  it('mobile limits: 60s, 3 per 15 min, 10 per day (Ruling 391)', async () => {
    const { mobile } = await registered();
    const step = async (back: number) => {
      await backdate(seed.admin, 'otp.request_log', mobile, back);
      return otp.request(mobile);
    };
    expect((await otp.request(mobile)).outcome).toBe('accepted');
    const soon = await otp.request(mobile);
    expect(soon.outcome).toBe('limited');
    expect(soon.retry_after_s).toBeGreaterThan(0);
    expect(soon.retry_after_s).toBeLessThanOrEqual(60);
    expect((await step(61)).outcome).toBe('accepted');
    expect((await step(61)).outcome).toBe('accepted');
    const fifteen = await step(61);
    expect(fifteen.outcome).toBe('limited');
    expect(fifteen.retry_after_s).toBeGreaterThan(60);
    expect(fifteen.retry_after_s).toBeLessThanOrEqual(15 * 60);
    // Codes 4 to 10 of the day, three per quarter hour.
    for (let n = 4; n <= OTP_DAILY_CODES; n++)
      expect((await step(n % 3 === 1 ? 15 * 60 : 61)).outcome, `code ${n}`).toBe('accepted');
    const day = await step(15 * 60);
    expect(day.outcome).toBe('limited');
    expect(day.retry_after_s).toBeGreaterThan(15 * 60);
    expect(day.retry_after_s).toBeLessThanOrEqual(24 * 3600);
  });

  it('ip limits (104): 60/h, 300/day, no cap on different numbers', async () => {
    // The old limits are gone: an 11th code in an hour, and 11 different numbers, are accepted.
    const ip = otp.key('ip');
    const eleven = Array.from({ length: 11 }, () => seed.mobile());
    for (const m of eleven) expect((await otp.request(m, { ip })).outcome).toBe('accepted');

    // 60 per hour: the 61st is refused, the 60th accepted
    const ipH = otp.key('ip');
    await seedLog(OTP_IP_CODES_PER_HOUR - 1, { ip: () => ipH, ago: 600 });
    expect((await otp.request(seed.mobile(), { ip: ipH })).outcome).toBe('accepted');
    const hour = await otp.request(seed.mobile(), { ip: ipH });
    expect(hour.outcome).toBe('limited');
    expect(hour.retry_after_s).toBeGreaterThan(0);
    expect(hour.retry_after_s).toBeLessThanOrEqual(3600);

    // 300 per day (older than an hour)
    const ipD = otp.key('ip');
    await seedLog(OTP_IP_CODES_PER_DAY, { ip: () => ipD, ago: 2 * 3600 });
    const day = await otp.request(seed.mobile(), { ip: ipD });
    expect(day.outcome).toBe('limited');
    expect(day.retry_after_s).toBeGreaterThan(3600);
    const ipD2 = otp.key('ip');
    await seedLog(OTP_IP_CODES_PER_DAY - 1, { ip: () => ipD2, ago: 2 * 3600 });
    expect((await otp.request(seed.mobile(), { ip: ipD2 })).outcome).toBe('accepted');
  });

  it('per-number limits still hold behind a busy IP (104)', async () => {
    const ip = otp.key('ip');
    const { mobile } = await registered();
    expect((await otp.request(mobile, { ip })).outcome).toBe('accepted');
    expect((await otp.request(mobile, { ip })).outcome).toBe('limited'); // 1 per 60 s
    await backdate(seed.admin, 'otp.request_log', mobile, 61);
    expect((await otp.request(mobile, { ip })).outcome).toBe('accepted');
    await backdate(seed.admin, 'otp.request_log', mobile, 61);
    expect((await otp.request(mobile, { ip })).outcome).toBe('accepted');
    await backdate(seed.admin, 'otp.request_log', mobile, 61);
    expect((await otp.request(mobile, { ip })).outcome).toBe('limited'); // 3 per 15 min
  });

  it('subnet limits (104): 200/h, 1000/day', async () => {
    const net = otp.key('net');
    await seedLog(OTP_NET_CODES_PER_HOUR, { net, ago: 600 });
    const hour = await otp.request(seed.mobile(), { net });
    expect(hour.outcome).toBe('limited');
    expect(hour.retry_after_s).toBeGreaterThan(0);
    expect(hour.retry_after_s).toBeLessThanOrEqual(3600);

    const net2 = otp.key('net');
    await seedLog(OTP_NET_CODES_PER_DAY, { net: net2, ago: 2 * 3600 });
    const day = await otp.request(seed.mobile(), { net: net2 });
    expect(day.outcome).toBe('limited');
    expect(day.retry_after_s).toBeGreaterThan(3600);

    const net3 = otp.key('net');
    await seedLog(OTP_NET_CODES_PER_HOUR - 1, { net: net3, ago: 600 });
    expect((await otp.request(seed.mobile(), { net: net3 })).outcome).toBe('accepted');
    const net4 = otp.key('net');
    await seedLog(OTP_NET_CODES_PER_DAY - 1, { net: net4, ago: 2 * 3600 });
    expect((await otp.request(seed.mobile(), { net: net4 })).outcome).toBe('accepted');
  });

  it('a limited request is not logged and sends nothing', async () => {
    const { mobile } = await registered();
    await otp.request(mobile);
    await otp.request(mobile);
    const n = await seed.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM otp.request_log WHERE mobile = $1',
      [mobile],
    );
    expect(n.rows[0]?.n).toBe('1');
    expect(await challenges(mobile)).toHaveLength(1);
  });
});

describe('locks, breakers and caps', () => {
  /** More than 10 failed verifies in 10 min trip the spray breaker: start these tests clean. */
  async function resetBreaker() {
    await seed.admin.query('TRUNCATE otp.fail_log, otp.network_pause');
    await seed.admin.query(
      'UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL',
    );
  }

  /** Request a new-device code (or a trusted one with `device`) and spend all its tries. */
  async function burn(mobile: string, o: { device?: Buffer; registered?: boolean } = {}) {
    const known = o.registered ?? true;
    const req = known
      ? await otp.issue(mobile, o.device === undefined ? {} : { device: o.device })
      : { ...(await otp.request(mobile)), code: '123456' };
    if ('outcome' in req && req.outcome !== 'accepted') throw new Error(`request: ${req.outcome}`);
    let last = '';
    for (let i = 0; i < OTP_TRIES_PER_CODE; i++)
      last = (await otp.verify(mobile, req.binding, wrongCode(req.code), o.device ?? null)).outcome;
    // Next request clears the 60 s per-mobile gap.
    await backdate(seed.admin, 'otp.request_log', mobile, 61);
    return last;
  }

  it('Ruling 57/391: two burnt codes do not lock; the third locks new-device login for 15 min', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    for (let i = 1; i < OTP_BURNT_CODES_LOCK; i++) expect(await burn(mobile)).toBe('wrong');
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    const free = await otp.request(mobile);
    expect(free.outcome).toBe('accepted');
    // The third code: its tries carry over, so it burns after the same 3 wrong guesses.
    for (let i = 0; i < OTP_TRIES_PER_CODE; i++) await otp.verify(mobile, free.binding, '000000');
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);

    const locked = await otp.request(mobile);
    expect(locked.outcome).toBe('locked');
    expect(locked.retry_after_s).toBeGreaterThan(FIRST_LOCK - 60);
    expect(locked.retry_after_s).toBeLessThanOrEqual(FIRST_LOCK);
    expect((await otp.verify(mobile, locked.binding, '123456')).outcome).toBe('locked');

    // A stranger's wrong guesses never lock out the partner's trusted device (Ruling 45).
    const { code, binding } = await otp.issue(mobile, { device });
    expect(await otp.verify(mobile, binding, code, device)).toMatchObject({
      outcome: 'ok',
      person_id: personId,
    });

    await backdateAll(seed.admin, mobile, FIRST_LOCK + 1);
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  /** The lane's live lock in seconds (0 when none), as request_otp reports it. */
  async function lockLeft(mobile: string, device?: Buffer): Promise<number> {
    const r = await otp.request(mobile, device === undefined ? {} : { device });
    if (r.outcome === 'locked') return r.retry_after_s ?? -1;
    expect(r.outcome).toBe('accepted');
    // An accepted probe is not a request the test meant: take it back.
    await seed.admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [mobile]);
    return 0;
  }

  it('Ruling 391: locks escalate 15 min, 1 h, 4 h, then stay at 4 h; each needs fresh triggers', async () => {
    const { mobile } = await registered();
    /** Burn codes; the day's request budget is moved aside (this test is about the lock). */
    const burnMany = async (n: number) => {
      for (let i = 0; i < n; i++) {
        await seed.admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [mobile]);
        await burn(mobile);
      }
    };
    const near = (left: number, secs: number) => {
      expect(left).toBeGreaterThan(secs - 60);
      expect(left).toBeLessThanOrEqual(secs);
    };
    await burnMany(OTP_BURNT_CODES_LOCK);
    near(await lockLeft(mobile), 900);

    // After the 15 minutes, one more burnt code does not lock again: the count starts afresh.
    await backdateAll(seed.admin, mobile, 901);
    await burnMany(1);
    expect(await lockLeft(mobile)).toBe(0);
    await burnMany(OTP_BURNT_CODES_LOCK - 1);
    near(await lockLeft(mobile), 3600);

    await backdateAll(seed.admin, mobile, 3601);
    await burnMany(OTP_BURNT_CODES_LOCK);
    near(await lockLeft(mobile), 14_400);

    await backdateAll(seed.admin, mobile, 14_401);
    await burnMany(OTP_BURNT_CODES_LOCK);
    near(await lockLeft(mobile), 14_400);

    const rows = await seed.admin.query<{ detail: { lockSeconds: number; lockNo: number } }>(
      `SELECT detail FROM audit.alert WHERE code = 'otp_wrong_guess_lock' ORDER BY id`,
    );
    expect(rows.rows.map((r) => [r.detail.lockNo, r.detail.lockSeconds])).toEqual([
      [1, 900],
      [2, 3600],
      [3, 14_400],
      [4, 14_400],
    ]);

    // A day with no lock: back to 15 minutes.
    await backdateAll(seed.admin, mobile, OTP_LOCK_WINDOW_SECONDS + 1);
    await burnMany(OTP_BURNT_CODES_LOCK);
    near(await lockLeft(mobile), 900);
  });

  it('Ruling 391: the 9-wrong-guess lock escalates too, and an unlock starts again at 15 min', async () => {
    const { mobile } = await registered();
    await lockByGuesses(mobile);
    const first = await otp.request(mobile);
    expect(first.outcome).toBe('locked');
    expect(first.retry_after_s).toBeLessThanOrEqual(900);
    await backdateAll(seed.admin, mobile, 901);
    await seed.admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [mobile]);
    expect(await guessAndExpire(mobile, OTP_WRONG_GUESSES_LOCK - 1)).toEqual(
      Array(OTP_WRONG_GUESSES_LOCK - 1).fill('wrong'),
    );
    expect((await otp.request(mobile)).outcome).toBe('accepted');
    await seed.admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [mobile]);
    const { code, binding } = await otp.issue(mobile);
    expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
    const second = await otp.request(mobile);
    expect(second.outcome).toBe('locked');
    expect(second.retry_after_s).toBeGreaterThan(3500);
    expect(second.retry_after_s).toBeLessThanOrEqual(3600);

    // The unlock (Sales Connect or the CLI) clears the lock history as well.
    await seed.sync.query('SELECT * FROM auth.unlock_number($1)', [mobile]);
    const history = await seed.admin.query('SELECT 1 FROM otp.lock_log WHERE mobile = $1', [
      mobile,
    ]);
    expect(history.rowCount).toBe(0);
    await seed.admin.query('DELETE FROM otp.request_log WHERE mobile = $1', [mobile]);
    await lockByGuesses(mobile);
    const again = await otp.request(mobile);
    expect(again.outcome).toBe('locked');
    expect(again.retry_after_s).toBeLessThanOrEqual(900);
  });

  it('wrong guesses that do not use up a code do not count toward the lock', async () => {
    const { mobile } = await registered();
    for (let round = 0; round < OTP_BURNT_CODES_LOCK; round++) {
      const { code, binding } = await otp.issue(mobile);
      for (let i = 1; i < OTP_TRIES_PER_CODE; i++)
        expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
      expect((await otp.verify(mobile, binding, code)).outcome).toBe('ok');
      await backdateAll(seed.admin, mobile, 16 * 60);
    }
    const n = await seed.admin.query('SELECT 1 FROM otp.burnt_code WHERE mobile = $1', [mobile]);
    expect(n.rowCount).toBe(0);
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  it('burns older than 24 h do not count', async () => {
    const { mobile } = await registered();
    for (let i = 1; i < OTP_BURNT_CODES_LOCK; i++) await burn(mobile);
    await backdateAll(seed.admin, mobile, OTP_LOCK_WINDOW_SECONDS + 1);
    await burn(mobile);
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  /**
   * Guess twice on each new-device code and let it expire (16 min later: the code is dead and the
   * 15-minute request window is free again). Codes never burn, so only Ruling 62's backstop can
   * lock. Returns the outcome of every guess.
   */
  async function guessAndExpire(mobile: string, guesses: number): Promise<string[]> {
    const out: string[] = [];
    while (out.length < guesses) {
      const { code, binding } = await otp.issue(mobile);
      for (let i = 0; i < OTP_TRIES_PER_CODE - 1 && out.length < guesses; i++)
        out.push((await otp.verify(mobile, binding, wrongCode(code))).outcome);
      await backdateAll(seed.admin, mobile, 16 * 60);
    }
    return out;
  }

  /**
   * Ruling 62's lock, left live: 8 guesses across expiring codes, then the 9th on a fresh code
   * (guessAndExpire's last 16-minute step would outlast a 15-minute lock).
   */
  async function lockByGuesses(mobile: string): Promise<void> {
    await guessAndExpire(mobile, OTP_WRONG_GUESSES_LOCK - 1);
    const { code, binding } = await otp.issue(mobile);
    expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
  }

  it('Ruling 62: 9 new-device wrong guesses across expiring codes lock the number; 8 do not', async () => {
    const { mobile } = await registered();
    expect(await guessAndExpire(mobile, OTP_WRONG_GUESSES_LOCK - 1)).toEqual(
      Array(OTP_WRONG_GUESSES_LOCK - 1).fill('wrong'),
    );
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    const burnt = await seed.admin.query('SELECT 1 FROM otp.burnt_code WHERE mobile = $1', [
      mobile,
    ]);
    expect(burnt.rowCount).toBe(0);

    // The 9th guess (on the day's 5th code) is still answered `wrong`, and locks.
    const { code, binding } = await otp.issue(mobile);
    expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('locked');
    await backdate(seed.admin, 'otp.request_log', mobile, OTP_LOCK_WINDOW_SECONDS + 1);
    const locked = await otp.request(mobile);
    expect(locked.outcome).toBe('locked');
    expect(locked.retry_after_s).toBeGreaterThan(FIRST_LOCK - 60);
    expect(locked.retry_after_s).toBeLessThanOrEqual(FIRST_LOCK);
  });

  it('Ruling 62: wrong guesses older than 24 h, or from a trusted device, do not count', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    await guessAndExpire(mobile, OTP_WRONG_GUESSES_LOCK - 1);
    await backdateAll(seed.admin, mobile, OTP_LOCK_WINDOW_SECONDS + 1);
    // Trusted-lane guesses that never burn a code do not count either.
    for (let round = 0; round < 2; round++) {
      const t = await otp.issue(mobile, { device });
      for (let i = 0; i < OTP_TRIES_PER_CODE - 1; i++)
        await otp.verify(mobile, t.binding, wrongCode(t.code), device);
      await backdateAll(seed.admin, mobile, 16 * 60);
    }
    expect(await guessAndExpire(mobile, 1)).toEqual(['wrong']);
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  it('Ruling 62 (M2): an unlocked number does not re-lock on its next wrong guess', async () => {
    const { mobile } = await registered();
    await lockByGuesses(mobile);
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);

    const r = await seed.sync.query('SELECT * FROM auth.unlock_number($1)', [mobile]);
    expect(r.rows).toEqual([{ was_locked: true, burnt: 0 }]);
    const left = await seed.admin.query(
      'SELECT 1 FROM otp.fail_log WHERE mobile = $1 AND NOT trusted',
      [mobile],
    );
    expect(left.rowCount).toBe(0);

    // Only the day's request budget is moved on; the guesses stay as unlock left them.
    await backdate(seed.admin, 'otp.request_log', mobile, OTP_LOCK_WINDOW_SECONDS + 1);
    const { code, binding } = await otp.issue(mobile);
    expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
    expect((await otp.verify(mobile, binding, code)).outcome).toBe('ok');
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);
  });

  it('a trusted device that burns three codes locks its own lane only', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    for (let i = 0; i < OTP_BURNT_CODES_LOCK; i++) await burn(mobile, { device });
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);
    const locked = await otp.request(mobile, { device });
    expect(locked.outcome).toBe('locked');
    expect(locked.retry_after_s).toBeGreaterThan(FIRST_LOCK - 60);
    expect(locked.retry_after_s).toBeLessThanOrEqual(FIRST_LOCK);
    // The new-device lane counts its own burns.
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  it('an unregistered number is locked the same way (anti-enumeration)', async () => {
    const unknown = seed.mobile();
    const { mobile } = await registered();
    for (const m of [unknown, mobile]) {
      const outcomes: string[] = [];
      for (let i = 0; i < OTP_BURNT_CODES_LOCK; i++)
        outcomes.push(await burn(m, { registered: m === mobile }));
      expect(outcomes).toEqual(['wrong', 'wrong', 'wrong']);
      await resetBreaker();
      const locked = await otp.request(m);
      expect(locked.outcome).toBe('locked');
      expect(locked.retry_after_s).toBeGreaterThan(FIRST_LOCK - 60);
      expect(locked.retry_after_s).toBeLessThanOrEqual(FIRST_LOCK);
    }
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }, { severity: 2 }]);
  });

  it('auth.unlock_number (portal_sync) clears the lock and the burns', async () => {
    const { mobile } = await registered();
    for (let i = 0; i < OTP_BURNT_CODES_LOCK; i++) await burn(mobile);
    expect((await otp.request(mobile)).outcome).toBe('locked');

    const r = await seed.sync.query<{ was_locked: boolean; burnt: number }>(
      'SELECT * FROM auth.unlock_number($1)',
      [mobile],
    );
    expect(r.rows).toEqual([{ was_locked: true, burnt: OTP_BURNT_CODES_LOCK }]);
    // Free again, and the burns went with the lock: one more burn does not lock at once.
    await backdate(seed.admin, 'otp.request_log', mobile, 16 * 60);
    await resetBreaker();
    expect(await burn(mobile)).toBe('wrong');
    const live = await seed.admin.query(
      'SELECT 1 FROM otp.number_lock WHERE mobile = $1 AND locked_until > now()',
      [mobile],
    );
    expect(live.rowCount).toBe(0);
    expect(await alerts('otp_wrong_guess_lock')).toEqual([{ severity: 2 }]);

    const again = await seed.sync.query('SELECT * FROM auth.unlock_number($1)', [mobile]);
    expect(again.rows).toEqual([{ was_locked: false, burnt: 1 }]);
    await expect(auth.query('SELECT * FROM auth.unlock_number($1)', [mobile])).rejects.toThrow(
      /permission denied/,
    );
  });

  it('wrong guesses from a trusted device do not lock the number', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    for (let round = 0; round < 2; round++) {
      const { code, binding } = await otp.issue(mobile, { device });
      for (let i = 0; i < 3; i++) await otp.verify(mobile, binding, wrongCode(code), device);
    }
    // one new-device wrong guess: 1 counted failure, not 7
    const r = await otp.request(mobile);
    expect(r.outcome).toBe('accepted');
    expect((await otp.verify(mobile, r.binding, '123456')).outcome).toBe('wrong');
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    await backdate(seed.admin, 'otp.request_log', mobile, 61);
    expect((await otp.request(mobile)).outcome).toBe('accepted');
  });

  // Security review 30-11: 11 failures in 10 min (from 11 networks here) used to pause
  // new-device login for everyone; now only the networks involved are refused.
  it('spray breaker refuses the networks involved after 11 failures in 10 min, not everyone', async () => {
    const nets: string[] = [];
    for (let i = 0; i < 11; i++) {
      const m = seed.mobile();
      const net = otp.key('net');
      nets.push(net);
      const r = await otp.request(m, { net });
      expect(r.outcome).toBe('accepted');
      await otp.verify(m, r.binding, '123456');
    }
    expect(await alerts('otp_spray_breaker')).toEqual([{ severity: 1 }]);
    const held = await otp.request(seed.mobile(), { net: nets[0] ?? '' });
    expect(held.outcome).toBe('limited');
    expect(held.retry_after_s).toBeGreaterThan(14 * 60);
    expect(held.retry_after_s).toBeLessThanOrEqual(15 * 60);
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');

    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const { code, binding } = await otp.issue(mobile, { device, net: nets[0] ?? '' });
    expect((await otp.verify(mobile, binding, code, device)).outcome).toBe('ok');
  });

  it('ten failures in 10 min do not trip the spray breaker', async () => {
    for (let i = 0; i < 10; i++) {
      const m = seed.mobile();
      const r = await otp.request(m);
      await otp.verify(m, r.binding, '123456');
    }
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
  });

  it('global cap (2000 by default, set here to 50) pauses new-device requests; trusted continues', async () => {
    const cap = await seed.admin.query<{ c: number }>(
      'SELECT otp_daily_cap AS c FROM auth.login_control',
    );
    expect(cap.rows[0]?.c).toBe(OTP_GLOBAL_DAILY_CAP);
    await seed.admin.query('UPDATE auth.login_control SET otp_daily_cap = 50');
    await seedLog(50, { real: true, ago: 3600 });
    const { mobile, personId } = await registered();
    expect((await otp.request(mobile)).outcome).toBe('paused');
    expect((await otp.request(seed.mobile())).outcome).toBe('paused');
    expect(await alerts('otp_global_cap')).toEqual([{ severity: 1 }]);
    const device = await trust(personId);
    const { code, binding } = await otp.issue(mobile, { device });
    expect((await otp.verify(mobile, binding, code, device)).outcome).toBe('ok');
  });

  it('Ruling 391: 200 real codes in a day no longer pause anyone', async () => {
    await seedLog(200, { real: true, ago: 3600 });
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap')).toEqual([]);
  });

  it('Ruling 391: alerts at 70 % and 90 % of the cap, once each, before the pause', async () => {
    await seed.admin.query('UPDATE auth.login_control SET otp_daily_cap = 20');
    await seedLog(12, { real: true, ago: 3600 });
    // 13 of 20: no alert; unknown numbers (no code sent) never count.
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap_70')).toEqual([]);
    // 14 of 20 = 70 %: one severity-2 alert, and only one.
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap_70')).toEqual([{ severity: 2 }]);
    // A trusted device's code counts too (15, 16, 17 of 20).
    const p = await registered();
    const device = await trust(p.personId);
    for (let i = 0; i < 3; i++)
      expect((await otp.request(p.mobile, { device })).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap_70')).toEqual([{ severity: 2 }]);
    expect(await alerts('otp_global_cap_90')).toEqual([]);
    // 18 of 20 = 90 %: one severity-1 alert. Sign-in still works.
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap_90')).toEqual([{ severity: 1 }]);
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect((await otp.request((await registered()).mobile)).outcome).toBe('accepted');
    expect(await alerts('otp_global_cap_70')).toEqual([{ severity: 2 }]);
    expect(await alerts('otp_global_cap_90')).toEqual([{ severity: 1 }]);
    expect(await alerts('otp_global_cap')).toEqual([]);
    // 20 of 20: only now are new devices paused.
    expect((await otp.request((await registered()).mobile)).outcome).toBe('paused');
    expect(await alerts('otp_global_cap')).toEqual([{ severity: 1 }]);
    const detail = await seed.admin.query<{ detail: unknown }>(
      `SELECT detail FROM audit.alert WHERE code = 'otp_global_cap_90'`,
    );
    expect(detail.rows[0]?.detail).toEqual({ sends24h: 18, cap: 20, percent: 90 });
  });

  it('Ruling 391: the cap must be a positive number', async () => {
    await expect(
      seed.admin.query('UPDATE auth.login_control SET otp_daily_cap = 0'),
    ).rejects.toThrow(/check constraint/);
  });

  it('trusted quota is separate: 10 per day (Ruling 391), unaffected by a stranger', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    // a stranger uses up the new-device quota for this number
    for (let i = 0; i < OTP_DAILY_CODES; i++) {
      expect((await otp.request(mobile)).outcome).toBe('accepted');
      await backdate(seed.admin, 'otp.request_log', mobile, 16 * 60);
    }
    expect((await otp.request(mobile)).outcome).toBe('limited');
    for (let i = 0; i < OTP_DAILY_CODES; i++)
      expect((await otp.request(mobile, { device })).outcome).toBe('accepted');
    const eleventh = await otp.request(mobile, { device });
    expect(eleventh.outcome).toBe('limited');
    expect(eleventh.retry_after_s).toBeGreaterThan(0);
  });

  it('a device of another person, or of a blocked person, is not trusted', async () => {
    const a = await registered();
    const b = await registered();
    const deviceB = await trust(b.personId);
    await seed.admin.query(
      "INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')",
      [a.mobile],
    );
    expect((await otp.request(a.mobile, { device: deviceB })).outcome).toBe('locked');

    const c = await registered();
    const deviceC = await trust(c.personId);
    await seed.sync.query(
      `UPDATE auth.person SET status = 'blocked', version = version + 1 WHERE id = $1`,
      [c.personId],
    );
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')`,
      [c.mobile],
    );
    expect((await otp.request(c.mobile, { device: deviceC })).outcome).toBe('locked');
  });
});

describe('per-IP wrong-guess limit (104)', () => {
  /** One new-device code for a fresh unknown number from `ip`, and `n` wrong guesses on it. */
  async function guessFrom(ip: string, net: string, n: number) {
    const mobile = seed.mobile();
    const r = await otp.request(mobile, { ip, net });
    expect(r.outcome).toBe('accepted');
    for (let i = 0; i < n; i++)
      expect((await otp.verify(mobile, r.binding, '123456')).outcome).toBe('wrong');
  }

  it('request_otp keeps the IP on the challenge; verify_otp copies it into the fail log', async () => {
    const ip = otp.key('ip');
    await guessFrom(ip, otp.key('net'), 1);
    const f = await seed.admin.query<{ ip_key: string }>('SELECT ip_key FROM otp.fail_log');
    expect(f.rows).toEqual([{ ip_key: ip }]);
  });

  it('20 wrong guesses from one IP in an hour are fine; the 21st refuses its new requests and verifies', async () => {
    const ip = otp.key('ip');
    const net = otp.key('net'); // one network: the spray breaker needs 3
    for (let i = 0; i < 6; i++) await guessFrom(ip, net, OTP_TRIES_PER_CODE); // 18
    await guessFrom(ip, net, 2); // 20
    // a live code from this IP, for a registered number, asked before the limit
    const { mobile, personId } = await registered();
    const live = await otp.issue(mobile, { ip, net });
    expect((await otp.request(seed.mobile(), { ip, net })).outcome).toBe('accepted');

    // the 21st wrong guess
    const m21 = seed.mobile();
    const r21 = await otp.request(m21, { ip, net });
    expect((await otp.verify(m21, r21.binding, '123456')).outcome).toBe('wrong');

    const refused = await otp.request(seed.mobile(), { ip, net });
    expect(refused.outcome).toBe('limited');
    expect(refused.retry_after_s).toBeGreaterThan(3500);
    expect(refused.retry_after_s).toBeLessThanOrEqual(3600);
    // a verify of a code asked for from that IP waits too, spending no try (even the right code)
    expect((await otp.verify(mobile, live.binding, live.code)).outcome).toBe('limited');
    const login = await auth.query<{ outcome: string; retry_after_s: number | null }>(
      'SELECT outcome, retry_after_s FROM auth.verify_otp_login($1, $2, $3, $4)',
      [mobile, live.binding, live.code, null],
    );
    expect(login.rows[0]?.outcome).toBe('limited');
    expect(login.rows[0]?.retry_after_s).toBeGreaterThan(3500);
    const tries = await seed.admin.query<{ tries_left: number }>(
      'SELECT tries_left FROM otp.challenge WHERE mobile = $1 AND status = $2',
      [mobile, 'live'],
    );
    expect(tries.rows).toEqual([{ tries_left: OTP_TRIES_PER_CODE }]);
    const fails = await seed.admin.query<{ n: string }>('SELECT count(*) AS n FROM otp.fail_log');
    expect(fails.rows[0]?.n).toBe('21');

    // another IP on the same network, and a trusted device on the same IP, are not affected
    expect((await otp.request(seed.mobile(), { ip: otp.key('ip'), net })).outcome).toBe('accepted');
    const device = await trust(personId);
    expect((await otp.request(mobile, { ip, net, device })).outcome).toBe('accepted');

    // once the oldest guess leaves the hour, the IP is back to 20 and may ask again
    await seed.admin.query(
      `UPDATE otp.fail_log SET at = at - interval '1 hour' WHERE at = (SELECT min(at) FROM otp.fail_log)`,
    );
    expect((await otp.request(seed.mobile(), { ip, net })).outcome).toBe('accepted');
  });

  it('wrong guesses older than an hour, or from a trusted device, do not count', async () => {
    const ip = otp.key('ip');
    await seed.admin.query(
      `INSERT INTO otp.fail_log (at, mobile, trusted, net_key, ip_key)
       SELECT now() - interval '61 minutes', $1, false, 'n', $2 FROM generate_series(1, 30)`,
      [seed.mobile(), ip],
    );
    await seed.admin.query(
      `INSERT INTO otp.fail_log (at, mobile, trusted, net_key, ip_key)
       SELECT now() - interval '5 minutes', $1, true, 'n', $2 FROM generate_series(1, 30)`,
      [seed.mobile(), ip],
    );
    expect((await otp.request(seed.mobile(), { ip })).outcome).toBe('accepted');
  });
});

describe('who gets a code', () => {
  /** request, wrong, wrong, resend inside 60 s, request after 61 s */
  async function script(mobile: string) {
    const out: unknown[] = [];
    const r = await otp.request(mobile);
    out.push([r.outcome, r.retry_after_s]);
    for (let i = 0; i < 2; i++) {
      const v = await otp.verify(mobile, r.binding, '123456');
      out.push([v.outcome, v.person_id, v.tries_left]);
    }
    await backdateAll(seed.admin, mobile, 30);
    const again = await otp.request(mobile);
    out.push([again.outcome, again.retry_after_s]);
    await backdateAll(seed.admin, mobile, 31);
    const later = await otp.request(mobile);
    out.push([later.outcome, later.retry_after_s]);
    out.push((await challenges(mobile)).map((c) => [c.status, c.tries_left]));
    return out;
  }

  it('unknown number gets identical outcomes and counters', async () => {
    const { mobile } = await registered();
    const unknown = seed.mobile();
    const a = await script(mobile);
    const b = await script(unknown);
    expect(b).toEqual(a);
    expect(a[3]).toEqual(['limited', 30]);
    const pending = await seed.admin.query<{ send_state: string }>(
      'SELECT DISTINCT send_state FROM otp.challenge WHERE mobile = $1',
      [unknown],
    );
    expect(pending.rows.map((r) => r.send_state)).toEqual(['none']);
    const real = await seed.admin.query<{ real: boolean }>(
      'SELECT DISTINCT real FROM otp.request_log WHERE mobile = ANY($1) ORDER BY real',
      [[mobile, unknown]],
    );
    expect(real.rows.map((r) => r.real)).toEqual([false, true]);
  });

  it('blocked person and person without an active firm get no send', async () => {
    const blocked = seed.mobile();
    await seed.membership(await seed.person('blocked', blocked), await seed.firm(true));
    const inactiveFirm = seed.mobile();
    await seed.membership(await seed.person('active', inactiveFirm), await seed.firm(false));
    const blockedMembership = seed.mobile();
    await seed.membership(
      await seed.person('active', blockedMembership),
      await seed.firm(true),
      'owner',
      'blocked',
    );
    const noFirm = seed.mobile();
    await seed.person('active', noFirm);
    const notYet = await registered();
    await seed.sync.query(
      `UPDATE auth.person SET login_not_before = now() + interval '1 day', version = version + 1
        WHERE id = $1`,
      [notYet.personId],
    );
    for (const m of [blocked, inactiveFirm, blockedMembership, noFirm, notYet.mobile]) {
      expect((await otp.request(m)).outcome, m).toBe('accepted');
      expect(
        (await challenges(m)).map((c) => c.send_state),
        m,
      ).toEqual(['none']);
    }
    const ok = await registered();
    await otp.request(ok.mobile);
    expect((await challenges(ok.mobile)).map((c) => c.send_state)).toEqual(['pending']);
  });

  it('a real request notifies otp_send; an unknown one does not', async () => {
    const l = await connectAs('SYNC');
    let n = 0;
    try {
      l.on('notification', (m) => {
        if (m.channel === 'otp_send') n++;
      });
      await l.query('LISTEN otp_send');
      // Notifications arrive in commit order: once the registered one is in, an unknown
      // number's would have arrived before it.
      await otp.request(seed.mobile());
      await otp.request((await registered()).mobile);
      await waitUntil(() => n >= 1);
      await new Promise((r) => setTimeout(r, 50));
      expect(n).toBe(1);
    } finally {
      await l.end();
    }
  });
});

describe('isolation (015, re-review O1)', () => {
  it('request_otp refuses a REPEATABLE READ caller, so a stale snapshot cannot beat the limits', async () => {
    const { mobile } = await registered();
    const a = await connectAs('AUTH');
    const call = (c: pg.Client) =>
      c.query<{ outcome: string }>('SELECT outcome FROM auth.request_otp($1, $2, $3, $4, NULL)', [
        mobile,
        otp.key('ip'),
        otp.key('net'),
        randomBytes(32),
      ]);
    try {
      await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await a.query('SELECT 1');
      expect((await otp.request(mobile)).outcome).toBe('accepted');
      await expect(call(a)).rejects.toThrow(/read committed/);
      await a.query('ROLLBACK');
      // The default level sees the first request: one code a minute per number.
      expect((await call(a)).rows[0]?.outcome).toBe('limited');
    } finally {
      await a.end();
    }
  });
});

describe('verify isolation (016, Ruling 65)', () => {
  it('verify_otp and verify_otp_login refuse a REPEATABLE READ caller; tries still count in READ COMMITTED', async () => {
    const { mobile } = await registered();
    const sent = await otp.issue(mobile);
    const wrong = wrongCode(sent.code);
    const a = await connectAs('AUTH');
    try {
      // A's snapshot is fixed before B's wrong guess uses a try.
      await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await a.query('SELECT 1');
      expect((await otp.verify(mobile, sent.binding, wrong)).outcome).toBe('wrong');
      await expect(
        a.query('SELECT * FROM auth.verify_otp($1, $2, $3, NULL)', [mobile, sent.binding, wrong]),
      ).rejects.toThrow(/read committed/);
      await a.query('ROLLBACK');
      await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await expect(
        a.query('SELECT * FROM auth.verify_otp_login($1, $2, $3, NULL)', [
          mobile,
          sent.binding,
          wrong,
        ]),
      ).rejects.toThrow(/read committed/);
      await a.query('ROLLBACK');
      // The default level sees B's guess: one try was used, one more leaves the last.
      const rc = await a.query<{ outcome: string; tries_left: number }>(
        'SELECT outcome, tries_left FROM auth.verify_otp($1, $2, $3, NULL)',
        [mobile, sent.binding, wrong],
      );
      expect(rc.rows[0]).toEqual({ outcome: 'wrong', tries_left: 1 });
    } finally {
      await a.end();
    }
  });
});

describe('send side', () => {
  it('set_otp_code refuses a non-sending challenge and a 7-digit code', async () => {
    const { mobile } = await registered();
    await otp.request(mobile);
    const id = (
      await seed.admin.query<{ id: string }>('SELECT id FROM otp.challenge WHERE mobile = $1', [
        mobile,
      ])
    ).rows[0]?.id;
    const set = async (code: string) =>
      (await seed.sync.query<{ ok: boolean }>('SELECT auth.set_otp_code($1, $2) AS ok', [id, code]))
        .rows[0]?.ok;
    expect(await set('123456')).toBe(false); // still pending
    const claimed = await seed.sync.query<{ challenge_id: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    expect(claimed.rows.map((r) => r.challenge_id)).toContain(id);
    expect(await set('1234567')).toBe(false);
    expect(await set('1234567a')).toBe(false);
    expect(await set('123456')).toBe(true);
    expect(await set('654321')).toBe(false); // already sent
    const row = await seed.admin.query<{ code_hmac: Buffer; send_state: string }>(
      'SELECT code_hmac, send_state FROM otp.challenge WHERE id = $1',
      [id],
    );
    expect(row.rows[0]?.send_state).toBe('sent');
    expect(row.rows[0]?.code_hmac.toString('utf8')).not.toContain('123456');
    expect(row.rows[0]?.code_hmac).toHaveLength(32);
  });

  it('claim skips expired and void challenges, and claims each send once', async () => {
    const a = await registered();
    const b = await registered();
    await otp.request(a.mobile);
    await otp.request(b.mobile);
    await backdate(seed.admin, 'otp.challenge', a.mobile, 301);
    const first = await seed.sync.query<{ mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    expect(first.rows.map((r) => r.mobile)).toContain(b.mobile);
    expect(first.rows.map((r) => r.mobile)).not.toContain(a.mobile);
    const again = await seed.sync.query<{ mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    expect(again.rows.map((r) => r.mobile)).not.toContain(b.mobile);
  });

  it('security M1 (014): a failed send keeps the code live, so a registered number answers like an unregistered one', async () => {
    const { mobile } = await registered();
    const r = await otp.request(mobile);
    const { challengeId } = await otp.deliver(mobile);
    await seed.sync.query('SELECT auth.fail_otp_send($1)', [challengeId]);
    expect(await challenges(mobile)).toEqual([
      { status: 'live', send_state: 'failed', tries_left: 3 },
    ]);
    // The delivered code never reached the partner; any guess is `wrong`, as for an unknown number.
    const unknown = seed.mobile();
    const u = await otp.request(unknown);
    expect((await otp.verify(mobile, r.binding, '123456')).outcome).toBe('wrong');
    expect((await otp.verify(unknown, u.binding, '123456')).outcome).toBe('wrong');
  });

  it('code M4 (014): fail_otp_send leaves a used or void code as it is', async () => {
    const { mobile } = await registered();
    const r = await otp.request(mobile);
    const { challengeId, code } = await otp.deliver(mobile);
    expect((await otp.verify(mobile, r.binding, code)).outcome).toBe('ok');
    await seed.sync.query('SELECT auth.fail_otp_send($1)', [challengeId]);
    expect((await challenges(mobile)).map((c) => c.status)).toEqual(['used']);
  });

  it('security I1 (014): a code asked for on the old number is void once the number changes', async () => {
    const { mobile, personId } = await registered();
    const r = await otp.request(mobile);
    const { code } = await otp.deliver(mobile);
    // What the worker's held contact change does (jobs.ts applyOne).
    await seed.admin.query(
      'UPDATE auth.person SET mobile = $2, version = version + 1 WHERE id = $1',
      [personId, seed.mobile()],
    );
    expect((await otp.verify(mobile, r.binding, code)).outcome).toBe('expired');
    expect((await challenges(mobile)).map((c) => c.status)).toEqual(['void']);
  });

  it('runtime roles cannot call the other side', async () => {
    await expect(
      seed.sync.query('SELECT * FROM auth.verify_otp($1, $2, $3, NULL)', [
        '+910000000000',
        Buffer.alloc(32),
        '123456',
      ]),
    ).rejects.toThrow(/permission denied/);
    await expect(auth.query('SELECT * FROM auth.claim_otp_sends(1)')).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('purge', () => {
  it('purge removes otp rows older than 24h and devices unused 90 days', async () => {
    const old = await registered();
    const fresh = await registered();
    const oldDevice = await trust(old.personId);
    const freshDevice = await trust(fresh.personId);
    for (const m of [old.mobile, fresh.mobile]) {
      const r = await otp.request(m);
      await otp.verify(m, r.binding, '123456');
    }
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() - interval '1 second'),
              ($2, now() + interval '1 hour')`,
      [old.mobile, fresh.mobile],
    );
    await backdate(seed.admin, 'otp.request_log', old.mobile, 24 * 3600 + 1);
    await backdate(seed.admin, 'otp.fail_log', old.mobile, 24 * 3600 + 1);
    await backdate(seed.admin, 'otp.challenge', old.mobile, 24 * 3600 + 1);
    await seed.admin.query(
      `INSERT INTO otp.burnt_code (challenge_id, at, mobile, trusted)
       VALUES (gen_random_uuid(), now() - interval '24 hours 1 second', $1, false),
              (gen_random_uuid(), now(), $2, false)`,
      [old.mobile, fresh.mobile],
    );
    await seed.admin.query(
      `INSERT INTO otp.lock_log (at, mobile, trusted, seconds)
       VALUES (now() - interval '24 hours 1 second', $1, false, 900), (now(), $2, false, 900)`,
      [old.mobile, fresh.mobile],
    );
    await seed.admin.query(
      `UPDATE auth.trusted_device SET last_used_at = now() - interval '90 days 1 second'
        WHERE token_hash = $1`,
      [oldDevice],
    );
    const outbox = await seed.admin.query<{ id: string }>(
      `INSERT INTO auth.message_outbox (kind, params, sent_at) VALUES
         ('login_alert', $1, now() - interval '31 days'),
         ('login_alert', $1, now() - interval '29 days'),
         ('login_alert', $1, NULL)
       RETURNING id`,
      [{ test: seed.run }],
    );

    await seed.sync.query('SELECT auth.purge_login_records()');

    for (const t of [
      'otp.request_log',
      'otp.fail_log',
      'otp.challenge',
      'otp.number_lock',
      'otp.burnt_code',
      'otp.lock_log',
    ]) {
      const r = await seed.admin.query<{ mobile: string }>(
        `SELECT DISTINCT mobile FROM ${t} WHERE mobile = ANY($1)`,
        [[old.mobile, fresh.mobile]],
      );
      expect(
        r.rows.map((x) => x.mobile),
        t,
      ).toEqual([fresh.mobile]);
    }
    const devices = await seed.admin.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM auth.trusted_device WHERE token_hash = ANY($1)',
      [[oldDevice, freshDevice]],
    );
    expect(devices.rows.map((d) => d.token_hash.toString('hex'))).toEqual([
      freshDevice.toString('hex'),
    ]);
    const left = await seed.admin.query<{ id: string }>(
      'SELECT id FROM auth.message_outbox WHERE id = ANY($1) ORDER BY id',
      [outbox.rows.map((r) => r.id)],
    );
    expect(left.rows.map((r) => r.id)).toEqual(outbox.rows.slice(1).map((r) => r.id));
    await seed.admin.query('DELETE FROM auth.message_outbox WHERE id = ANY($1)', [
      outbox.rows.map((r) => r.id),
    ]);
  });
});

describe('device deletion (004)', () => {
  /** A trusted device plus a live trusted-lane code and a live new-device code. */
  async function twoLiveCodes() {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const trusted = await otp.issue(mobile, { device });
    const stranger = await otp.issue(mobile);
    const id = await seed.admin.query<{ id: string }>(
      'SELECT id FROM auth.trusted_device WHERE token_hash = $1',
      [device],
    );
    return { mobile, personId, device, deviceId: id.rows[0]?.id ?? '', trusted, stranger };
  }

  it('deleting a device voids its live trusted codes in the same transaction', async () => {
    const c = await twoLiveCodes();
    // what the API does on "log out this device" and on the 4th-device eviction
    const auth2 = await connectAs('AUTH');
    try {
      await auth2.query('BEGIN');
      await auth2.query('DELETE FROM auth.trusted_device WHERE person_id = $1 AND id = $2', [
        c.personId,
        c.deviceId,
      ]);
      const inTx = await auth2.query<{ n: string }>(
        `SELECT count(*) AS n FROM auth.trusted_device WHERE id = $1`,
        [c.deviceId],
      );
      expect(inTx.rows[0]?.n).toBe('0');
      await auth2.query('ROLLBACK');
    } finally {
      await auth2.end();
    }
    // rolled back: the trusted code is still live and still needs its device
    expect(await otp.verify(c.mobile, c.trusted.binding, c.trusted.code)).toMatchObject({
      outcome: 'expired',
    });
    await auth.query('DELETE FROM auth.trusted_device WHERE person_id = $1 AND id = $2', [
      c.personId,
      c.deviceId,
    ]);
    // The FK sets device_id to NULL; without the void this would now verify as a new-device code.
    expect(await otp.verify(c.mobile, c.trusted.binding, c.trusted.code)).toMatchObject({
      outcome: 'expired',
    });
    const rows = await seed.admin.query<{ status: string; device_id: string | null }>(
      'SELECT status, device_id FROM otp.challenge WHERE id = $1',
      [c.trusted.challengeId],
    );
    expect(rows.rows[0]).toEqual({ status: 'void', device_id: null });
    // the other lane is untouched
    expect(await otp.verify(c.mobile, c.stranger.binding, c.stranger.code)).toMatchObject({
      outcome: 'ok',
      person_id: c.personId,
    });
  });

  it('the 90-day purge voids the purged device live trusted codes', async () => {
    const c = await twoLiveCodes();
    await seed.admin.query(
      `UPDATE auth.trusted_device SET last_used_at = now() - interval '90 days 1 second'
        WHERE id = $1`,
      [c.deviceId],
    );
    await seed.sync.query('SELECT auth.purge_login_records()');
    const rows = await seed.admin.query<{ status: string }>(
      'SELECT status FROM otp.challenge WHERE id = ANY($1) ORDER BY created_at',
      [[c.trusted.challengeId, c.stranger.challengeId]],
    );
    expect(rows.rows.map((r) => r.status)).toEqual(['void', 'live']);
    expect((await otp.verify(c.mobile, c.trusted.binding, c.trusted.code)).outcome).toBe('expired');
  });

  it('a used or already void code is left as it is', async () => {
    const c = await twoLiveCodes();
    expect((await otp.verify(c.mobile, c.trusted.binding, c.trusted.code, c.device)).outcome).toBe(
      'ok',
    );
    await auth.query('DELETE FROM auth.trusted_device WHERE id = $1', [c.deviceId]);
    const rows = await seed.admin.query<{ status: string }>(
      'SELECT status FROM otp.challenge WHERE id = $1',
      [c.trusted.challengeId],
    );
    expect(rows.rows[0]?.status).toBe('used');
  });

  it('the void trigger function is SECURITY DEFINER, pinned and not callable by anyone', async () => {
    const r = await seed.admin.query<{
      secdef: boolean;
      config: string[] | null;
      acl: string | null;
    }>(
      `SELECT p.prosecdef AS secdef, p.proconfig AS config, p.proacl::text AS acl
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'auth' AND p.proname = 'void_device_otp'`,
    );
    expect(r.rows[0]?.secdef).toBe(true);
    expect(r.rows[0]?.config).toEqual(['search_path=pg_catalog, pg_temp']);
    for (const role of ['portal_api', 'portal_auth', 'portal_sync']) {
      const can = await seed.admin.query<{ ok: boolean }>(
        `SELECT has_function_privilege($1, 'auth.void_device_otp()', 'EXECUTE') AS ok`,
        [role],
      );
      expect(can.rows[0]?.ok, role).toBe(false);
    }
  });
});

describe('verify_otp_login (005)', () => {
  const login = async (
    mobile: string,
    binding: Buffer,
    code: string,
    device: Buffer | null = null,
  ) =>
    (
      await auth.query<{
        outcome: string;
        person_id: string | null;
        tries_left: number | null;
        device_id: string | null;
        retry_after_s: number | null;
      }>('SELECT * FROM auth.verify_otp_login($1, $2, $3, $4)', [mobile, binding, code, device])
    ).rows[0];

  it('returns the lane device of the verified code, never the token sent now', async () => {
    const { mobile, personId } = await registered();
    const device = await trust(personId);
    const id = (
      await seed.admin.query<{ id: string }>(
        'SELECT id FROM auth.trusted_device WHERE token_hash = $1',
        [device],
      )
    ).rows[0]?.id;
    const trusted = await otp.issue(mobile, { device });
    expect(await login(mobile, trusted.binding, trusted.code, device)).toMatchObject({
      outcome: 'ok',
      person_id: personId,
      device_id: id,
    });
    // a new-device code verified with a valid token still has no lane device
    const fresh = await otp.issue(mobile);
    expect(await login(mobile, fresh.binding, fresh.code, device)).toMatchObject({
      outcome: 'ok',
      device_id: null,
    });
  });

  it('locked and paused carry retry_after_s', async () => {
    const { mobile } = await registered();
    const c = await otp.issue(mobile);
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, locked_until) VALUES ($1, now() + interval '1 hour')`,
      [mobile],
    );
    const locked = await login(mobile, c.binding, c.code);
    expect(locked?.outcome).toBe('locked');
    expect(locked?.retry_after_s).toBeGreaterThan(3500);
    await seed.admin.query('DELETE FROM otp.number_lock WHERE mobile = $1', [mobile]);
    await seed.admin.query(
      `UPDATE auth.login_control SET otp_paused_until = now() + interval '10 minutes'`,
    );
    const paused = await login(mobile, c.binding, c.code);
    expect(paused?.outcome).toBe('paused');
    expect(paused?.retry_after_s).toBeGreaterThan(500);
  });

  it('only portal_auth may call it', async () => {
    for (const role of ['portal_api', 'portal_auth', 'portal_sync']) {
      const can = await seed.admin.query<{ ok: boolean }>(
        `SELECT has_function_privilege($1, 'auth.verify_otp_login(text, bytea, text, bytea)', 'EXECUTE') AS ok`,
        [role],
      );
      expect(can.rows[0]?.ok, role).toBe(role === 'portal_auth');
    }
  });
});

describe('migration 003', () => {
  it('fails with a clear message when pgcrypto is not in schema otp', async () => {
    const sql = readFileSync(
      new URL('../migrations/003_otp_functions.sql', import.meta.url),
      'utf8',
    );
    const guard = /-- guard:pgcrypto\n([\s\S]*?)-- end guard:pgcrypto/.exec(sql)?.[1] ?? '';
    expect(guard).toMatch(/DO \$\$/);
    await seed.admin.query(guard); // the real layout passes
    await seed.admin.query('BEGIN');
    try {
      await seed.admin.query('ALTER EXTENSION pgcrypto SET SCHEMA public');
      await expect(seed.admin.query(guard)).rejects.toThrow(
        /pgcrypto must be installed in schema otp/,
      );
    } finally {
      await seed.admin.query('ROLLBACK');
    }
  });
});

describe('spray breaker counts numbers and networks (027, Ruling 240, security M8)', () => {
  /** One new-device request from `net` (a fresh IP in it) and one wrong guess. */
  async function wrongFrom(mobile: string, net: string) {
    const r = await otp.request(mobile, { net, ip: otp.key('ip') });
    expect(r.outcome).toBe('accepted');
    expect((await otp.verify(mobile, r.binding, '123456')).outcome).toBe('wrong');
  }

  async function sprayDetail() {
    return (
      await seed.admin.query<{ detail: Record<string, number> }>(
        `SELECT detail FROM audit.alert WHERE code = 'otp_spray_breaker' AND at >= $1`,
        [testStart],
      )
    ).rows.map((r) => r.detail);
  }

  it('request_otp keeps the network on the challenge; verify_otp copies it into the fail log', async () => {
    const m = seed.mobile();
    const net = otp.key('net');
    await wrongFrom(m, net);
    const ch = await seed.admin.query<{ net_key: string }>(
      'SELECT net_key FROM otp.challenge WHERE mobile = $1',
      [m],
    );
    expect(ch.rows).toEqual([{ net_key: net }]);
    const f = await seed.admin.query<{ net_key: string }>(
      'SELECT net_key FROM otp.fail_log WHERE mobile = $1',
      [m],
    );
    expect(f.rows).toEqual([{ net_key: net }]);
  });

  it('11 wrong guesses on 2 numbers, from many networks, do not pause anyone', async () => {
    const a = (await registered()).mobile;
    const b = (await registered()).mobile;
    let fails = 0;
    for (const [mobile, guesses] of [
      [a, [3, 3]],
      [b, [3, 2]],
    ] as const) {
      for (const n of guesses) {
        const { code, binding } = await otp.issue(mobile, { net: otp.key('net') });
        for (let i = 0; i < n; i++) {
          expect((await otp.verify(mobile, binding, wrongCode(code))).outcome).toBe('wrong');
          fails++;
        }
        await backdate(seed.admin, 'otp.request_log', mobile, 61);
      }
    }
    expect(fails).toBe(11);
    expect(await alerts('otp_spray_breaker')).toEqual([]);
    expect(await alerts('otp_wrong_guess_lock')).toEqual([]);
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
  });

  it('more than 10 numbers from 3 networks pause those networks, with the counts in the alert', async () => {
    const nets = [otp.key('net'), otp.key('net'), otp.key('net')];
    for (let i = 0; i < 10; i++) await wrongFrom(seed.mobile(), nets[i % 3] ?? '');
    expect(await sprayDetail()).toEqual([]);
    await wrongFrom(seed.mobile(), nets[1] ?? '');
    expect(await alerts('otp_spray_breaker')).toEqual([{ severity: 1 }]);
    expect(await sprayDetail()).toEqual([{ fails10m: 11, numbers10m: 11, networks10m: 3 }]);
    // Security review 30-11: those 3 networks are refused; a 4th network is not.
    expect((await otp.request(seed.mobile(), { net: nets[1] ?? '' })).outcome).toBe('limited');
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
  });

  it('11 numbers from one network do not pause (the per-network limits answer that)', async () => {
    const net = otp.key('net');
    for (let i = 0; i < 11; i++) await wrongFrom(seed.mobile(), net);
    expect(await alerts('otp_spray_breaker')).toEqual([]);
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
  });

  it('11 numbers from 2 networks do not pause', async () => {
    const nets = [otp.key('net'), otp.key('net')];
    for (let i = 0; i < 11; i++) await wrongFrom(seed.mobile(), nets[i % 2] ?? '');
    expect(await alerts('otp_spray_breaker')).toEqual([]);
  });

  it('rows without a network (before 027) count once, as one unknown network', async () => {
    for (let i = 0; i < 10; i++)
      await seed.admin.query(
        `INSERT INTO otp.fail_log (at, mobile, trusted, net_key) VALUES (now(), $1, false, NULL)`,
        [seed.mobile()],
      );
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await alerts('otp_spray_breaker')).toEqual([]);
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await sprayDetail()).toEqual([{ fails10m: 12, numbers10m: 12, networks10m: 3 }]);
  });

  it('wrong guesses older than 10 minutes do not count', async () => {
    const nets = [otp.key('net'), otp.key('net'), otp.key('net')];
    const first = seed.mobile();
    await wrongFrom(first, nets[0] ?? '');
    await backdate(seed.admin, 'otp.fail_log', first, 601);
    for (let i = 0; i < 10; i++) await wrongFrom(seed.mobile(), nets[i % 3] ?? '');
    expect(await alerts('otp_spray_breaker')).toEqual([]);
  });
});

describe('security review 30-11: the spray breaker is network-scoped', () => {
  /** One new-device request from `net` (a fresh IP in it) and one wrong guess. */
  async function wrongFrom(mobile: string, net: string) {
    const r = await otp.request(mobile, { net, ip: otp.key('ip') });
    expect(r.outcome).toBe('accepted');
    expect((await otp.verify(mobile, r.binding, '123456')).outcome).toBe('wrong');
  }
  async function globalPause() {
    return (
      await seed.admin.query<{ until: Date | null }>(
        'SELECT otp_paused_until AS until FROM auth.login_control WHERE id = 1',
      )
    ).rows[0]?.until;
  }
  /** `n` wrong guesses on fresh numbers, spread over `nets`, written straight into the log. */
  async function seedFails(n: number, nets: string[]) {
    for (let i = 0; i < n; i++)
      await seed.admin.query(
        `INSERT INTO otp.fail_log (at, mobile, trusted, net_key) VALUES (now(), $1, false, $2)`,
        [seed.mobile(), nets[i % nets.length]],
      );
  }

  it('11 unregistered numbers from 3 networks: no global pause, those networks refused, a 4th accepted', async () => {
    const nets = [otp.key('net'), otp.key('net'), otp.key('net')];
    for (let i = 0; i < 11; i++) await wrongFrom(seed.mobile(), nets[i % 3] ?? '');
    expect(await globalPause()).toBeNull();
    for (const net of nets) {
      const r = await otp.request(seed.mobile(), { net, ip: otp.key('ip') });
      expect(r.outcome).toBe('limited');
      expect(r.retry_after_s).toBeGreaterThan(14 * 60);
      expect(r.retry_after_s).toBeLessThanOrEqual(15 * 60);
    }
    expect((await otp.request(seed.mobile(), { net: otp.key('net') })).outcome).toBe('accepted');
  });

  it('a refused network answers a registered number exactly like an unknown one', async () => {
    const nets = [otp.key('net'), otp.key('net'), otp.key('net')];
    for (let i = 0; i < 11; i++) await wrongFrom(seed.mobile(), nets[i % 3] ?? '');
    const known = await otp.request((await registered()).mobile, { net: nets[0] ?? '' });
    const unknown = await otp.request(seed.mobile(), { net: nets[0] ?? '' });
    expect(known.outcome).toBe('limited');
    expect(unknown.outcome).toBe('limited');
    expect(Math.abs((known.retry_after_s ?? 0) - (unknown.retry_after_s ?? 0))).toBeLessThanOrEqual(
      1,
    );
    // Neither request left a row behind: nothing to tell them apart later either.
    const rows = await seed.admin.query<{ n: string }>(
      'SELECT count(*) AS n FROM otp.request_log WHERE net_key = $1',
      [nets[0]],
    );
    expect(Number(rows.rows[0]?.n)).toBe(4);
  });

  it('the global pause needs 50 numbers from 10 networks in 10 min', async () => {
    const nets = Array.from({ length: 10 }, () => otp.key('net'));
    await seedFails(48, nets);
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await globalPause()).toBeNull();
    expect(await alerts('otp_spray_breaker_global')).toEqual([]);
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await globalPause()).not.toBeNull();
    expect(await alerts('otp_spray_breaker_global')).toEqual([{ severity: 1 }]);
    expect((await otp.request(seed.mobile())).outcome).toBe('paused');
  });

  it('50 numbers from 9 networks do not pause everyone', async () => {
    const nets = Array.from({ length: 8 }, () => otp.key('net'));
    await seedFails(49, nets);
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await globalPause()).toBeNull();
    expect((await otp.request(seed.mobile())).outcome).toBe('accepted');
  });

  /** Pauses `net` as the breaker would, `startedAgo` seconds ago, for 15 min. */
  async function pauseNet(net: string, startedAgo = 0) {
    await seed.admin.query(
      `INSERT INTO otp.network_pause (net_key, paused_until)
       VALUES ($1, now() + interval '15 minutes' - make_interval(secs => $2))`,
      [net, startedAgo],
    );
  }
  async function failCount() {
    return Number(
      (await seed.admin.query<{ n: string }>('SELECT count(*) AS n FROM otp.fail_log')).rows[0]?.n,
    );
  }

  it('072: codes asked for before a pause, guessed from the paused network: refused, never logged, no global pause', async () => {
    const net = otp.key('net');
    const knownMobile = (await registered()).mobile;
    const known = await otp.issue(knownMobile, { net });
    const unknownMobile = seed.mobile();
    const unknown = await otp.request(unknownMobile, { net, ip: otp.key('ip') });
    expect(unknown.outcome).toBe('accepted');
    const theirs: { mobile: string; binding: Buffer }[] = [];
    for (let i = 0; i < 3; i++) {
      const mobile = seed.mobile();
      const r = await otp.request(mobile, { net, ip: otp.key('ip') });
      expect(r.outcome).toBe('accepted');
      theirs.push({ mobile, binding: r.binding });
    }
    // 49 numbers from 9 other networks: one more number from a 10th network pauses everyone.
    await seedFails(
      49,
      Array.from({ length: 9 }, () => otp.key('net')),
    );
    await pauseNet(net);
    const before = await failCount();
    const a = await otp.verify(knownMobile, known.binding, wrongCode(known.code));
    const b = await otp.verify(unknownMobile, unknown.binding, '123456');
    expect(a).toEqual(b);
    expect(a.outcome).toBe('limited');
    for (const t of theirs)
      expect((await otp.verify(t.mobile, t.binding, '123456')).outcome).toBe('limited');
    expect(await failCount()).toBe(before);
    expect(await globalPause()).toBeNull();
    // the tries were not spent either
    expect((await challenges(knownMobile)).map((c) => c.tries_left)).toEqual([OTP_TRIES_PER_CODE]);
    // even the right code waits out the pause (a guess must tell nothing)
    expect((await otp.verify(knownMobile, known.binding, known.code)).outcome).toBe('limited');
  });

  it('072: a right code from a network that is not paused still signs in', async () => {
    await pauseNet(otp.key('net'));
    const { mobile, personId } = await registered();
    const c = await otp.issue(mobile, { net: otp.key('net') });
    expect(await otp.verify(mobile, c.binding, c.code)).toMatchObject({
      outcome: 'ok',
      person_id: personId,
    });
  });

  it('072: verify_otp_login answers a paused network limited with its retry_after_s', async () => {
    const net = otp.key('net');
    const { mobile } = await registered();
    const c = await otp.issue(mobile, { net });
    await pauseNet(net, 60);
    const r = (
      await auth.query<{ outcome: string; retry_after_s: number | null }>(
        'SELECT outcome, retry_after_s FROM auth.verify_otp_login($1, $2, $3, $4)',
        [mobile, c.binding, c.code, null],
      )
    ).rows[0];
    expect(r?.outcome).toBe('limited');
    expect(r?.retry_after_s).toBeGreaterThan(13 * 60);
    expect(r?.retry_after_s).toBeLessThanOrEqual(14 * 60);
  });

  it('072: wrong guesses logged while their network was paused do not count toward the global pause', async () => {
    const paused = otp.key('net');
    await pauseNet(paused, 120);
    await seedFails(10, [paused]);
    await seedFails(
      39,
      Array.from({ length: 8 }, () => otp.key('net')),
    );
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await globalPause()).toBeNull();
    // more live networks: still under 50 numbers without the paused one's
    await seedFails(1, [otp.key('net')]);
    await wrongFrom(seed.mobile(), otp.key('net'));
    expect(await globalPause()).toBeNull();
  });

  it('073: auth.resume_networks lifts every live network pause, or one; only portal_sync may call it', async () => {
    const [a, b, c] = [otp.key('net'), otp.key('net'), otp.key('net')];
    await pauseNet(a);
    await pauseNet(b);
    await pauseNet(c);
    const resume = async (net: string | null) =>
      Number(
        (await seed.sync.query<{ n: number }>('SELECT auth.resume_networks($1) AS n', [net]))
          .rows[0]?.n,
      );
    expect(await resume(a)).toBe(1);
    expect((await otp.request(seed.mobile(), { net: a })).outcome).toBe('accepted');
    expect((await otp.request(seed.mobile(), { net: b })).outcome).toBe('limited');
    expect(await resume(null)).toBe(2);
    expect((await otp.request(seed.mobile(), { net: b })).outcome).toBe('accepted');
    expect((await otp.request(seed.mobile(), { net: c })).outcome).toBe('accepted');
    expect(await resume(null)).toBe(0);
    const api = await connectAs('API');
    try {
      for (const who of [auth, api])
        await expect(who.query('SELECT auth.resume_networks(NULL)')).rejects.toMatchObject({
          code: '42501',
        });
    } finally {
      await api.end();
    }
  });

  it('purge removes network pauses that have run out', async () => {
    await seed.admin.query(
      `INSERT INTO otp.network_pause (net_key, paused_until) VALUES
         ($1, now() - interval '1 second'), ($2, now() + interval '1 minute')`,
      ['old-' + seed.run, 'live-' + seed.run],
    );
    await seed.sync.query('SELECT auth.purge_login_records()');
    const left = await seed.admin.query<{ net_key: string }>(
      'SELECT net_key FROM otp.network_pause ORDER BY net_key',
    );
    expect(left.rows.map((r) => r.net_key)).toEqual(['live-' + seed.run]);
  });
});
