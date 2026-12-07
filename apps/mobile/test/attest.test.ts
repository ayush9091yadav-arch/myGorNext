import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { attestClientData, type AttestChallengeResponse, AttestProof } from '@mygronext/shared';
import { type AttestDeps, Attestor, type IntegrityNative } from '../src/security/attest';

/**
 * Ruling 533: the app side of attestation, as pure logic (the native module, the secure store
 * and the API are stand-ins). The rule under test everywhere: any doubt answers null, and the
 * caller then signs in with Turnstile as before.
 */
const MOBILE = '9825000000';
const CH = 'c'.repeat(43);
const KEY_ID = `${'k'.repeat(43)}=`;
const sha = (t: string) => createHash('sha256').update(t).digest('base64url');
const coded = (code: string) => Object.assign(new Error(code), { code });

function setup(over: Partial<AttestDeps> & { nativeOver?: Partial<IntegrityNative> } = {}) {
  let stored: string | null = null;
  let now = 1_000_000;
  const native: IntegrityNative = {
    isSupported: true,
    generateKeyAsync: vi.fn(async () => KEY_ID),
    attestKeyAsync: vi.fn(async () => 'QVRURVNUQVRJT04tT0JKRUNU'),
    generateAssertionAsync: vi.fn(async () => 'QVNTRVJUSU9OLU9CSkVDVA=='),
    prepareIntegrityTokenProviderAsync: vi.fn(async () => undefined),
    requestIntegrityCheckAsync: vi.fn(async () => 'play-integrity-token-abcdef'),
    ...over.nativeOver,
  };
  const fetchChallenge = vi.fn(async (): Promise<AttestChallengeResponse> => ({
    mode: 'enforce',
    challenge: CH,
    expiresInSeconds: 300,
  }));
  const deps: AttestDeps = {
    platform: 'ios',
    native,
    store: {
      get: async () => stored,
      set: async (v) => void (stored = v),
      clear: async () => void (stored = null),
    },
    fetchChallenge,
    cloudProjectNumber: '123456789012',
    sha256Base64Url: sha,
    now: () => now,
    stepTimeoutMs: 50,
    ...over,
  };
  return {
    a: new Attestor(deps),
    native,
    fetchChallenge: deps.fetchChallenge as typeof fetchChallenge,
    stored: () => (stored === null ? null : (JSON.parse(stored) as unknown)),
    put: (v: unknown) => void (stored = typeof v === 'string' ? v : JSON.stringify(v)),
    tick: (ms: number) => void (now += ms),
  };
}

