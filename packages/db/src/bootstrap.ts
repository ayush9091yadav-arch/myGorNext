import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { scramMatches, scramVerifier } from './scram.js';

const ROLES_SQL = new URL('../sql/000_roles.sql', import.meta.url);
const POOLER_SQL = new URL('../sql/001_pooler.sql', import.meta.url);

/** Login role -> env var holding its password. */
const PASSWORD_ENV = {
  portal_owner: 'PORTAL_OWNER_PASSWORD',
  portal_api: 'PORTAL_API_PASSWORD',
  portal_auth: 'PORTAL_AUTH_PASSWORD',
  portal_sync: 'PORTAL_SYNC_PASSWORD',
} as const;

/**
 * PgBouncer's auth_query login (docs/connection-pooler.md). Optional: unset, portal_pooler stays
 * NOLOGIN without a password (no pooler in front of the API); set, it gets LOGIN and a verifier.
 */
export const POOLER_PASSWORD_ENV = 'PORTAL_POOLER_PASSWORD';

/** A role password: printable ASCII only (Node's SCRAM and libpq's SASLprep differ otherwise). */
function checkedPassword(envName: string, password: string): string {
  if (/[^\x20-\x7e]/.test(password)) {
    throw new BootstrapError(`${envName} must be printable ASCII only`);
  }
  return password;
}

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
    // A superuser can read the stored verifiers (unchanged passwords keep theirs) and own
    // PgBouncer's lookup function.
    const su =
      (
        await client.query<{ su: boolean }>(
          'SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user',
        )
      ).rows[0]?.su === true;

    const members = await client.query<{ n: string }>(
      `SELECT count(*) AS n
         FROM pg_auth_members m
         JOIN pg_roles r ON r.oid IN (m.roleid, m.member)
        WHERE r.rolname LIKE 'portal\\_%'`,
    );
    if (Number(members.rows[0]?.n ?? 0) > 0) {
      throw new BootstrapError('a portal_* role has role memberships; refusing to continue');
    }

    for (const [role, envName] of Object.entries(PASSWORD_ENV)) {
      const password = process.env[envName];
      // Plan 5 carried item: a role without a password could not log in; refuse, never skip.
      if (password === undefined || password === '')
        throw new BootstrapError(`${envName} is not set`);
      // Node's SCRAM and libpq's SASLprep normalise non-ASCII differently: refuse, never guess.
      await setPassword(client, role, checkedPassword(envName, password), su);
    }

    // PgBouncer's lookup function reads pg_authid: it must be owned by a superuser.
    const pooler = process.env[POOLER_PASSWORD_ENV] ?? '';
    if (su) {
      await client.query(await readFile(fileURLToPath(POOLER_SQL), 'utf8'));
    } else if (pooler !== '') {
      throw new BootstrapError(`${POOLER_PASSWORD_ENV} needs a superuser bootstrap connection`);
    }
    if (pooler === '') {
      await client.query('ALTER ROLE portal_pooler NOLOGIN PASSWORD NULL');
    } else {
      await setPassword(client, 'portal_pooler', checkedPassword(POOLER_PASSWORD_ENV, pooler), su);
      await client.query('ALTER ROLE portal_pooler LOGIN');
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

/**
 * Pre-hashed: ALTER ROLE has no bind parameters, so the verifier is quoted with %L. A stored
 * verifier that already matches the password is kept (same salt), so a rerun changes nothing
 * PgBouncer has cached; `canRead` = the session may read pg_authid (superuser).
 */
async function setPassword(
  client: pg.Client,
  role: string,
  password: string,
  canRead: boolean,
): Promise<void> {
  if (canRead) {
    const cur = await client.query<{ v: string | null }>(
      'SELECT rolpassword AS v FROM pg_authid WHERE rolname = $1',
      [role],
    );
    if (scramMatches(password, cur.rows[0]?.v ?? null)) return;
  }
  const res = await client.query<{ stmt: string }>(
    `SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS stmt`,
    [role, scramVerifier(password)],
  );
  const stmt = res.rows[0]?.stmt;
  if (stmt === undefined) throw new BootstrapError(`could not set password for ${role}`);
  await client.query(stmt);
}

class BootstrapError extends Error {}
