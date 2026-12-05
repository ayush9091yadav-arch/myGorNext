import { LOGIN_COOKIE, toE164 } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { freshIp, LoginDriver, resetOtpState, testMobile } from './helpers/otp.js';
import { CHROME_UA, Seeder, useIsolatedDatabase } from './helpers/session.js';
import { FAKE_TURNSTILE_PASS } from '../src/auth/turnstile.js';

/*
 * Security audit 05-12-2026, api-authz finding 1: the edge headers (client IP, country) are
 * believed only from a TCP peer in TRUSTED_PROXY_CIDRS. A direct client cannot claim to be in
 * India by sending cf-ipcountry itself.
 */
let seed: Seeder;
let trusting: NestFastifyApplication;
let strict: NestFastifyApplication;
let firm: string;
const OVER = { TRUST_PROXY_HEADER: 'cf-connecting-ip', COUNTRY_HEADER: 'cf-ipcountry' };

beforeAll(async () => {
  await useIsolatedDatabase('trusted_proxy');
  seed = await Seeder.open();
  // default list: the inject peer 127.0.0.1 is loopback, so trusted
  trusting = await makeApp(OVER);
  // only a documentation range is trusted: the inject peer is a stranger
  strict = await makeApp({ ...OVER, TRUSTED_PROXY_CIDRS: '203.0.113.0/24' });
  firm = await seed.firm();
});
afterAll(async () => {
  await trusting.close();
  await strict.close();
  await seed.close();
});
beforeEach(async () => {
  await resetOtpState(seed.admin);
});

async function partner() {
  const national = testMobile();
  const id = await seed.person('active', toE164(national));
  await seed.membership(id, firm, 'owner');
  return national;
}

describe('trusted proxy peers', () => {
  it('a header from a trusted peer is honoured (country IN lets the login start)', async () => {
    const r = await new LoginDriver(trusting).request(await partner(), {
      headers: { 'cf-ipcountry': 'IN' },
    });
    expect(r.statusCode, r.body).toBe(202);
    expect(r.cookies.some((c) => c.name === LOGIN_COOKIE)).toBe(true);
  });

  it('the same spoofed header from an untrusted peer is ignored (region blocked)', async () => {
    const r = await new LoginDriver(strict).request(await partner(), {
      headers: { 'cf-ipcountry': 'IN' },
    });
    expect(r.statusCode, r.body).toBe(403);
    expect(r.json().error.code).toBe('region_blocked');
  });

  it('the same header from a peer inside the configured list is honoured', async () => {
    const res = await strict.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      remoteAddress: '203.0.113.7',
      headers: {
        'x-portal-csrf': '1',
        origin: 'https://my.gronext.in',
        'user-agent': CHROME_UA,
        'cf-connecting-ip': freshIp(),
        'cf-ipcountry': 'IN',
      },
      payload: { mobile: await partner(), turnstileToken: FAKE_TURNSTILE_PASS, client: 'web' },
    });
    expect(res.statusCode, res.body).toBe(202);
  });
});
