import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

const ITERATIONS = 4096;

/**
 * PostgreSQL SCRAM-SHA-256 verifier (RFC 5802 / 7677), so the plaintext password never
 * appears in SQL text. Format: SCRAM-SHA-256$4096:<salt>$<StoredKey>:<ServerKey>.
 * `salt` is injectable for tests. Passwords are used as-is (no SASLprep); keep them ASCII.
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16)): string {
  const salted = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${ITERATIONS}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

/**
 * True when `verifier` (as stored in pg_authid) was made from `password`. bootstrap() keeps a
 * matching verifier instead of writing a new salt on every deploy: PgBouncer's SCRAM
 * pass-through (docs/connection-pooler.md) caches the verifier it looked up, and a fresh salt
 * under it would fail the API's next server logins until PgBouncer restarts.
 */
export function scramMatches(password: string, verifier: string | null): boolean {
  const m = /^SCRAM-SHA-256\$(\d+):([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/.exec(
    verifier ?? '',
  );
  if (m === null || Number(m[1]) !== ITERATIONS) return false;
  return scramVerifier(password, Buffer.from(m[2] ?? '', 'base64')) === verifier;
}
