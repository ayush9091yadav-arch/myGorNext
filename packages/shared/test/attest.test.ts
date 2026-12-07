import { describe, expect, test } from 'vitest';
import {
  ATTEST_FALLBACK_CODES,
  ATTEST_FIRST_APP_VERSION,
  attestClientData,
  AttestChallengeBody,
  AttestChallengeResponse,
  AttestProof,
  AuthErrorCode,
  loginHint,
  OtpRequestBody,
  OtpRequestResponse,
} from '../src/index.js';

// Ruling 533: the contract of app attestation, shared by the API and the app.
const CH = 'c'.repeat(43);
const ios = {
  platform: 'ios',
  kind: 'attestation',
  keyId: `${'k'.repeat(43)}=`,
  data: 'QUJD'.repeat(8),
  challenge: CH,
};
// a Play Integrity token is dotted base64url text
const android = {
  platform: 'android',
  kind: 'play',
  data: 'eyJhbGci.token-_'.repeat(4),
  challenge: CH,
};

describe('app attestation contract', () => {
  test('the binding string ties a proof to one challenge and one number', () => {
    expect(attestClientData(CH, '9825000000')).toBe(`mygronext-otp-v1|${CH}|9825000000`);
    expect(attestClientData(CH, '9825000000')).not.toBe(attestClientData(CH, '9825000001'));
    expect(ATTEST_FIRST_APP_VERSION).toBe('1.1.0');
  });

  test('a proof is strict: platform, kind, bounded base64, a 43-character challenge', () => {
    expect(AttestProof.safeParse(ios).success).toBe(true);
    expect(AttestProof.safeParse({ ...ios, kind: 'assertion' }).success).toBe(true);
    expect(AttestProof.safeParse(android).success).toBe(true);
    for (const bad of [
      { ...ios, kind: 'play' },
      { ...ios, keyId: 'short' },
      { ...ios, extra: 1 },
      { ...android, kind: 'attestation' },
      { ...android, keyId: ios.keyId },
      { ...android, challenge: 'c'.repeat(42) },
      { ...android, data: 'not base64 !' },
      { ...android, data: 'A'.repeat(32_769) },
      { ...ios, data: 'QUJD.QUJD.QUJD.QUJD.QUJD' },
      { ...ios, data: 'A'.repeat(16_385) },
      { ...android, platform: 'windows' },
    ])
      expect(AttestProof.safeParse(bad).success).toBe(false);
  });

  test('the code request: the web needs Turnstile and may not attest; the app needs a token or a proof', () => {
    const web = { mobile: '9825000000', client: 'web' };
    const app = { mobile: '9825000000', client: 'app' };
    expect(OtpRequestBody.safeParse({ ...web, turnstileToken: 't' }).success).toBe(true);
    expect(OtpRequestBody.safeParse(web).success).toBe(false);
    expect(OtpRequestBody.safeParse({ ...web, attest: android }).success).toBe(false);
    expect(OtpRequestBody.safeParse({ ...web, turnstileToken: 't', attest: android }).success).toBe(
      false,
    );
    // what an app before 1.1.0 sends, unchanged
    expect(OtpRequestBody.safeParse({ ...app, turnstileToken: 't' }).success).toBe(true);
    expect(OtpRequestBody.safeParse({ ...app, attest: ios }).success).toBe(true);
    expect(OtpRequestBody.safeParse({ ...app, turnstileToken: 't', attest: android }).success).toBe(
      true,
    );
    expect(OtpRequestBody.safeParse(app).success).toBe(false);
    expect(OtpRequestBody.safeParse({ ...app, attest: { ...ios, challenge: 'x' } }).success).toBe(
      false,
    );
  });

  test('the challenge route: a strict body, a tolerant answer', () => {
    expect(AttestChallengeBody.safeParse({ platform: 'ios' }).success).toBe(true);
    expect(AttestChallengeBody.safeParse({ platform: 'ios', x: 1 }).success).toBe(false);
    expect(AttestChallengeResponse.parse({ mode: 'off' })).toEqual({ mode: 'off' });
    expect(
      AttestChallengeResponse.parse({
        mode: 'later-mode',
        challenge: CH,
        expiresInSeconds: 300,
        more: 1,
      }),
    ).toEqual({ mode: 'later-mode', challenge: CH, expiresInSeconds: 300 });
    expect(
      OtpRequestResponse.parse({ resendAfterSeconds: 60, codeLength: 6, attest: 'pass' }).attest,
    ).toBe('pass');
  });

  test('the three attestation answers are login error codes, all mean "use the security check", and read as one hint', () => {
    for (const code of ATTEST_FALLBACK_CODES) {
      expect(AuthErrorCode.safeParse(code).success).toBe(true);
      expect(loginHint(code)).toBe(loginHint('turnstile_failed'));
    }
    expect([...ATTEST_FALLBACK_CODES].sort()).toEqual([
      'attest_challenge_invalid',
      'attest_failed',
      'attest_unavailable',
    ]);
  });
});
