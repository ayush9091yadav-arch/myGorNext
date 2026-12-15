import { randomUUID } from 'node:crypto';
import {
  ApiErrorBody,
  LOGIN_COOKIE,
  OTP_LENGTH,
  PRIVACY_NOTICE,
  SESSION_COOKIE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashReviewCode, reviewCodeMatches } from '../src/auth/review-code.js';
import { configProblems } from '../src/config.js';
import { devEnv, makeApp, ORIGIN, testConfig } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { cookieOf, LoginDriver, readIssuedCode, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

/*
 * Ruling 525 (owner 03-12-2026): the app store reviewer's sign-in. For ONE number, and only while
 * the owner's switch in Sales Connect is on (fresh feed, until today or later), requesting a code
 * sends nothing, the fixed code is accepted, and neither Turnstile nor the India rule applies;
 * the limits do. Every other number, and the same number with the switch off, is the normal flow.
 * The reviewer's demo firm sees no prices and can put nothing in its cart.
 */

const OVER = {
  TRUST_PROXY_HEADER: 'cf-connecting-ip',
  COUNTRY_HEADER: 'cf-ipcountry',
  ORDERING_ENABLED: 'true',
};
const IN = { 'cf-ipcountry': 'IN' };
const US = { 'cf-ipcountry': 'US' };
/** A non-trivial fixed code of the app's code length. */
const CODE = '2468135790'.slice(0, OTP_LENGTH);
const WRONG = '9753186420'.slice(0, OTP_LENGTH);
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let plain: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;
let plainLogin: LoginDriver;
let hash: string;
let demoFirm: string;
let realFirm: string;
let reviewer: string;
let reviewerId: string;
const logs: string[] = [];

beforeAll(async () => {
  await useIsolatedDatabase('review_login');
  seed = await Seeder.open();
  hash = await hashReviewCode(CODE);
  reviewer = testMobile();
  app = await makeApp(
    { ...OVER, REVIEW_LOGIN_PHONE: toE164(reviewer), REVIEW_LOGIN_CODE_HASH: hash },
    { write: (l: string) => void logs.push(l) },
  );
  plain = await makeApp(OVER);
  login = new LoginDriver(app);
  plainLogin = new LoginDriver(plain);
  demoFirm = await seed.firm();
  realFirm = await seed.firm();
  await seed.sync.query('UPDATE core.firm SET demo = true WHERE id = $1', [demoFirm]);
  // No privacy acceptance: the reviewer sees the notice like a new partner.
  reviewerId = await seed.person('active', toE164(reviewer));
  await seed.membership(reviewerId, demoFirm, 'owner');
});

beforeEach(async () => {
  await resetOtpState(seed.admin);
  await seed.sync.query('DELETE FROM catalogue.contact_settings');
  if (reviewerId !== undefined)
    await seed.sync.query(
      'UPDATE auth.person SET privacy_version = NULL, privacy_accepted_at = NULL WHERE id = $1',
      [reviewerId],
    );
});

afterAll(async () => {
  await app.close();
  await plain.close();
  await seed.close();
});

/** The stored Sales Connect switch (as the worker writes it). */
async function gate(o: { enabled?: boolean; until?: string; ageMin?: number } = {}) {
  await seed.sync.query(
    `INSERT INTO catalogue.contact_settings (id, contact_phone, review_login_enabled,
                                             review_login_until, fetched_at)
     VALUES (true, NULL, $1, coalesce($2::date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
             now() - make_interval(mins => $3))
     ON CONFLICT (id) DO UPDATE SET review_login_enabled = EXCLUDED.review_login_enabled,
       review_login_until = EXCLUDED.review_login_until, fetched_at = EXCLUDED.fetched_at`,
    [o.enabled ?? true, o.until ?? null, o.ageMin ?? 0],
  );
}

async function partner(firm = realFirm) {
  const mobile = testMobile();
  const id = await seed.person('active', toE164(mobile));
  await seed.membership(id, firm, 'owner');
  return mobile;
}

const pendingSends = async (mobile: string) =>
  (
    await seed.admin.query(
      `SELECT 1 FROM otp.challenge WHERE mobile = $1 AND send_state = 'pending'`,
      [toE164(mobile)],
    )
  ).rowCount;

const flowCookie = (res: Parameters<typeof cookieOf>[0]) =>
  `${LOGIN_COOKIE}=${cookieOf(res, LOGIN_COOKIE) ?? ''}`;

/** The reviewer's whole sign-in from the US, with a Turnstile token that would fail. */
async function reviewerSignIn(code = CODE) {
  const req = await login.request(reviewer, { headers: US, turnstileToken: 'fake-fail' });
  expect(req.statusCode).toBe(202);
  const cookie = flowCookie(req);
  const verified = await login.verify(reviewer, code, { cookie, headers: US });
  if (verified.statusCode !== 200) return { verified, cookie, done: null };
  expect(verified.json<{ next: string }>().next).toBe('privacy');
  const done = await login.complete(
    { acceptPrivacyVersion: PRIVACY_NOTICE.version },
    { cookie, headers: US },
  );
  return { verified, cookie, done };
}

describe('configuration', () => {
  const base = () => ({
    ...devEnv(),
    NODE_ENV: 'test',
    PORTAL_ORIGINS: ORIGIN,
    TURNSTILE_MODE: 'fake',
  });

  it('both unset: the feature is off; both set: on', () => {
    expect(testConfig().reviewLogin).toBeUndefined();
    expect(
      testConfig({ REVIEW_LOGIN_PHONE: '+919876500099', REVIEW_LOGIN_CODE_HASH: hash }).reviewLogin,
    ).toEqual({ phone: '+919876500099', codeHash: hash });
  });

  it('exactly one set refuses to start; a bad number or hash too; no value is echoed', () => {
    const one = configProblems({ ...base(), REVIEW_LOGIN_PHONE: '+919876500099' });
    expect(one.join('\n')).toMatch(/REVIEW_LOGIN_PHONE and REVIEW_LOGIN_CODE_HASH/);
    const other = configProblems({ ...base(), REVIEW_LOGIN_CODE_HASH: hash });
    expect(other.join('\n')).toMatch(/must be set together/);
    expect(other.join('\n')).not.toContain(hash);
    for (const phone of ['9876500099', '+14155550100', '+910876500099', '+91987650009'])
      expect(
        configProblems({ ...base(), REVIEW_LOGIN_PHONE: phone, REVIEW_LOGIN_CODE_HASH: hash }),
      ).not.toEqual([]);
    for (const bad of [CODE, 'scrypt:1024:8:1:x:y', `${hash}x`, hash.replace('16384', '1000')])
      expect(
        configProblems({
          ...base(),
          REVIEW_LOGIN_PHONE: '+919876500099',
          REVIEW_LOGIN_CODE_HASH: bad,
        }),
      ).not.toEqual([]);
  });

  it('the hash holds no code, and only the right code matches it', async () => {
    expect(hash).not.toContain(CODE);
    expect(await reviewCodeMatches(CODE, hash)).toBe(true);
    expect(await reviewCodeMatches(WRONG, hash)).toBe(false);
    expect(await hashReviewCode(CODE)).not.toBe(hash); // salted
  });
});

describe('off: the reviewer number is any other number', () => {
  it('env unset (gate on): India rule, Turnstile and WhatsApp as usual', async () => {
    await gate();
    expect(errorOf(await plainLogin.request(reviewer, { headers: US })).code).toBe(
      'region_blocked',
    );
    const bad = await plainLogin.request(reviewer, { headers: IN, turnstileToken: 'fake-fail' });
    expect(errorOf(bad).code).toBe('turnstile_failed');
    expect((await plainLogin.request(reviewer, { headers: IN })).statusCode).toBe(202);
    expect(await pendingSends(reviewer)).toBe(1);
  });

  it.each([
    ['switched off', { enabled: false }],
    ['expired (until yesterday)', { until: '2020-01-01' }],
    ['stale (fetched 31 minutes ago)', { ageMin: 31 }],
  ])('gate %s: refused abroad, normal WhatsApp code from India', async (_, g) => {
    await gate(g);
    expect(errorOf(await login.request(reviewer, { headers: US })).code).toBe('region_blocked');
    const req = await login.request(reviewer, { headers: IN });
    expect(req.statusCode).toBe(202);
    expect(await pendingSends(reviewer)).toBe(1);
    // The fixed code is just a wrong guess here.
    const v = await login.verify(reviewer, CODE, { cookie: flowCookie(req), headers: IN });
    expect(v.statusCode).toBe(401);
    expect(errorOf(v).code).toBe('otp_wrong');
  });

  it('no gate row at all: off', async () => {
    expect(errorOf(await login.request(reviewer, { headers: US })).code).toBe('region_blocked');
  });
});

describe('on: the reviewer signs in from abroad with the fixed code', () => {
  it('nothing is sent, Turnstile and India are skipped, the session works abroad', async () => {
    await gate();
    const { done } = await reviewerSignIn();
    expect(await pendingSends(reviewer)).toBe(0);
    const claimed = await seed.admin.query(
      `SELECT 1 FROM otp.challenge WHERE mobile = $1 AND send_state <> 'none'`,
      [toE164(reviewer)],
    );
    expect(claimed.rowCount).toBe(0);
    expect(done?.statusCode).toBe(200);
    expect(done?.json<{ next: string }>().next).toBe('done');
    const sid = cookieOf(done!, SESSION_COOKIE) ?? '';
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: `${SESSION_COOKIE}=${sid}`, 'user-agent': CHROME_UA, ...US },
    });
    expect(me.statusCode).toBe(200);

    // The normal audit events plus the reviewer marker; no new-device alert to anyone.
    const ev = await seed.admin.query<{ action: string }>(
      `SELECT action FROM audit.event WHERE actor_person_id = $1 ORDER BY id`,
      [reviewerId],
    );
    expect(ev.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['login.new_device', 'login.review']),
    );
    const alerts = await seed.admin.query(
      `SELECT 1 FROM auth.message_outbox WHERE person_id = $1`,
      [reviewerId],
    );
    expect(alerts.rowCount).toBe(0);

    // Switched off in Sales Connect: the reviewer's session ends at its next request.
    await gate({ enabled: false });
    const after = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { cookie: `${SESSION_COOKIE}=${sid}`, 'user-agent': CHROME_UA, ...US },
    });
    expect(after.statusCode).toBe(401);
  });

  it('a wrong code is refused and counts as a wrong guess', async () => {
    await gate();
    const { verified } = await reviewerSignIn(WRONG);
    expect(verified.statusCode).toBe(401);
    expect(errorOf(verified)).toMatchObject({ code: 'otp_wrong', details: { triesLeft: 2 } });
    const fails = await seed.admin.query('SELECT 1 FROM otp.fail_log WHERE mobile = $1', [
      toE164(reviewer),
    ]);
    expect(fails.rowCount).toBe(1);
  });

  it('Ruling 561: 20 codes back to back are accepted, the 21st in a day is rate limited', async () => {
    await gate();
    for (let i = 0; i < 20; i++) {
      const r = await login.request(reviewer, { headers: US, turnstileToken: 'fake-fail' });
      expect(r.statusCode).toBe(202);
    }
    const over = await login.request(reviewer, { headers: US, turnstileToken: 'fake-fail' });
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
  });

  it('Ruling 562: 5 phones on the demo number all stay signed in (others keep 3)', async () => {
    await gate();
    const countDevices = async () =>
      (
        await seed.admin.query(
          'SELECT 1 FROM auth.trusted_device d JOIN auth.person p ON p.id = d.person_id WHERE p.mobile = $1',
          [toE164(reviewer)],
        )
      ).rowCount ?? 0;
    const before = await countDevices();
    const cookies: string[] = [];
    for (let i = 0; i < 5; i++) {
      const req = await login.request(reviewer, { headers: US, turnstileToken: 'fake-fail' });
      expect(req.statusCode).toBe(202);
      const cookie = flowCookie(req);
      const ver = await login.verify(reviewer, CODE, { cookie, headers: US });
      expect(ver.statusCode).toBe(200);
      const done =
        ver.json<{ next: string }>().next === 'privacy'
          ? await login.complete(
              { acceptPrivacyVersion: PRIVACY_NOTICE.version },
              { cookie, headers: US },
            )
          : ver;
      cookies.push(`${SESSION_COOKIE}=${cookieOf(done, SESSION_COOKIE) ?? ''}`);
    }
    expect(await countDevices()).toBe(before + 5);
    for (const c of cookies)
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/v1/me',
            headers: { cookie: c, 'user-agent': CHROME_UA, ...US },
          })
        ).statusCode,
      ).toBe(200);
  });

  it('every other number is unaffected: India, Turnstile and WhatsApp', async () => {
    await gate();
    const other = await partner();
    expect(errorOf(await login.request(other, { headers: US })).code).toBe('region_blocked');
    const bad = await login.request(other, { headers: IN, turnstileToken: 'fake-fail' });
    expect(errorOf(bad).code).toBe('turnstile_failed');
    const req = await login.request(other, { headers: IN });
    expect(req.statusCode).toBe(202);
    expect(await pendingSends(other)).toBe(1);
    const v = await login.verify(other, CODE, { cookie: flowCookie(req), headers: IN });
    expect(errorOf(v).code).toBe('otp_wrong');
    // And its real code still works.
    const ok = await login.verify(other, await readIssuedCode(other), {
      cookie: flowCookie(req),
      headers: IN,
    });
    expect(ok.statusCode).toBe(200);
  });

  it('a reviewer number that is a real partner never gets the bypass', async () => {
    await gate();
    await seed.membership(reviewerId, realFirm, 'viewer');
    try {
      expect(errorOf(await login.request(reviewer, { headers: US })).code).toBe('region_blocked');
    } finally {
      await seed.sync.query('DELETE FROM auth.membership WHERE person_id = $1 AND firm_id = $2', [
        reviewerId,
        realFirm,
      ]);
    }
  });

  it('nothing logs the code or its hash', async () => {
    await gate();
    await reviewerSignIn();
    await reviewerSignIn(WRONG).catch(() => undefined);
    const all = logs.join('');
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toMatch(new RegExp(`(?<!\\d)${CODE}(?!\\d)`));
    expect(all).not.toContain(hash);
    expect(all).not.toContain(hash.split(':')[5] ?? hash);
  });
});

