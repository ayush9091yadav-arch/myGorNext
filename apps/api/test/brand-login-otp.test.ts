import { randomUUID } from 'node:crypto';
import {
  ApiErrorBody,
  BRAND_VIEW_FIRM_ID,
  LoginStep,
  OtpRequestResponse,
  PRIVACY_NOTICE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp } from './helpers.js';
import { APP_UA, LoginDriver, readIssuedCode, resetOtpState, testMobile } from './helpers/otp.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

// Owner 08-12-2026: a brand login signs in with a WhatsApp code like a store user, in the app
// only, and lands in a brand session (no store to choose).
const OVER = { TRUST_PROXY_HEADER: 'cf-connecting-ip' };
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

let app: NestFastifyApplication;
let seed: Seeder;
let login: LoginDriver;

beforeAll(async () => {
  await useIsolatedDatabase('brand_login_otp');
  seed = await Seeder.open();
  app = await makeApp(OVER);
  login = new LoginDriver(app);
});
beforeEach(async () => {
  await resetOtpState(seed.admin);
});
afterAll(async () => {
  await app.close();
  await seed.close();
});

async function brandPerson(
  brands: string[],
  o: { validUntil?: string | null; privacy?: boolean } = {},
): Promise<{ mobile: string; personId: string }> {
  const mobile = testMobile();
  const personId = randomUUID();
  await seed.sync.query(
    `INSERT INTO auth.person (id, mobile, display_name, status, kind, valid_until,
                              privacy_version, privacy_accepted_at)
     VALUES ($1, $2, 'Brand Person', 'active', 'brand', $3, $4::text,
             CASE WHEN $4::text IS NULL THEN NULL ELSE now() END)`,
    [
      personId,
      toE164(mobile),
      o.validUntil ?? null,
      o.privacy === false ? null : PRIVACY_NOTICE.version,
    ],
  );
  seed.track(personId);
  for (const b of brands)
    await seed.sync.query('INSERT INTO auth.brand_scope (person_id, brand_code) VALUES ($1, $2)', [
      personId,
      b,
    ]);
  return { mobile, personId };
}

async function appLogin(mobile: string) {
  const req = await login.request(mobile, { client: 'app' });
  expect(req.statusCode).toBe(202);
  const { flowToken } = OtpRequestResponse.parse(req.json());
  const code = await readIssuedCode(mobile);
  return { flow: flowToken ?? '', code };
}

describe('brand login: sign-in', () => {
  it('the app: a right code lands in a brand session, no store step', async () => {
    const { mobile, personId } = await brandPerson(['LUM', 'VEX']);
    const { flow, code } = await appLogin(mobile);
    const ver = await login.verify(mobile, code, { client: 'app', flow });
    expect(ver.statusCode).toBe(200);
    const step = LoginStep.parse(ver.json());
    if (step.next !== 'done') throw new Error(`expected done, got ${step.next}`);
    expect(step.firm.id).toBe(BRAND_VIEW_FIRM_ID);
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { authorization: `Bearer ${step.token ?? ''}`, 'user-agent': APP_UA },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ role: 'viewer', firms: [] });
    const credit = await app.inject({
      method: 'GET',
      url: '/v1/home/credit',
      headers: { authorization: `Bearer ${step.token ?? ''}`, 'user-agent': APP_UA },
    });
    expect(credit.statusCode).toBe(403);
    // audit: the sign-in, with no store, and the brand marker; the usage event has no store
    const audit = await seed.admin.query<{ action: string; firm_id: string | null }>(
      `SELECT action, firm_id FROM audit.event WHERE actor_person_id = $1 ORDER BY action`,
      [personId],
    );
    expect(audit.rows).toEqual(
      expect.arrayContaining([
        { action: 'login.brand', firm_id: null },
        { action: 'login.new_device', firm_id: null },
      ]),
    );
    await vi.waitFor(async () => {
      await app.get(UsageEvents).flush();
      const r = await seed.admin.query<Record<string, unknown>>(
        `SELECT firm_id, audience, kind FROM analytics.event WHERE person_id = $1`,
        [personId],
      );
      expect(r.rows).toEqual([{ firm_id: null, audience: 'brand', kind: 'login' }]);
    });
  });

  it('the privacy step comes first, then the brand session', async () => {
    const { mobile } = await brandPerson(['LUM'], { privacy: false });
    const { flow, code } = await appLogin(mobile);
    const ver = await login.verify(mobile, code, { client: 'app', flow });
    expect(LoginStep.parse(ver.json()).next).toBe('privacy');
    const done = await login.complete(
      { acceptPrivacyVersion: PRIVACY_NOTICE.version },
      { client: 'app', flow },
    );
    expect(done.statusCode).toBe(200);
    const step = LoginStep.parse(done.json());
    expect(step.next).toBe('done');
    if (step.next === 'done') expect(step.firm.id).toBe(BRAND_VIEW_FIRM_ID);
    // a store id cannot be chosen for a brand login
  });

  it('the web: refused after a right code (brand_app_only), no session', async () => {
    const { mobile } = await brandPerson(['LUM']);
    const req = await login.request(mobile);
    expect(req.statusCode).toBe(202);
    const flow = req.cookies.find((c) => c.name.endsWith('login'))?.value;
    const code = await readIssuedCode(mobile);
    const ver = await login.verify(mobile, code, {
      cookie: req.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
    });
    expect(flow).toBeDefined();
    expect(ver.statusCode).toBe(403);
    expect(errorOf(ver).code).toBe('brand_app_only');
    expect(ver.cookies.some((c) => c.name.includes('sid') && c.value !== '')).toBe(false);
  });

  it('past the last day, or with no brand, no code is sent (as for an unknown number)', async () => {
    for (const p of [
      await brandPerson(['LUM'], { validUntil: '2020-01-01' }),
      await brandPerson([]),
    ]) {
      const req = await login.request(p.mobile, { client: 'app' });
      expect(req.statusCode).toBe(202);
      await expect(readIssuedCode(p.mobile)).rejects.toThrow(/no pending send/);
    }
  });
});
