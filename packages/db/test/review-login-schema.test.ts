import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectAs, Seeder } from './helpers/db.js';
import { OtpDriver, sha256 } from './helpers/otp.js';

/*
 * Ruling 525 (owner 03-12-2026): the store reviewer's sign-in, switched on from Sales Connect.
 * auth.review_login_open gates both helpers; request_review_otp is request_otp with nothing to
 * send; arm_review_challenge sets the code the API already matched against its hash.
 * catalogue.contact_settings is one global row: only this file touches it in the db suite.
 */

let seed: Seeder;
let auth: pg.Client;
let api: pg.Client;
let otp: OtpDriver;
let demoFirm: string;
let realFirm: string;

/** The length the OTP functions accept (migration 003 and later). */
const CODE = '246813';

beforeAll(async () => {
  seed = await Seeder.open();
  [auth, api] = await Promise.all([connectAs('AUTH'), connectAs('API')]);
  otp = new OtpDriver(auth, seed.sync, seed.run);
  demoFirm = await seed.firm();
  realFirm = await seed.firm();
  await seed.sync.query('UPDATE core.firm SET demo = true WHERE id = $1', [demoFirm]);
});

afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.contact_settings');
  await Promise.all([auth.end(), api.end()]);
  await seed.close();
});

/** The gate row as the worker writes it; `ageS` back-dates fetched_at. */
async function gate(o: { enabled?: boolean; until?: string | null; ageS?: number } = {}) {
  await seed.sync.query(
    `INSERT INTO catalogue.contact_settings (id, contact_phone, review_login_enabled,
                                             review_login_until, fetched_at)
     VALUES (true, NULL, $1, $2::date, now() - make_interval(secs => $3))
     ON CONFLICT (id) DO UPDATE SET review_login_enabled = EXCLUDED.review_login_enabled,
       review_login_until = EXCLUDED.review_login_until, fetched_at = EXCLUDED.fetched_at`,
    [
      o.enabled ?? true,
      o.until === undefined
        ? (
            await seed.sync.query<{ d: string }>(
              `SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS d`,
            )
          ).rows[0]!.d
        : o.until,
      o.ageS ?? 0,
    ],
  );
}

async function reviewer(firms: string[] = [demoFirm]): Promise<string> {
  const mobile = seed.mobile();
  const id = await seed.person('active', mobile);
  for (const f of firms) await seed.membership(id, f, 'owner');
  return mobile;
}

const open = async (mobile: string) =>
  (await auth.query<{ ok: boolean }>('SELECT auth.review_login_open($1) AS ok', [mobile])).rows[0]!
    .ok;

const reviewRequest = async (mobile: string, binding = sha256(randomBytes(32))) => {
  const r = await auth.query<{ outcome: string; retry_after_s: number | null }>(
    'SELECT * FROM auth.request_review_otp($1, $2, $3, $4, $5)',
    [mobile, otp.key('ip'), otp.key('net'), binding, null],
  );
  return { ...r.rows[0]!, binding };
};

const arm = async (mobile: string, binding: Buffer, code = CODE) =>
  (
    await auth.query<{ ok: boolean }>('SELECT auth.arm_review_challenge($1, $2, $3) AS ok', [
      mobile,
      binding,
      code,
    ])
  ).rows[0]!.ok;

beforeEach(async () => {
  await seed.sync.query('DELETE FROM catalogue.contact_settings');
});

describe('auth.review_login_open', () => {
  it('is open only with the switch on, until today or later (IST), and a fresh row', async () => {
    const m = await reviewer();
    expect(await open(m)).toBe(false); // no row yet
    await gate();
    expect(await open(m)).toBe(true);
    await gate({ until: '2099-01-01' });
    expect(await open(m)).toBe(true);
    await gate({ enabled: false, until: '2099-01-01' });
    expect(await open(m)).toBe(false);
    await gate({ until: '2020-01-01' });
    expect(await open(m)).toBe(false);
    await gate({ until: null });
    expect(await open(m)).toBe(false);
    await gate({ ageS: 29 * 60 });
    expect(await open(m)).toBe(true);
    await gate({ ageS: 31 * 60 });
    expect(await open(m)).toBe(false);
  });

  it('never opens for a person outside demo firms, or in a real firm too', async () => {
    await gate();
    expect(await open(await reviewer([realFirm]))).toBe(false);
    expect(await open(await reviewer([demoFirm, realFirm]))).toBe(false);
    expect(await open(seed.mobile())).toBe(false); // unknown number
    const blocked = seed.mobile();
    const id = await seed.person('blocked', blocked);
    await seed.membership(id, demoFirm, 'owner');
    expect(await open(blocked)).toBe(false);
  });
});

