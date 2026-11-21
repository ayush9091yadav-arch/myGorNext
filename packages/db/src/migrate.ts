import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/**
 * Apply every packages/db/migrations/*.sql in filename order, recorded in
 * public.schema_migrations; each file runs in its own transaction.
 *
 * `ownerUrl` is the DATABASE_URL_OWNER connection, so the session user really is
 * portal_owner (not a superuser pretending via SET ROLE). Tables, including
 * schema_migrations, are therefore owned by portal_owner. Run bootstrap() first.
 * `migrationsDir` is overridable for tests.
 */
export async function migrate(
  ownerUrl: string,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<void> {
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
    const files = (await readdir(migrationsDir)).filter((n) => n.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(`${migrationsDir}/${file}`, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(
          `migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  } finally {
    await client.end();
  }
}

/** Applied and pending migration files (read-only; `cli.js status`). */
export async function migrationStatus(
  ownerUrl: string,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<{ applied: string[]; pending: string[] }> {
  const files = (await readdir(migrationsDir)).filter((n) => n.endsWith('.sql')).sort();
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const exists = await client.query<{ t: string | null }>(
      `SELECT to_regclass('public.schema_migrations')::text AS t`,
    );
    const done = new Set(
      exists.rows[0]?.t === null
        ? []
        : (
            await client.query<{ name: string }>('SELECT name FROM public.schema_migrations')
          ).rows.map((r) => r.name),
    );
    return {
      applied: files.filter((f) => done.has(f)),
      pending: files.filter((f) => !done.has(f)),
    };
  } finally {
    await client.end();
  }
}
