import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Apply every packages/db/migrations/*.sql in filename order, recorded in
 * public.schema_migrations; each file runs in its own transaction.
 *
 * Review 09-12 L6: each applied file's SHA-256 is kept in `schema_migrations.checksum`. A file
 * applied before checksums existed gets its current hash recorded on the first run (trust on
 * first use); after that, an applied file whose content changed stops the run before anything
 * is applied ("migration <file> was changed after it was applied"). Write a new file instead.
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
    await client.query(
      `ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum text
         CHECK (checksum ~ '^[0-9a-f]{64}$')`,
    );
    const done = new Map(
      (
        await client.query<{ name: string; checksum: string | null }>(
          'SELECT name, checksum FROM public.schema_migrations',
        )
      ).rows.map((r) => [r.name, r.checksum]),
    );
    const files = (await readdir(migrationsDir)).filter((n) => n.endsWith('.sql')).sort();
    const texts = new Map<string, string>();
    for (const file of files) texts.set(file, await readFile(`${migrationsDir}/${file}`, 'utf8'));
    // Every applied file first: an edited one refuses the whole run, before anything new applies.
    const changed = files.filter((f) => {
      const was = done.get(f);
      return was !== undefined && was !== null && was !== sha256(texts.get(f) ?? '');
    });
    if (changed.length > 0)
      throw new Error(
        `migration ${changed.join(', ')} was changed after it was applied; put the change in a new migration file`,
      );
    for (const file of files) {
      if (done.has(file) && done.get(file) === null)
        await client.query(
          'UPDATE public.schema_migrations SET checksum = $2 WHERE name = $1 AND checksum IS NULL',
          [file, sha256(texts.get(file) ?? '')],
        );
    }
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = texts.get(file) ?? '';
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)',
          [file, sha256(sql)],
        );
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