describe('auth.request_review_otp and auth.arm_review_challenge', () => {
  it('creates a challenge with nothing to send; the armed code verifies once', async () => {
    await gate();
    const m = await reviewer();
    const req = await reviewRequest(m);
    expect(req.outcome).toBe('accepted');
    const ch = await seed.admin.query<{ send_state: string; code_hmac: Buffer | null }>(
      'SELECT send_state, code_hmac FROM otp.challenge WHERE mobile = $1',
      [m],
    );
    expect(ch.rows).toEqual([{ send_state: 'none', code_hmac: null }]);
    const claimed = await seed.sync.query<{ mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    expect(claimed.rows.map((r) => r.mobile)).not.toContain(m);

    expect(await arm(m, sha256(randomBytes(32)))).toBe(false); // another flow
    expect(await arm(m, req.binding)).toBe(true);
    expect(await arm(m, req.binding)).toBe(false); // once
    expect((await otp.verify(m, req.binding, CODE)).outcome).toBe('ok');
    expect((await otp.verify(m, req.binding, CODE)).outcome).toBe('expired');
  });

  it('an unarmed challenge is a normal wrong guess', async () => {
    await gate();
    const m = await reviewer();
    const req = await reviewRequest(m);
    const v = await otp.verify(m, req.binding, CODE);
    expect(v).toMatchObject({ outcome: 'wrong', tries_left: 2 });
    const fails = await seed.admin.query('SELECT 1 FROM otp.fail_log WHERE mobile = $1', [m]);
    expect(fails.rowCount).toBe(1);
  });

  it('Ruling 561: 20 phones at once all sign in; the 21st in a day is limited', async () => {
    await gate();
    const m = await reviewer();
    const reqs = [];
    for (let i = 0; i < 20; i++) reqs.push(await reviewRequest(m));
    expect(reqs.map((r) => r.outcome)).toEqual(Array(20).fill('accepted'));
    // no phone's code cancelled another's: every one verifies
    for (const r of reqs) expect(await arm(m, r.binding)).toBe(true);
    for (const r of reqs) expect((await otp.verify(m, r.binding, CODE)).outcome).toBe('ok');
    const over = await reviewRequest(m);
    expect(over.outcome).toBe('limited');
    expect(over.retry_after_s).toBeGreaterThan(23 * 3600);
  });

  it('Ruling 561: the number lock still applies to the demo number', async () => {
    await gate();
    const m = await reviewer();
    await seed.admin.query(
      `INSERT INTO otp.number_lock (mobile, trusted, locked_until) VALUES ($1, false, now() + interval '1 hour')`,
      [m],
    );
    expect((await reviewRequest(m)).outcome).toBe('locked');
  });

  it('every other number keeps request_otp limits: a second code within 60 s is limited', async () => {
    const real = await reviewer([realFirm]);
    expect((await otp.request(real)).outcome).toBe('accepted');
    expect((await otp.request(real)).outcome).toBe('limited');
  });

  it('is closed (nothing logged, nothing armed) when the gate is shut', async () => {
    const m = await reviewer();
    expect((await reviewRequest(m)).outcome).toBe('closed');
    const log = await seed.admin.query('SELECT 1 FROM otp.request_log WHERE mobile = $1', [m]);
    expect(log.rowCount).toBe(0);
    await gate();
    const req = await reviewRequest(m);
    await gate({ enabled: false });
    expect(await arm(m, req.binding)).toBe(false);
  });

  it('refuses a malformed code and a real partner number', async () => {
    await gate();
    const m = await reviewer();
    const req = await reviewRequest(m);
    for (const bad of ['', '12345', 'abcdefgh', '1234567890123'])
      expect(await arm(m, req.binding, bad)).toBe(false);
    const real = await reviewer([realFirm]);
    expect((await reviewRequest(real)).outcome).toBe('closed');
    const normal = await otp.request(real);
    expect(normal.outcome).toBe('accepted');
    expect(await arm(real, normal.binding)).toBe(false);
  });
});

describe('grants', () => {
  it('portal_api reads the contact settings; it cannot write them or call the gate', async () => {
    await gate();
    expect((await api.query('SELECT contact_phone FROM catalogue.contact_settings')).rowCount).toBe(
      1,
    );
    await expect(api.query('DELETE FROM catalogue.contact_settings')).rejects.toThrow(
      /permission denied/,
    );
    await expect(api.query(`SELECT auth.review_login_open('+919999999999')`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      auth.query(
        `UPDATE catalogue.contact_settings SET review_login_enabled = true, fetched_at = now()`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('only a +91 number may be stored as the contact phone', async () => {
    await expect(
      seed.sync.query(
        `INSERT INTO catalogue.contact_settings (contact_phone, review_login_enabled, fetched_at)
         VALUES ('+14155550100', false, now())`,
      ),
    ).rejects.toThrow(/check constraint/);
  });
});
