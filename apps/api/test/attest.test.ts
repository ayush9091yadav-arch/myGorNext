import { createHash, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ApiErrorBody,
  APP_VERSION_HEADER,
  attestClientData,
  AttestChallengeResponse,
  LOGIN_COOKIE,
  LoginStep,
  OtpRequestResponse,
  PRIVACY_NOTICE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTEST_CHALLENGES_PER_IP_HOUR, AttestService } from '../src/auth/attest/attest.service.js';
import {
  PLAY_DECODER,
  type PlayIntegrityDecoder,
  type PlayVerdict,
} from '../src/auth/attest/play-integrity.js';
import { FAKE_TURNSTILE_PASS, TURNSTILE, type TurnstileVerifier } from '../src/auth/turnstile.js';
import { makeApp, ORIGIN } from './helpers.js';
import { TestAppleCa, TestAppleDevice } from './helpers/attest.js';
import { APP_UA, readIssuedCode, resetOtpState, testMobile } from './helpers/otp.js';
import { Seeder, useIsolatedDatabase } from './helpers/session.js';

// Ruling 533: app attestation for app sign-in, through the real routes. Apple is a throwaway
// test CA, Google a stubbed decoder: nothing here leaves the machine.

const TEAM = 'ABCDE12345';
const APP_ID = `${TEAM}.in.gronext.my`;
const CERT_HEX = 'cd'.repeat(32);
const IP_HEADER = 'cf-connecting-ip';
const settings = (mode: string, over: Record<string, string> = {}) => ({
  TRUST_PROXY_HEADER: IP_HEADER,
  ATTEST_MODE: mode,
  APPLE_TEAM_ID: TEAM,
  PLAY_SIGNING_CERT_SHA256: CERT_HEX.toUpperCase().replace(/(..)(?=.)/g, '$1:'),
  // Only has to exist: the decoder is stubbed and never reads it.
  PLAY_INTEGRITY_SA_KEY_FILE: fileURLToPath(import.meta.url),
  ...over,
});
/** A random client IP per call: the per-IP challenge budget lives in Redis across runs. */
const freshIp = (): string => `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;
const sha256 = (v: string) => createHash('sha256').update(v).digest();
const errorOf = (res: { json: () => unknown }) => ApiErrorBody.parse(res.json()).error;

const ca = new TestAppleCa();
let seed: Seeder;
let firm: string;
const apps: NestFastifyApplication[] = [];

async function start(
  mode: string,
  over: Record<string, string> = {},
): Promise<NestFastifyApplication> {
  const app = await makeApp(settings(mode, over));
  // The pinned Apple root is swapped for the test CA; everything else is the real service.
  Object.assign(app.get(AttestService), { appleRoot: ca.rootPem });
  apps.push(app);
  return app;
}

beforeAll(async () => {
  await useIsolatedDatabase('attest');
  seed = await Seeder.open();
  firm = await seed.firm();
});
beforeEach(async () => {
  await resetOtpState(seed.admin);
  await seed.admin.query('TRUNCATE auth.app_attest_key');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((a) => a.close()));
});
afterAll(async () => {
  await seed.close();
});

async function partner(): Promise<string> {
  const mobile = testMobile();
  const id = await seed.person('active', toE164(mobile));
  await seed.membership(id, firm, 'owner');
  return mobile;
}

const headers = (ip: string, version: string | null = '1.1.0') => ({
  'x-portal-csrf': '1',
  'user-agent': APP_UA,
  [IP_HEADER]: ip,
  ...(version !== null && { [APP_VERSION_HEADER]: version }),
});

async function challenge(
  app: NestFastifyApplication,
  platform: 'ios' | 'android',
  ip = freshIp(),
  version: string | null = '1.1.0',
) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/attest/challenge',
    headers: headers(ip, version),
    payload: { platform },
  });
  return { res, body: res.statusCode === 200 ? AttestChallengeResponse.parse(res.json()) : null };
}

const requestCode = (
  app: NestFastifyApplication,
  payload: Record<string, unknown>,
  ip = freshIp(),
) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/otp/request',
    headers: headers(ip),
    payload: { client: 'app', ...payload },
  });

const requestsLogged = async (): Promise<number> =>
  Number((await seed.admin.query('SELECT count(*) AS n FROM otp.request_log')).rows[0]?.n);
const keysStored = async (): Promise<number> =>
  Number((await seed.admin.query('SELECT count(*) AS n FROM auth.app_attest_key')).rows[0]?.n);

/** An iPhone's first proof for this number: a new challenge, then the attestation of its key. */
async function iosAttestation(
  app: NestFastifyApplication,
  d: TestAppleDevice,
  mobile: string,
  ip = freshIp(),
) {
  const ch = (await challenge(app, 'ios', ip)).body?.challenge ?? '';
  return {
    platform: 'ios',
    kind: 'attestation',
    keyId: d.keyId,
    challenge: ch,
    data: d.attest({ appId: APP_ID, clientDataHash: sha256(attestClientData(ch, mobile)) }),
  };
}
async function iosAssertion(
  app: NestFastifyApplication,
  d: TestAppleDevice,
  mobile: string,
  counter?: number,
) {
  const ch = (await challenge(app, 'ios')).body?.challenge ?? '';
  return {
    platform: 'ios',
    kind: 'assertion',
    keyId: d.keyId,
    challenge: ch,
    data: d.assert({
      appId: APP_ID,
      clientDataHash: sha256(attestClientData(ch, mobile)),
      ...(counter !== undefined && { counter }),
    }),
  };
}

const playVerdict = (requestHash: string, over: Partial<PlayVerdict> = {}): PlayVerdict => ({
  requestDetails: {
    requestPackageName: 'in.gronext.my',
    requestHash,
    timestampMillis: String(Date.now() - 1000),
  },
  appIntegrity: {
    appRecognitionVerdict: 'PLAY_RECOGNIZED',
    packageName: 'in.gronext.my',
    certificateSha256Digest: [Buffer.from(CERT_HEX, 'hex').toString('base64url')],
    versionCode: '12',
  },
  deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
  accountDetails: { appLicensingVerdict: 'LICENSED' },
  ...over,
});
const stubPlay = (app: NestFastifyApplication, answer: (token: string) => Promise<PlayVerdict>) =>
  vi.spyOn(app.get<PlayIntegrityDecoder>(PLAY_DECODER), 'decode').mockImplementation(answer);
async function androidProof(app: NestFastifyApplication, mobile: string) {
  const ch = (await challenge(app, 'android')).body?.challenge ?? '';
  const requestHash = sha256(attestClientData(ch, mobile)).toString('base64url');
  return {
    proof: {
      platform: 'android',
      kind: 'play',
      challenge: ch,
      data: 'eyJhbGciOiJBMjU2S1ci.play-integrity_token-0123456789.AbCd.EfGh.IjKl',
    },
    requestHash,
  };
}

describe('POST /v1/auth/attest/challenge', () => {
  it('off (the default): no challenge, mode off, for every platform', async () => {
    const app = await makeApp({ TRUST_PROXY_HEADER: IP_HEADER });
    apps.push(app);
    for (const p of ['ios', 'android'] as const) {
      const { res, body } = await challenge(app, p);
      expect(res.statusCode).toBe(200);
      expect(body).toEqual({ mode: 'off' });
    }
  });

  it('enforce: a 43-character single-use challenge good for 5 minutes, and the mode', async () => {
    const app = await start('enforce');
    const a = (await challenge(app, 'ios')).body;
    const b = (await challenge(app, 'android')).body;
    expect(a).toEqual({
      mode: 'enforce',
      challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      expiresInSeconds: 300,
    });
    expect(b?.challenge).not.toBe(a?.challenge);
    expect((await challenge(await start('observe'), 'ios')).body?.mode).toBe('observe');
  });

  it('an app older than ATTEST_MIN_APP_VERSION, or one that sends no version, is told off', async () => {
    const app = await start('enforce');
    expect((await challenge(app, 'ios', freshIp(), '1.0.2')).body).toEqual({ mode: 'off' });
    expect((await challenge(app, 'ios', freshIp(), null)).body).toEqual({ mode: 'off' });
    expect((await challenge(app, 'ios', freshIp(), '1.2.0')).body?.mode).toBe('enforce');
  });

  it('a platform that is not set up is off while the other one works', async () => {
    const app = await start('enforce', {
      PLAY_SIGNING_CERT_SHA256: '',
      PLAY_INTEGRITY_SA_KEY_FILE: '',
    });
    expect((await challenge(app, 'android')).body).toEqual({ mode: 'off' });
    expect((await challenge(app, 'ios')).body?.mode).toBe('enforce');
  });

  it('refuses a body that is not exactly { platform }', async () => {
    const app = await start('enforce');
    for (const payload of [{}, { platform: 'windows' }, { platform: 'ios', extra: 1 }]) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/attest/challenge',
        headers: headers(freshIp()),
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it(`gives one IP ${ATTEST_CHALLENGES_PER_IP_HOUR} challenges an hour, then 429 rate_limited; another IP is not affected`, async () => {
    const app = await start('enforce');
    const ip = freshIp();
    for (let i = 0; i < ATTEST_CHALLENGES_PER_IP_HOUR; i++)
      expect((await challenge(app, 'ios', ip)).res.statusCode).toBe(200);
    const over = (await challenge(app, 'ios', ip)).res;
    expect(over.statusCode).toBe(429);
    expect(errorOf(over).code).toBe('rate_limited');
    expect(errorOf(over).details?.retryAfterSeconds).toBeGreaterThan(0);
    expect((await challenge(app, 'ios')).res.statusCode).toBe(200);
  });

  it('is public: no session, no cookie, and sets none', async () => {
    const app = await start('enforce');
    const { res } = await challenge(app, 'ios');
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['cache-control']).toContain('no-store');
  });
});

describe('POST /v1/auth/otp/request with ATTEST_MODE=off (default)', () => {
  it('a proof is ignored: Turnstile decides, and a proof alone is refused like a failed check', async () => {
    const app = await start('off');
    const verify = vi.spyOn(app.get(AttestService), 'verify');
    const mobile = await partner();
    const proof = {
      platform: 'android',
      kind: 'play',
      challenge: 'c'.repeat(43),
      data: 'x'.repeat(32),
    };
    const both = await requestCode(app, {
      mobile,
      turnstileToken: FAKE_TURNSTILE_PASS,
      attest: proof,
    });
    expect(both.statusCode).toBe(202);
    const alone = await requestCode(app, { mobile: await partner(), attest: proof });
    expect(alone.statusCode).toBe(403);
    expect(errorOf(alone).code).toBe('turnstile_failed');
    expect(verify).not.toHaveBeenCalled();
  });
});

describe('POST /v1/auth/otp/request with ATTEST_MODE=observe', () => {
  it('verifies and records the proof, but Turnstile still decides', async () => {
    const lines: string[] = [];
    const app = await makeApp(settings('observe'), { write: (s: string) => void lines.push(s) });
    Object.assign(app.get(AttestService), { appleRoot: ca.rootPem });
    apps.push(app);
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const ok = await requestCode(app, {
      mobile,
      turnstileToken: FAKE_TURNSTILE_PASS,
      attest: await iosAttestation(app, d, mobile),
    });
    expect(ok.statusCode).toBe(202);
    // the app is told what the check said, so it knows its key is now on the server
    expect(OtpRequestResponse.parse(ok.json()).attest).toBe('pass');
    expect(await keysStored()).toBe(1);
    const logged = lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['msg'] === 'attest.result');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      platform: 'ios',
      kind: 'attestation',
      result: 'pass',
      mode: 'observe',
    });
    // never the challenge, the key id or the proof
    expect(lines.join('')).not.toContain(d.keyId);

    // a good proof without a Turnstile token is not enough in observe
    const m2 = await partner();
    const alone = await requestCode(app, { mobile: m2, attest: await iosAssertion(app, d, m2) });
    expect(alone.statusCode).toBe(403);
    expect(errorOf(alone).code).toBe('turnstile_failed');

    // a refused Turnstile check comes first: the proof is not even looked at, so no key is stored
    const m4 = await partner();
    const fresh = new TestAppleDevice(ca);
    const refused = await requestCode(app, {
      mobile: m4,
      turnstileToken: 'wrong',
      attest: await iosAttestation(app, fresh, m4),
    });
    expect(errorOf(refused).code).toBe('turnstile_failed');
    expect(await keysStored()).toBe(1);

    // a bad proof with a good Turnstile token still gets its code: nobody is blocked in observe
    const m3 = await partner();
    const bad = await iosAssertion(app, new TestAppleDevice(ca), m3);
    const res = await requestCode(app, {
      mobile: m3,
      turnstileToken: FAKE_TURNSTILE_PASS,
      attest: bad,
    });
    expect(res.statusCode).toBe(202);
    expect(OtpRequestResponse.parse(res.json()).attest).toBe('fail');
    const results = lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['msg'] === 'attest.result');
    expect(results.at(-1)).toMatchObject({ result: 'fail', reason: 'key_unknown' });
  });
});

describe('POST /v1/auth/otp/request with ATTEST_MODE=enforce: iPhone (App Attest)', () => {
  it('a new key’s attestation is enough (no Turnstile); later requests use assertions with a rising counter', async () => {
    const app = await start('enforce');
    const turnstile = vi.spyOn(app.get<TurnstileVerifier>(TURNSTILE), 'verify');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const first = await requestCode(app, { mobile, attest: await iosAttestation(app, d, mobile) });
    expect(first.statusCode).toBe(202);
    expect(OtpRequestResponse.parse(first.json()).flowToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(OtpRequestResponse.parse(first.json()).attest).toBeUndefined();
    expect(await keysStored()).toBe(1);

    const m2 = await partner();
    const second = await requestCode(app, { mobile: m2, attest: await iosAssertion(app, d, m2) });
    expect(second.statusCode).toBe(202);
    const row = (
      await seed.admin.query(
        'SELECT counter, env, octet_length(key_id_hash) AS n FROM auth.app_attest_key',
      )
    ).rows[0];
    expect(row).toMatchObject({ counter: '1', env: 'production', n: 32 });
    expect(turnstile).not.toHaveBeenCalled();
    expect(await requestsLogged()).toBe(2);
  });

  it('a challenge works once: the same proof again is 400 attest_challenge_invalid, and nothing is counted', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const proof = await iosAttestation(app, d, mobile);
    expect((await requestCode(app, { mobile, attest: proof })).statusCode).toBe(202);
    const before = await requestsLogged();
    const again = await requestCode(app, { mobile, attest: proof });
    expect(again.statusCode).toBe(400);
    expect(errorOf(again).code).toBe('attest_challenge_invalid');
    const made = await requestCode(app, {
      mobile,
      attest: { ...proof, challenge: 'z'.repeat(43) },
    });
    expect(errorOf(made).code).toBe('attest_challenge_invalid');
    expect(await requestsLogged()).toBe(before);
  });

  it('a challenge asked for one platform is not accepted for the other', async () => {
    const app = await start('enforce');
    const mobile = await partner();
    const ch = (await challenge(app, 'android')).body?.challenge ?? '';
    const d = new TestAppleDevice(ca);
    const res = await requestCode(app, {
      mobile,
      attest: {
        platform: 'ios',
        kind: 'attestation',
        keyId: d.keyId,
        challenge: ch,
        data: d.attest({ appId: APP_ID, clientDataHash: sha256(attestClientData(ch, mobile)) }),
      },
    });
    expect(errorOf(res).code).toBe('attest_challenge_invalid');
  });

  it('a proof made for one number is refused for another: 403 attest_failed, no code, nothing counted', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const other = await partner();
    const res = await requestCode(app, {
      mobile: other,
      attest: await iosAttestation(app, d, mobile),
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res)).toMatchObject({
      code: 'attest_failed',
      message: 'The device check failed',
    });
    expect(await requestsLogged()).toBe(0);
    expect(await keysStored()).toBe(0);
  });

  it('refuses a replayed counter, an unknown key, a second attestation of a known key, and another app’s proof', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    expect(
      (await requestCode(app, { mobile, attest: await iosAttestation(app, d, mobile) })).statusCode,
    ).toBe(202);
    const m2 = await partner();
    expect(
      (await requestCode(app, { mobile: m2, attest: await iosAssertion(app, d, m2, 5) }))
        .statusCode,
    ).toBe(202);
    for (const proof of [
      await iosAssertion(app, d, mobile, 5),
      await iosAssertion(app, d, mobile, 3),
      await iosAssertion(app, new TestAppleDevice(ca), mobile),
      await iosAttestation(app, d, mobile),
    ]) {
      const res = await requestCode(app, { mobile, attest: proof });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('attest_failed');
    }
    const ch = (await challenge(app, 'ios')).body?.challenge ?? '';
    const stranger = new TestAppleDevice(ca);
    const foreign = await requestCode(app, {
      mobile,
      attest: {
        platform: 'ios',
        kind: 'attestation',
        keyId: stranger.keyId,
        challenge: ch,
        data: stranger.attest({
          appId: 'ZZZZZ99999.in.gronext.my',
          clientDataHash: sha256(attestClientData(ch, mobile)),
        }),
      },
    });
    expect(errorOf(foreign).code).toBe('attest_failed');
    expect((await seed.admin.query('SELECT counter FROM auth.app_attest_key')).rows).toEqual([
      { counter: '5' },
    ]);
  });

  it('a key attested in Apple’s development environment is refused (ATTEST_ENV=production)', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const ch = (await challenge(app, 'ios')).body?.challenge ?? '';
    const res = await requestCode(app, {
      mobile,
      attest: {
        platform: 'ios',
        kind: 'attestation',
        keyId: d.keyId,
        challenge: ch,
        data: d.attest({
          appId: APP_ID,
          env: 'development',
          clientDataHash: sha256(attestClientData(ch, mobile)),
        }),
      },
    });
    expect(errorOf(res).code).toBe('attest_failed');
  });

  it('after attest_failed the app’s Turnstile fallback works, and an old app (Turnstile only) is served as before', async () => {
    const app = await start('enforce');
    const mobile = await partner();
    const failed = await requestCode(app, {
      mobile,
      attest: await iosAssertion(app, new TestAppleDevice(ca), mobile),
    });
    expect(errorOf(failed).code).toBe('attest_failed');
    const fallback = await requestCode(app, { mobile, turnstileToken: FAKE_TURNSTILE_PASS });
    expect(fallback.statusCode).toBe(202);
    const old = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: headers(freshIp(), '1.0.1'),
      payload: { mobile: await partner(), turnstileToken: FAKE_TURNSTILE_PASS, client: 'app' },
    });
    expect(old.statusCode).toBe(202);
    const badToken = await requestCode(app, { mobile: await partner(), turnstileToken: 'wrong' });
    expect(errorOf(badToken).code).toBe('turnstile_failed');
  });

  it('the web is unchanged: Turnstile is required and a proof is refused', async () => {
    const app = await start('enforce');
    const web = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/otp/request',
        headers: { 'x-portal-csrf': '1', origin: ORIGIN, [IP_HEADER]: freshIp() },
        payload: { client: 'web', ...payload },
      });
    const mobile = await partner();
    const ok = await web({ mobile, turnstileToken: FAKE_TURNSTILE_PASS });
    expect(ok.statusCode).toBe(202);
    expect(ok.cookies.some((c) => c.name === LOGIN_COOKIE)).toBe(true);
    expect((await web({ mobile })).statusCode).toBe(400);
    const d = new TestAppleDevice(ca);
    expect((await web({ mobile, attest: await iosAttestation(app, d, mobile) })).statusCode).toBe(
      400,
    );
    expect(
      (
        await web({
          mobile,
          turnstileToken: FAKE_TURNSTILE_PASS,
          attest: await iosAttestation(app, d, mobile),
        })
      ).statusCode,
    ).toBe(400);
  });

  it('the app must send a Turnstile token or a proof; a malformed proof is 400', async () => {
    const app = await start('enforce');
    const mobile = await partner();
    expect((await requestCode(app, { mobile })).statusCode).toBe(400);
    for (const attest of [
      {
        platform: 'ios',
        kind: 'play',
        keyId: 'x',
        challenge: 'c'.repeat(43),
        data: 'x'.repeat(32),
      },
      { platform: 'android', kind: 'play', challenge: 'short', data: 'x'.repeat(32) },
      { platform: 'android', kind: 'play', challenge: 'c'.repeat(43), data: 'x'.repeat(40_000) },
      { platform: 'android', kind: 'play', challenge: 'c'.repeat(43), data: 'has spaces in it !!' },
    ])
      expect((await requestCode(app, { mobile, attest })).statusCode).toBe(400);
  });

  it('Redis or the database failing during the check is 503 attest_unavailable, never a pass', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const proof = await iosAttestation(app, d, mobile);
    vi.spyOn(
      app.get(AttestService) as unknown as { check: () => Promise<never> },
      'check',
    ).mockRejectedValue(new Error('redis down'));
    const res = await requestCode(app, { mobile, attest: proof });
    expect(res.statusCode).toBe(503);
    expect(errorOf(res).code).toBe('attest_unavailable');
    expect(await requestsLogged()).toBe(0);
  });

  it('a sign-in whose code request passed the device check is audited with the platform', async () => {
    const app = await start('enforce');
    const d = new TestAppleDevice(ca);
    const mobile = await partner();
    const ip = freshIp();
    const req = await requestCode(
      app,
      { mobile, attest: await iosAttestation(app, d, mobile) },
      ip,
    );
    const flow = OtpRequestResponse.parse(req.json()).flowToken ?? '';
    const code = await readIssuedCode(mobile);
    const h = { ...headers(ip), 'x-login-flow': flow };
    let res = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: h,
      payload: { mobile, code, client: 'app' },
    });
    if (LoginStep.parse(res.json()).next === 'privacy')
      res = await app.inject({
        method: 'POST',
        url: '/v1/auth/complete',
        headers: h,
        payload: { acceptPrivacyVersion: PRIVACY_NOTICE.version },
      });
    expect(LoginStep.parse(res.json()).next).toBe('done');
    const audit = await seed.admin.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit.event WHERE action = 'login.new_device' ORDER BY at DESC LIMIT 1`,
    );
    expect(audit.rows[0]?.detail).toMatchObject({ attest: 'ios' });
  });
});

