import { describe, expect, test } from 'vitest';
import {
  ApiErrorBody,
  AuthErrorCode,
  can,
  LOGIN_SLIDES_PATH,
  LoginCompleteBody,
  LoginSlides,
  LoginStep,
  Me,
  NEVER_ASK_COPY,
  OTP_LENGTH,
  OTP_RESEND_SECONDS,
  OTP_TRIES_PER_CODE,
  OTP_TTL_SECONDS,
  IndianMobile,
  OtpCode,
  OtpRequestBody,
  OtpRequestResponse,
  OtpVerifyBody,
  SwitchFirmResponse,
  PRIVACY_NOTICE,
  PrivacyNotice,
  Role,
  toE164,
} from '../src/index.js';

const firmA = { id: '0b8f2a9e-3c1d-4e5f-8a7b-1c2d3e4f5a6b', name: 'Firm A' };
const firmB = { id: '1c9f3b0e-4d2e-4f60-9b8c-2d3e4f5a6b7c', name: 'Firm B' };

describe('login contracts', () => {
  test('OTP constants', () => {
    expect([OTP_LENGTH, OTP_TTL_SECONDS, OTP_RESEND_SECONDS, OTP_TRIES_PER_CODE]).toEqual([
      6, 300, 60, 3,
    ]);
  });

  test('mobile contract rejects non-Indian and short numbers', () => {
    for (const bad of ['5825000000', '982500000', '+919825000000'])
      expect(IndianMobile.safeParse(bad).success).toBe(false);
    expect(IndianMobile.safeParse('9825000000').success).toBe(true);
    expect(toE164('9825000000')).toBe('+919825000000');
  });

  test('OtpCode is exactly 6 digits', () => {
    expect(OtpCode.safeParse('12345').success).toBe(false);
    expect(OtpCode.safeParse('1234567').success).toBe(false);
    expect(OtpCode.safeParse('123456').success).toBe(true);
  });

  test('request and verify bodies are strict', () => {
    const req = { mobile: '9825000000', turnstileToken: 't', client: 'web' };
    expect(OtpRequestBody.safeParse(req).success).toBe(true);
    expect(OtpRequestBody.safeParse({ ...req, extra: 1 }).success).toBe(false);
    expect(OtpRequestBody.safeParse({ ...req, turnstileToken: '' }).success).toBe(false);
    expect(OtpRequestBody.safeParse({ ...req, client: 'desktop' }).success).toBe(false);
    const ver = { mobile: '9825000000', code: '123456', client: 'app' };
    expect(OtpVerifyBody.safeParse(ver).success).toBe(true);
    expect(OtpVerifyBody.safeParse({ ...ver, flow: 'x' }).success).toBe(false);
  });

  test('code I4: responses tolerate a new server field or value; installed apps keep working', () => {
    expect(OtpRequestResponse.parse({ resendAfterSeconds: 90, codeLength: 6, hint: 'x' })).toEqual({
      resendAfterSeconds: 90,
      codeLength: 6,
    });
    expect(OtpRequestResponse.safeParse({ resendAfterSeconds: 0, codeLength: 6 }).success).toBe(
      false,
    );
    const me = {
      displayName: 'Partner',
      mobileLast4: '0000',
      firm: { ...firmA, code: 'C-0001' },
      role: 'owner',
      firms: [{ ...firmA, role: 'owner' }],
      newDevice: null,
      features: { deliveries: false, messages: false, ordering: false, push: false },
    };
    expect(
      Me.parse({ ...me, avatar: 'x', firm: { ...firmA, code: 'C-0001', city: 'Surat' } }),
    ).toEqual(me);
    expect(LoginStep.parse({ next: 'done', firm: firmA, extra: 1 })).toEqual({
      next: 'done',
      firm: firmA,
    });
  });

  test('LoginStep pick_firm needs two or more firms', () => {
    expect(LoginStep.safeParse({ next: 'pick_firm', firms: [firmA] }).success).toBe(false);
    expect(LoginStep.safeParse({ next: 'pick_firm', firms: [firmA, firmB] }).success).toBe(true);
  });

  test('LoginStep members drop unknown keys (code I4); the tag still decides', () => {
    expect(LoginStep.safeParse({ next: 'done', firm: firmA }).success).toBe(true);
    expect(LoginStep.parse({ next: 'done', firm: firmA, sid: 'x' })).not.toHaveProperty('sid');
    expect(LoginStep.safeParse({ next: 'privacy', privacy: PRIVACY_NOTICE }).success).toBe(true);
    expect(LoginStep.safeParse({ next: 'nope' }).success).toBe(false);
  });

  test('LoginCompleteBody fields are optional and strict', () => {
    expect(LoginCompleteBody.safeParse({}).success).toBe(true);
    expect(LoginCompleteBody.safeParse({ firmId: 'nope' }).success).toBe(false);
    expect(LoginCompleteBody.safeParse({ other: 1 }).success).toBe(false);
  });

  test('Me requires a 4-digit mobile tail and a nullable newDevice', () => {
    const me = {
      displayName: 'Partner',
      mobileLast4: '0000',
      firm: { ...firmA, code: 'C-0001' },
      role: 'owner',
      firms: [{ ...firmA, role: 'owner' }],
      newDevice: null,
      features: { deliveries: false },
    };
    expect(Me.safeParse(me).success).toBe(true);
    expect(Me.safeParse({ ...me, mobileLast4: '00000' }).success).toBe(false);
    // Owner 28-11 (amends I4): the person's OWN mobile may go out (the customer card's default
    // phone); the API reads it from the session's person only (apps/api me test: never another's).
    expect(Me.parse({ ...me, mobile: '+919825000000' })).toHaveProperty('mobile', '+919825000000');
    expect(Me.parse(me)).not.toHaveProperty('mobile');
    const noFeatures: Partial<typeof me> = { ...me };
    delete noFeatures.features;
    expect(Me.safeParse(noFeatures).success).toBe(false);
  });

  test('AuthErrorCode lists the login errors', () => {
    expect(AuthErrorCode.options).toContain('otp_wrong');
    // 11 login errors, the 3 attestation answers of Ruling 533, and brand_app_only (owner
    // 08-12-2026: a brand login signs in through the app only)
    expect(AuthErrorCode.options).toHaveLength(15);
    expect(AuthErrorCode.options).toContain('brand_app_only');
  });

  test('ApiErrorBody accepts optional details', () => {
    const base = { code: 'otp_wrong', message: 'm', requestId: 'r' };
    expect(ApiErrorBody.safeParse({ error: base }).success).toBe(true);
    expect(ApiErrorBody.safeParse({ error: { ...base, details: { triesLeft: 2 } } }).success).toBe(
      true,
    );
    expect(ApiErrorBody.safeParse({ error: { ...base, details: { triesLeft: -1 } } }).success).toBe(
      false,
    );
    expect(ApiErrorBody.safeParse({ error: { ...base, details: { other: 1 } } }).success).toBe(
      false,
    );
  });

  test('security copy is exact', () => {
    expect(NEVER_ASK_COPY).toBe('GroNext will never ask for this code on a call.');
  });

  test('privacy notice is versioned and parses', () => {
    expect(PRIVACY_NOTICE.version).toBe('pilot-2');
    expect(PrivacyNotice.safeParse(PRIVACY_NOTICE).success).toBe(true);
    expect(PRIVACY_NOTICE.en.length).toBeGreaterThan(0);
  });

  test('self.manage is held by every role', () => {
    for (const r of Role.options) expect(can(r, 'self.manage')).toBe(true);
  });

  test('login slides: at most 5, order 1 to 5 (code M7)', () => {
    expect(LOGIN_SLIDES_PATH).toBe('/public/login-slides');
    const one = { image: '/slides/a.webp', alt: 'New launches', order: 1 };
    expect(LoginSlides.safeParse({ slides: [one] }).success).toBe(true);
    expect(LoginSlides.safeParse({ slides: Array(6).fill(one) }).success).toBe(false);
    expect(LoginSlides.safeParse({ slides: [{ ...one, order: 0 }] }).success).toBe(false);
    expect(LoginSlides.safeParse({ slides: [{ ...one, order: 6 }] }).success).toBe(false);
    expect(LoginSlides.safeParse({ slides: [{ ...one, alt: '' }] }).success).toBe(false);
  });
});

describe('login body strings are bounded (audit 05-12-2026, L2)', () => {
  test('refuses a privacy version, token or device token over 256 characters', () => {
    const long = 'x'.repeat(257);
    expect(LoginCompleteBody.safeParse({ acceptPrivacyVersion: long }).success).toBe(false);
    expect(LoginCompleteBody.safeParse({ acceptPrivacyVersion: 'x'.repeat(256) }).success).toBe(
      true,
    );
    expect(
      OtpRequestResponse.safeParse({ resendAfterSeconds: 30, codeLength: 6, flowToken: long })
        .success,
    ).toBe(false);
    const done = { next: 'done', firm: { id: crypto.randomUUID(), name: 'S' } };
    expect(LoginStep.safeParse({ ...done, token: long }).success).toBe(false);
    expect(LoginStep.safeParse({ ...done, deviceToken: long }).success).toBe(false);
    expect(
      SwitchFirmResponse.safeParse({ firm: done.firm, role: 'owner', token: long }).success,
    ).toBe(false);
  });
});
