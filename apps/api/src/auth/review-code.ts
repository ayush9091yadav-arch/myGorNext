/**
 * The store reviewer's fixed code (Ruling 525), kept only as a scrypt hash in
 * REVIEW_LOGIN_CODE_HASH: `scrypt:N:r:p:<salt>:<hash>` (salt 16 bytes, hash 32 bytes, base64url;
 * no `$`, so a compose env file never interpolates it).
 * `pnpm --filter @mygronext/api review-code:hash` makes one from a code read on stdin. Nothing
 * here logs, returns or stores the code. No imports but node:crypto, so the script can load it.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const REVIEW_CODE_HASH_FORMAT =
  /^scrypt:(\d{4,7}):(\d{1,2}):(\d{1,2}):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{43})$/;

const N = 16_384;
const R = 8;
const P = 1;
const KEY_LEN = 32;

function derive(code: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(code, salt, KEY_LEN, { N: n, r, p, maxmem: 256 * n * r + 1_048_576 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** The parameters of a stored hash, or null when it is not one this module made. */
export function parseReviewCodeHash(
  stored: string,
): { n: number; r: number; p: number; salt: Buffer; hash: Buffer } | null {
  const m = REVIEW_CODE_HASH_FORMAT.exec(stored);
  if (m === null) return null;
  const [n, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // A power of two from 2^14 to 2^20; r and p as scrypt allows here.
  if (n < 16_384 || n > 1_048_576 || (n & (n - 1)) !== 0 || r < 8 || r > 16 || p < 1 || p > 4)
    return null;
  return {
    n,
    r,
    p,
    salt: Buffer.from(m[4] ?? '', 'base64url'),
    hash: Buffer.from(m[5] ?? '', 'base64url'),
  };
}

export async function hashReviewCode(code: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(code, salt, N, R, P);
  return `scrypt:${N}:${R}:${P}:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

/** True only when `code` is the code the stored hash was made from (constant-time compare). */
export async function reviewCodeMatches(code: string, stored: string): Promise<boolean> {
  const h = parseReviewCodeHash(stored);
  if (h === null) return false;
  const key = await derive(code, h.salt, h.n, h.r, h.p);
  return key.length === h.hash.length && timingSafeEqual(key, h.hash);
}