describe('demo firm: no prices, nothing in the cart', () => {
  let cat: CatalogueSeed;
  let items: Map<string, string>;

  beforeAll(async () => {
    cat = new CatalogueSeed(seed.sync);
    await cat.clear();
    await cat.brand('SYN', 'Synthbrand', 'synthbrand');
    await cat.group('G0', 'Group 0', 'group-0', 'IT');
    items = await cat.items(
      ['A', 'B', 'C'].map((c, n) => ({
        code: `DEMO-${c}`,
        name: `Synthetic ${c}`,
        brand: 'SYN',
        group: 'G0',
        createdOn: '2026-05-01',
        nlc: 1000 * (n + 1),
        nlcFrom: '2026-05-01',
      })),
    );
    await cat.syncedAt(new Date().toISOString());
  });
  afterAll(async () => {
    await cat.clear();
  });

  const session = async (firm: string) => {
    const p = await seed.person();
    await seed.membership(p, firm, 'owner');
    return loginAs(app, {
      personId: p,
      firmId: firm,
      role: 'owner',
      kind: 'pc',
      deviceId: randomUUID(),
    });
  };
  const get = (cred: string, url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA, ...IN } });
  const cards = (res: { json: () => unknown }) =>
    (res.json() as { data: { items: Array<{ id: string; price?: unknown }> } }).data.items;

  it('every card is "price on request" for the demo firm; a real firm sees prices', async () => {
    const demo = cards(await get(await session(demoFirm), '/v1/catalogue/products?group=group-0'));
    expect(demo).toHaveLength(3);
    for (const c of demo) expect(c.price).toEqual({ amountInclGst: null, from: null });
    const real = cards(await get(await session(realFirm), '/v1/catalogue/products?group=group-0'));
    expect(real.map((c) => c.price)).toContainEqual({
      amountInclGst: '1000.00',
      from: '2026-05-01',
    });
    const one = await get(await session(demoFirm), `/v1/catalogue/products/${items.get('DEMO-A')}`);
    expect(one.statusCode).toBe(200);
    expect((one.json() as { data: { price: unknown } }).data.price).toEqual({
      amountInclGst: null,
      from: null,
    });
  });

  it('price order and price range are unavailable (they would rank real prices)', async () => {
    const cred = await session(demoFirm);
    const sorted = await get(cred, '/v1/catalogue/products?group=group-0&sort=price_asc');
    expect(errorOf(sorted).code).toBe('price_sort_unavailable');
    const ranged = await get(cred, '/v1/catalogue/products?group=group-0&minPrice=1');
    expect(errorOf(ranged).code).toBe('price_filter_unavailable');
  });

  it('nothing can go in the demo cart', async () => {
    const cred = await session(demoFirm);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/cart/lines',
      headers: {
        cookie: cred,
        'user-agent': CHROME_UA,
        origin: ORIGIN,
        'x-portal-csrf': '1',
        ...IN,
      },
      payload: { productId: items.get('DEMO-A'), units: 1 },
    });
    expect(errorOf(res).code).toBe('price_on_request');
    const cart = await get(cred, '/v1/cart');
    expect(cart.statusCode).toBe(200);
  });
});