describe('iPhone (App Attest)', () => {
  it('first time: makes a key, attests it for this challenge and number; the key is not trusted until the API accepts it', async () => {
    const t = setup();
    const plan = await t.a.proofFor(MOBILE);
    expect(plan).toEqual({
      mode: 'enforce',
      proof: {
        platform: 'ios',
        kind: 'attestation',
        keyId: KEY_ID,
        data: 'QVRURVNUQVRJT04tT0JKRUNU',
        challenge: CH,
      },
    });
    expect(AttestProof.safeParse(plan?.proof).success).toBe(true);
    // the module hashes the binding string itself
    expect(t.native.attestKeyAsync).toHaveBeenCalledWith(KEY_ID, attestClientData(CH, MOBILE));
    expect(attestClientData(CH, MOBILE)).toBe(`mygronext-otp-v1|${CH}|${MOBILE}`);
    expect(t.stored()).toEqual({ keyId: KEY_ID, attested: false });
    await t.a.settle('accepted');
    expect(t.stored()).toEqual({ keyId: KEY_ID, attested: true });
  });

  it('afterwards: an assertion by the same key, a fresh challenge each time', async () => {
    const t = setup();
    t.put({ keyId: KEY_ID, attested: true });
    const plan = await t.a.proofFor(MOBILE);
    expect(plan?.proof).toMatchObject({
      kind: 'assertion',
      keyId: KEY_ID,
      data: 'QVNTRVJUSU9OLU9CSkVDVA==',
    });
    expect(t.native.generateAssertionAsync).toHaveBeenCalledWith(
      KEY_ID,
      attestClientData(CH, MOBILE),
    );
    expect(t.native.generateKeyAsync).not.toHaveBeenCalled();
    await t.a.settle('accepted');
    await t.a.proofFor(MOBILE);
    expect(t.fetchChallenge).toHaveBeenCalledTimes(2);
  });

  it('the API refused the proof: the key is dropped, and the next sign-in attests a new one', async () => {
    const t = setup();
    t.put({ keyId: KEY_ID, attested: true });
    await t.a.proofFor(MOBILE);
    await t.a.settle('rejected');
    expect(t.stored()).toBeNull();
    expect((await t.a.proofFor(MOBILE))?.proof).toMatchObject({ kind: 'attestation' });
  });

  it('an outcome we cannot tell (network, challenge expired) keeps the key as it was', async () => {
    const t = setup();
    await t.a.proofFor(MOBILE);
    await t.a.settle('unknown');
    expect(t.stored()).toEqual({ keyId: KEY_ID, attested: false });
    // settle without a proof before it does nothing
    await t.a.settle('rejected');
    expect(t.stored()).toEqual({ keyId: KEY_ID, attested: false });
  });

  it('Apple’s servers unreachable: Turnstile now, and the key is kept for next time', async () => {
    const t = setup({
      nativeOver: {
        attestKeyAsync: vi.fn(async () =>
          Promise.reject(coded('ERR_APP_INTEGRITY_SERVER_UNAVAILABLE')),
        ),
      },
    });
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect(t.stored()).toEqual({ keyId: KEY_ID, attested: false });
  });

  it.each([
    [
      'attestKeyAsync',
      { attestKeyAsync: vi.fn(async () => Promise.reject(coded('ERR_APP_INTEGRITY_INVALID_KEY'))) },
      { keyId: KEY_ID, attested: false },
    ],
    [
      'generateAssertionAsync',
      {
        generateAssertionAsync: vi.fn(async () =>
          Promise.reject(coded('ERR_APP_INTEGRITY_INVALID_KEY')),
        ),
      },
      { keyId: KEY_ID, attested: true },
    ],
    [
      'generateKeyAsync',
      { generateKeyAsync: vi.fn(async () => Promise.reject(new Error('boom'))) },
      null,
    ],
  ])(
    'any other error from %s: Turnstile now, and the key is forgotten',
    async (_n, nativeOver, start) => {
      const t = setup({ nativeOver });
      if (start !== null) t.put(start);
      expect(await t.a.proofFor(MOBILE)).toBeNull();
      expect(t.stored()).toBeNull();
    },
  );

  it('a native call that never answers gives up after the step timeout (never a stuck button)', async () => {
    const t = setup({ nativeOver: { attestKeyAsync: () => new Promise<string>(() => undefined) } });
    expect(await t.a.proofFor(MOBILE)).toBeNull();
  });

  it('a damaged key record is treated as no key', async () => {
    const t = setup();
    t.put('not json');
    expect((await t.a.proofFor(MOBILE))?.proof).toMatchObject({ kind: 'attestation' });
  });

  it('an iPhone without App Attest (simulator, old device) never calls the API or the module', async () => {
    const t = setup({ nativeOver: { isSupported: false } });
    t.a.warm();
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect(t.fetchChallenge).not.toHaveBeenCalled();
    expect(t.native.generateKeyAsync).not.toHaveBeenCalled();
  });
});

describe('Android (Play Integrity, standard request)', () => {
  const android = { platform: 'android' } as const;

  it('prepares the provider with the project number, then asks a token for base64url(SHA-256(binding))', async () => {
    const t = setup(android);
    t.a.warm();
    const plan = await t.a.proofFor(MOBILE);
    expect(t.native.prepareIntegrityTokenProviderAsync).toHaveBeenCalledExactlyOnceWith(
      '123456789012',
    );
    expect(t.native.requestIntegrityCheckAsync).toHaveBeenCalledWith(
      sha(`mygronext-otp-v1|${CH}|${MOBILE}`),
    );
    expect(plan).toEqual({
      mode: 'enforce',
      proof: {
        platform: 'android',
        kind: 'play',
        data: 'play-integrity-token-abcdef',
        challenge: CH,
      },
    });
    expect(AttestProof.safeParse(plan?.proof).success).toBe(true);
    // one prepare serves later requests
    await t.a.proofFor(MOBILE);
    expect(t.native.prepareIntegrityTokenProviderAsync).toHaveBeenCalledTimes(1);
    // nothing is kept on the phone
    expect(t.stored()).toBeNull();
    await t.a.settle('rejected');
  });

  it('a stale provider is prepared again for the next request', async () => {
    const request = vi
      .fn<(h: string) => Promise<string>>()
      .mockRejectedValueOnce(coded('ERR_APP_INTEGRITY_PROVIDER_INVALID'))
      .mockResolvedValue('play-integrity-token-abcdef');
    const t = setup({ ...android, nativeOver: { requestIntegrityCheckAsync: request } });
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect((await t.a.proofFor(MOBILE))?.proof.platform).toBe('android');
    expect(t.native.prepareIntegrityTokenProviderAsync).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'no Google Play services (Huawei, emulator): prepare fails',
      {
        prepareIntegrityTokenProviderAsync: vi.fn(async () =>
          Promise.reject(coded('ERR_APP_INTEGRITY_API_NOT_AVAILABLE')),
        ),
      },
    ],
    [
      'the token request fails',
      { requestIntegrityCheckAsync: vi.fn(async () => Promise.reject(new Error('NETWORK_ERROR'))) },
    ],
  ])('%s: Turnstile', async (_n, nativeOver) => {
    expect(await setup({ ...android, nativeOver }).a.proofFor(MOBILE)).toBeNull();
  });

  it('a build without PLAY_CLOUD_PROJECT_NUMBER does not attest and calls nothing', async () => {
    const t = setup({ ...android, cloudProjectNumber: undefined });
    t.a.warm();
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect(t.fetchChallenge).not.toHaveBeenCalled();
  });
});

