/**
 * Production start-up checks shared by the API and the sync worker (plan 5a, Rulings 153-156).
 * Copied byte for byte into apps/sync-worker/src/prod-checks.ts (as the logger, Ruling 21); a test
 * in each app keeps the two files identical. Messages name keys, never values.
 */
import { accessSync, constants } from 'node:fs';

/**
 * Security M7: production is every NODE_ENV that is not exactly `development` or `test`, so an
 * unset, misspelt or `staging` value gets the production checks, never the development leniency.
 */
export function isProduction(nodeEnv: string | undefined): boolean {
  return nodeEnv !== 'development' && nodeEnv !== 'test';
}

/** Passwords that ship in git (infra/dev/.env.example, CI, restore drills): never in production. */
const SHIPPED_PASSWORD =
  /^(dev|ci|test|restore_test|rehearsal)_|^(postgres|password|changeme|secret)$/i;

/** A role password in production: at least 16 characters and none of the shipped ones. */
export function passwordProblem(key: string, password: string): string | null {
  if (password === '') return `${key}: the password is empty`;
  if (SHIPPED_PASSWORD.test(password)) return `${key}: a development password`;
  if (password.length < 16) return `${key}: the password must be at least 16 characters`;
  return null;
}

/** True when the path names a file this process can read (default: the real file system). */
export type FileReadable = (path: string) => boolean;
export const fileReadable: FileReadable = (path) => {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};

/** The only query parameters a production Postgres URL may carry (Ruling 173). */
const URL_PARAMS = ['sslmode', 'sslrootcert'];

/**
 * A production Postgres URL (Ruling 153, plan 5 item I7): the expected role as user, a password
 * that is not a shipped one, `sslmode=verify-full` and a readable `sslrootcert` (the private CA),
 * so the client checks the server's certificate and host name, and no other query parameter
 * (Ruling 173). Null when it is fine.
 */
export function databaseUrlProblem(
  key: string,
  raw: string,
  role: string,
  readable: FileReadable = fileReadable,
): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `${key}: not a URL`;
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:')
    return `${key}: must be a postgres:// URL`;
  if (decodeURIComponent(u.username) !== role) return `${key}: the user must be ${role}`;
  const pw = passwordProblem(key, decodeURIComponent(u.password));
  if (pw !== null) return pw;
  // Ruling 173: node-postgres lets a query parameter replace what was checked above (`user`,
  // `password`, `host`, `port`, `ssl`), and a repeated parameter's last value wins. So the query
  // holds sslmode and sslrootcert, once each, and nothing else.
  const params = [...u.searchParams.keys()];
  if (params.some((k) => !URL_PARAMS.includes(k)))
    return `${key}: only sslmode and sslrootcert may follow the "?"`;
  if (new Set(params).size !== params.length)
    return `${key}: sslmode and sslrootcert may each be given once`;
  if (u.searchParams.get('sslmode') !== 'verify-full')
    return `${key}: sslmode=verify-full is required in production`;
  const ca = u.searchParams.get('sslrootcert');
  if (ca === null || ca === '' || ca === 'system')
    return `${key}: sslrootcert=<private CA file> is required in production`;
  if (!readable(ca)) return `${key}: the sslrootcert file cannot be read`;
  return null;
}

/** A production Redis URL carries a password that is not a shipped one. */
export function redisUrlProblem(key: string, raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `${key}: not a URL`;
  }
  if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') return `${key}: must be a redis:// URL`;
  return passwordProblem(key, decodeURIComponent(u.password));
}

/** PgBouncer's port in every compose file (infra/pgbouncer/pgbouncer.ini, listen_port). */
export const POOLER_PORT = '6432';

/**
 * A URL that must reach Postgres directly (LISTEN, session advisory locks): not the pooler's
 * host name or port. Null when fine. Checked in every environment: through transaction pooling
 * a LISTEN loses its notices and a session lock its exclusivity, silently.
 */
export function directUrlProblem(key: string, raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `${key}: not a URL`;
  }
  if (u.hostname === 'pgbouncer' || u.port === POOLER_PORT)
    return `${key}: must reach Postgres directly, not PgBouncer (host pgbouncer / port ${POOLER_PORT})`;
  return null;
}
