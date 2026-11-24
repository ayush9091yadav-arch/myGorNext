/**
 * Ruling 433 (review points 77 to 79): measure the catalogue photos stored before migration 063
 * (their white edge, and for a white-edged photo the card picture trimmed to the product), in the
 * database DATABASE_URL_SYNC names, as portal_sync. New photos are measured by the sync itself.
 * Idempotent: a measured photo is not read again. Prints counts only. Runs the built worker code:
 * `pnpm build` first.
 *
 *   node --env-file=<env> scripts/photo-measure.ts
 */
import { existsSync } from 'node:fs';
import pg from 'pg';

type PhotosModule = typeof import('../src/catalogue/photos.js');

const url = process.env['DATABASE_URL_SYNC'];
if (url === undefined || url === '') {
  console.error('photo-measure: DATABASE_URL_SYNC is not set');
  process.exit(1);
}
const built = new URL('../dist/catalogue/photos.js', import.meta.url);
if (!existsSync(built)) {
  console.error('photo-measure: the worker is not built: run `pnpm build` first');
  process.exit(1);
}
const { measureStoredPhotos } = (await import(built.href)) as PhotosModule;
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const counts = await measureStoredPhotos(pool);
  const good = await pool.query<{ good: number; all: number }>(
    `SELECT count(*) FILTER (WHERE good)::int AS good, count(*)::int AS all FROM catalogue.photo`,
  );
  console.log(`photo-measure: ${JSON.stringify({ ...counts, ...good.rows[0] })}`);
} finally {
  await pool.end();
}