describe('challenge handling and the off switch', () => {
  it('warm() fetches one challenge ahead; the tap uses it without another call', async () => {
    const t = setup();
    t.a.warm();
    t.a.warm();
    expect(t.fetchChallenge).toHaveBeenCalledExactlyOnceWith('ios');
    await t.a.proofFor(MOBILE);
    expect(t.fetchChallenge).toHaveBeenCalledTimes(1);
  });

  it('a challenge near its end is replaced before use', async () => {
    const t = setup();
    t.a.warm();
    await new Promise((r) => setTimeout(r, 0));
    t.tick(271_000);
    await t.a.proofFor(MOBILE);
    expect(t.fetchChallenge).toHaveBeenCalledTimes(2);
  });

  it.each<[string, () => Promise<AttestChallengeResponse>]>([
    ['the API says off (the kill switch, or an old app version)', async () => ({ mode: 'off' })],
    ['the API says a mode this app does not know', async () => ({ mode: 'strict', challenge: CH })],
    ['the API gives no challenge', async () => ({ mode: 'enforce' })],
    ['an older API without the route (404)', async () => Promise.reject(new Error('not_found'))],
    ['no network', async () => Promise.reject(new Error('network'))],
    ['the API never answers', () => new Promise<AttestChallengeResponse>(() => undefined)],
  ])('%s: Turnstile, and the native module is not touched', async (_n, fetchChallenge) => {
    const t = setup({ fetchChallenge });
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect(t.native.generateKeyAsync).not.toHaveBeenCalled();
    expect(t.native.attestKeyAsync).not.toHaveBeenCalled();
  });

  it('observe mode is passed on (the caller then sends Turnstile too)', async () => {
    const t = setup({
      fetchChallenge: async () => ({ mode: 'observe', challenge: CH, expiresInSeconds: 300 }),
    });
    expect((await t.a.proofFor(MOBILE))?.mode).toBe('observe');
  });

  it.each([
    ['a binary without the native module (1.0.1 with a newer bundle)', { native: null }],
    ['the web build', { platform: 'web' }],
  ])('%s: no attestation at all', async (_n, over) => {
    const t = setup(over);
    t.a.warm();
    expect(await t.a.proofFor(MOBILE)).toBeNull();
    expect(t.fetchChallenge).not.toHaveBeenCalled();
  });
});

describe('wiring', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', f), 'utf8');
  it('the native module is optional and named in one file only, so an older binary still starts', () => {
    const wiring = src('security/attest-native.ts');
    expect(wiring).toContain("requireOptionalNativeModule<IntegrityNative>('ExpoAppIntegrity')");
    expect(wiring).not.toMatch(/from '@expo\/app-integrity'/);
    for (const f of [
      'security/attest.ts',
      'auth/get-code.ts',
      'login/PhoneStep.tsx',
      'login/CodeStep.tsx',
    ])
      expect(src(f)).not.toMatch(/from '@expo\/app-integrity'|NativeModule\(/);
    expect(wiring).toContain(
      "request('POST', '/auth/attest/challenge', AttestChallengeResponse, { platform })",
    );
  });
  it('the number step fetches a challenge ahead (the code step does not: Resend is rare); both ask for codes through requestCode', () => {
    expect(src('login/PhoneStep.tsx')).toMatch(/useEffect\(\(\) => attestor\.warm\(\), \[\]\);/);
    expect(src('login/CodeStep.tsx')).not.toMatch(/attestor\.warm\(/);
    for (const f of ['login/PhoneStep.tsx', 'login/CodeStep.tsx']) {
      expect(src(f)).toMatch(/await requestCode\(/);
      expect(src(f)).not.toMatch(/requestOtp\(/);
    }
  });
  it('the key id lives in the secure store only (token-store.ts)', () => {
    expect(src('auth/token-store.ts')).toMatch(
      /getAttestKey[\s\S]*setAttestKey[\s\S]*clearAttestKey/,
    );
  });
});
