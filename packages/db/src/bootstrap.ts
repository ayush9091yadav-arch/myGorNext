import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { scramVerifier } from './scram.js';

const ROLES_SQL = new URL('../sql/000_roles.sql', import.meta.url);

/** Login role -> env var holding its password. */
const PASSWORD_ENV = {
  portal_owner: 'PORTAL_OWNER_PASSWORD',
  portal_api: 'PORTAL_API_PASSWORD',
  portal_auth: 'PORTAL_AUTH_PASSWORD',
  portal_sync: 'PORTAL_SYNC_PASSWORD',
} as const;

/**
 * Admin step, run on every deploy (needs a role that can CREATE ROLE; superuser in dev).
 * One transaction: roles SQL (idempotent, repairs drift), membership check, password
 * verifiers. Plaintext passwords never reach the server: only SCRAM verifiers are sent,
 * and statement logging is switched off for the transaction. Errors never carry SQL text.
 */
export async function bootstrap(adminUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL log_statement = 'none'`);
    await client.query(`SET LOCAL log_min_error_statement = 'panic'`);
    await client.query(await readFile(fileURLToPath(ROLES_SQL), 'utf8'));

    const members = await client.query<{ n: string }>(
      `SELECT count(*) AS n
         FROM pg_auth_members m
         JOIN pg_roles r ON r.oid IN (m.roleid, m.member)
        WHERE r.rolname LIKE 'portal\\_%'`,
    );
    if (Number(members.rows[0]?.n ?? 0) > 0) {
      throw new BootstrapError('a portal_* role has role memberships; refusing to continue');
    }

    // Pre-hashed passwords: ALTER ROLE has no bind parameters, so quote the verifier with %L.
    for (const [role, envName] of Object.entries(PASSWORD_ENV)) {
      const password = process.env[envName];
      // Plan 5 carried item: a role without a password could not log in; refuse, never skip.
      if (password === undefined || password === '')
        throw new BootstrapError(`${envName} is not set`);
      // Node's SCRAM and libpq's SASLprep normalise non-ASCII differently: refuse, never guess.
      if (/[^\x20-\x7e]/.test(password)) {
        throw new BootstrapError(`${envName} must be printable ASCII only`);
      }
      const res = await client.query<{ stmt: string }>(
        `SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS stmt`,
        [role, scramVerifier(password)],
      );
      const stmt = res.rows[0]?.stmt;
      if (stmt === undefined) throw new BootstrapError(`could not set password for ${role}`);
      await client.query(stmt);
    }

    // Legacy: schema_migrations used to be created by the admin session.
    await client.query(`DO $$ BEGIN
      IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        ALTER TABLE public.schema_migrations OWNER TO portal_owner;
      END IF; END $$`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Never rethrow the driver error: it can echo statement text.
    if (err instanceof BootstrapError) throw err;
    const code =
      typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : 'unknown';
    throw new BootstrapError(`bootstrap failed (sqlstate ${code})`);
  } finally {
    await client.end();
  }
}

class BootstrapError extends Error {}
