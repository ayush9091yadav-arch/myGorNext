/**
 * Load one SC-2 affinity feed file ("Frequently bought together", docs/affinity-contract.md) into
 * the database DATABASE_URL_SYNC names, through exactly the checks and the single-transaction
 * replace of a pulled feed (AffinitySync). For the demo and a manual reload: the file is a feed
 * Sales Connect built (codes and ratios only). Prints the outcome and counts only.
 *
 * Runs the built worker code: `pnpm build` first.
 *
 *   node --env-file=<env> scripts/affinity-load.ts <feed.json>
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

type SyncModule = typeof import('../src/affinity/sync.js');
type LoggerModule = typeof import('../src/logger.js');

function fail(msg: string): never {
  console.error(`affinity-load: ${msg}`);
  process.exit(1);
}

async function built<T>(path: string): Promise<T> {
  const url = new URL(`../dist/${path}`, import.meta.url);
  if (!existsSync(url)) fail('the worker is not built: run `pnpm build` first');
  return (await import(url.href)) as T;
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (file === undefined || !existsSync(file)) fail('usage: affinity-load.ts <feed.json>');
  const url = process.env['DATABASE_URL_SYNC'];
  if (url === undefined || url === '') fail('DATABASE_URL_SYNC is not set');
  const { loadAffinityFile } = await built<SyncModule>('affinity/sync.js');
  const { createLogger } = await built<LoggerModule>('logger.js');
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const run = await loadAffinityFile(pool, resolve(file), createLogger(undefined, 'error'));
    console.log(`affinity-load: ${JSON.stringify(run)}`);
    if (run.outcome !== 'ok') process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

await main();