describe('POST /v1/auth/otp/request with ATTEST_MODE=enforce: Android (Play Integrity)', () => {
  it('a genuine install on a certified phone is enough; Google is asked with the app’s token', async () => {
    const app = await start('enforce');
    const mobile = await partner();
    const { proof, requestHash } = await androidProof(app, mobile);
    const decode = stubPlay(app, () => Promise.resolve(playVerdict(requestHash)));
    const res = await requestCode(app, { mobile, attest: proof });
    expect(res.statusCode).toBe(202);
    expect(decode).toHaveBeenCalledExactlyOnceWith(proof.data);
    expect(await keysStored()).toBe(0);
  });

  it.each<[string, (hash: string) => PlayVerdict]>([
    [
      'a rooted phone (basic integrity only)',
      (h) =>
        playVerdict(h, {
          deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY'] },
        }),
    ],
    [
      'a modified app',
      (h) => ({
        ...playVerdict(h),
        appIntegrity: {
          ...playVerdict(h).appIntegrity,
          appRecognitionVerdict: 'UNRECOGNIZED_VERSION',
        },
      }),
    ],
    ['a token for another number', () => playVerdict('x'.repeat(43))],
    [
      'another signing certificate',
      (h) => ({
        ...playVerdict(h),
        appIntegrity: { ...playVerdict(h).appIntegrity, certificateSha256Digest: ['AAAA'] },
      }),
    ],
    ['a replayed token (Google clears the verdict)', () => ({})],
  ])('%s is 403 attest_failed, and nothing is counted against the number', async (_n, verdict) => {
    const app = await start('enforce');
    const mobile = await partner();
    const { proof, requestHash } = await androidProof(app, mobile);
    stubPlay(app, () => Promise.resolve(verdict(requestHash)));
    const res = await requestCode(app, { mobile, attest: proof });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('attest_failed');
    expect(await requestsLogged()).toBe(0);
    expect(
      (await requestCode(app, { mobile, turnstileToken: FAKE_TURNSTILE_PASS })).statusCode,
    ).toBe(202);
  });

  it('Google not reachable is 503 attest_unavailable (the app uses Turnstile), never a pass', async () => {
    const app = await start('enforce');
    const mobile = await partner();
    const { proof } = await androidProof(app, mobile);
    stubPlay(app, () => Promise.reject(new Error('decode_timeout')));
    const res = await requestCode(app, { mobile, attest: proof });
    expect(res.statusCode).toBe(503);
    expect(errorOf(res).code).toBe('attest_unavailable');
    expect(await requestsLogged()).toBe(0);
  });

  it('Google is never asked without a valid challenge (so a script cannot spend our quota)', async () => {
    const app = await start('enforce');
    const decode = stubPlay(app, () => Promise.resolve({}));
    const res = await requestCode(app, {
      mobile: await partner(),
      attest: {
        platform: 'android',
        kind: 'play',
        challenge: 'c'.repeat(43),
        data: 'x'.repeat(40),
      },
    });
    expect(errorOf(res).code).toBe('attest_challenge_invalid');
    expect(decode).not.toHaveBeenCalled();
  });
});
