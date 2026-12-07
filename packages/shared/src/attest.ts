import { z } from 'zod';

/**
 * App attestation for app sign-in (Ruling 533, docs/specs/2026-12-07-app-attestation-design.md):
 * Apple App Attest on iPhone, Google Play Integrity (standard request) on Android. The proof
 * rides on the OTP request and is bound to a single-use challenge of the API and to the number.
 */

/** off: ignored. observe: verified and logged, Turnstile still decides. enforce: a pass is enough. */
export const AttestMode = z.enum(['off', 'observe', 'enforce']);
export type AttestMode = z.infer<typeof AttestMode>;

export const AttestPlatform = z.enum(['ios', 'android']);
export type AttestPlatform = z.infer<typeof AttestPlatform>;

/** The first app version that carries the native attestation module. */
export const ATTEST_FIRST_APP_VERSION = '1.1.0';
export const ATTEST_CHALLENGE_TTL_SECONDS = 300;

/** 32 random bytes, base64url. */
const Challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** Standard or URL-safe base64, bounded (an attestation object is about 6 KB). */
const Blob = (max: number) =>
  z
    .string()
    .min(16)
    .max(max)
    .regex(/^[A-Za-z0-9+/_-]+={0,2}$/);
/**
 * A Play Integrity token: opaque to us (Google decodes it). It is base64url text in parts
 * joined by dots, and grows with the verdicts switched on in the Play Console.
 */
const PlayToken = z
  .string()
  .min(16)
  .max(32_768)
  .regex(/^[A-Za-z0-9_.=-]+$/);

/**
 * What the app sends with `POST /v1/auth/otp/request`. iPhone: the first proof of an install is
 * an `attestation` of a new key, every later one an `assertion` by that key. Android: one Play
 * Integrity token per request.
 */
export const AttestProof = z.discriminatedUnion('platform', [
  z.strictObject({
    platform: z.literal('ios'),
    kind: z.enum(['attestation', 'assertion']),
    /** DCAppAttestService's key identifier: base64 of SHA-256 of the public key. */
    keyId: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
    data: Blob(16_384),
    challenge: Challenge,
  }),
  z.strictObject({
    platform: z.literal('android'),
    kind: z.literal('play'),
    data: PlayToken,
    challenge: Challenge,
  }),
]);
export type AttestProof = z.infer<typeof AttestProof>;

export const AttestChallengeBody = z.strictObject({ platform: AttestPlatform });
export type AttestChallengeBody = z.infer<typeof AttestChallengeBody>;

/**
 * `POST /v1/auth/attest/challenge`. `mode` tells the app what to send: `off` (no challenge is
 * given; Turnstile only), `observe` (a proof and a Turnstile token) or `enforce` (a proof alone).
 * A plain object, so a later field never breaks an installed app.
 */
export const AttestChallengeResponse = z.object({
  mode: z.string().max(16),
  challenge: z.string().max(64).optional(),
  expiresInSeconds: z.number().int().positive().optional(),
});
export type AttestChallengeResponse = z.infer<typeof AttestChallengeResponse>;

const BINDING_PREFIX = 'mygronext-otp-v1|';

/**
 * The string the phone's platform check signs: the API's challenge and the 10-digit number, so
 * a proof made for one number or one request is useless for another. The API rebuilds it from
 * the request body. iPhone hashes it itself (SHA-256); Android sends base64url(SHA-256) as the
 * Play Integrity `requestHash`.
 */
export function attestClientData(challenge: string, mobile10: string): string {
  return `${BINDING_PREFIX}${challenge}|${mobile10}`;
}

/** The answers of the API that mean "use the Turnstile check instead" (never a dead end). */
export const ATTEST_FALLBACK_CODES: readonly string[] = [
  'attest_failed',
  'attest_unavailable',
  'attest_challenge_invalid',
];
