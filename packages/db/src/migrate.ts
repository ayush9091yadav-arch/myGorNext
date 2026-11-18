import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const PACKAGE_ROOT = new URL('../', import.meta.url);
const ROLES_FILE = 'sql/000_roles.sql';

/** Login role -> env var holding its password. */
const PASSWORD_ENV = {
  portal_owner: 'PORTAL_OWNER_PASSWORD',
  portal_api: 'PORTAL_API_PASSWORD',
  portal_auth: 'PORTAL_AUTH_PASSWORD',
  portal_sync: 'PORTAL_SYNC_PASSWORD',
} as const;

async function listSql(folder: 'sql' | 'migrations'): Promise<string[]> {
  const dir = fileURLToPath(new URL(`${folder}/`, PACKAGE_ROOT));
  const names = await readdir(dir);
  return names
    .filter((n) => n.endsWith('.sql'))
    .sort()
    .map((n) => `${folder}/${n}`);
}

/** Set role passwords from env. ALTER ROLE cannot take bind parameters, so quote with format(%L). */
async function setPasswords(client: pg.Client): Promise<void> {
  for (const [role, envName] of Object.entries(PASSWORD_ENV)) {
    const password = process.env[envName];
    if (password === undefined || password === '') continue;
    const res = await client.query<{ stmt: string }>(
      `SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS stmt`,
      [role, password],
    );
    const stmt = res.rows[0]?.stmt;
    if (stmt === undefined) throw new Error(`could not build ALTER ROLE for ${role}`);
    await client.query(stmt);
  }
}

/**
 * Apply packages/db/sql/*.sql then packages/db/migrations/*.sql in filename order,
 * recording each in public.schema_migrations; each file runs in its own transaction.
 *
 * `ownerUrl` must connect as a role allowed to CREATE ROLE (the bootstrap admin in dev).
 * 000_roles.sql runs as that role; every later file runs under SET LOCAL ROLE portal_owner
 * so the tables it creates are owned by portal_owner.
 * Role passwords are taken from PORTAL_*_PASSWORD env vars after the roles file has run.
 */
export async function migrate(ownerUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', ['mygronext_migrate']);
    await client.query(
      `CREATE TABLE IF NOT EXISTS public.schema_migrations (
         name       text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM public.schema_migrations')).rows.map(
        (r) => r.name,
      ),
    );
    const files = [...(await listSql('sql')), ...(await listSql('migrations'))];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(fileURLToPath(new URL(file, PACKAGE_ROOT)), 'utf8');
      await client.query('BEGIN');
      try {
        if (file !== ROLES_FILE) await client.query('SET LOCAL ROLE portal_owner');
        await client.query(sql);
        await client.query('RESET ROLE');
        await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(
          `migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (file === ROLES_FILE) await setPasswords(client);
    }
    // Passwords are re-applied every run so a changed .env takes effect.
    await setPasswords(client);
  } finally {
    await client.end();
  }
}
