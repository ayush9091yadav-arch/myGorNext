/**
 * Local development only: one catalogue sync run from a fixture directory (feed.json +
 * photos/), by default the synthetic one dev-catalogue-fixtures.ts writes. `--dir` may point at
 * any directory in the same layout, so a local snapshot with real photos can be loaded for
 * screenshots without ever being committed (decision 105). Refuses to run unless
 * NODE_ENV=development. Then, when the directory has an offers.json, one offers sync run (plan 7),
 * and with a team.json one team sync run (plan 9).
 * Prints the outcome and counts only.
 *
 * Runs the built worker code: `pnpm build` first.
 *
 *   node scripts/dev-catalogue-sync.ts [--dir <.dev-data/catalogue>]
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { DEFAULT_CATALOGUE_OUT } from './dev-catalogue-fixtures.ts';

type SyncModule = typeof import('../src/catalogue/sync.js');
type SourceModule = typeof import('../src/catalogue/source.js');
type LoggerModule = typeof import('../src/logger.js');
type OffersSyncModule = typeof import('../src/offers/sync.js');
type OffersSourceModule = typeof import('../src/offers/source.js');
type TeamSyncModule = typeof import('../src/team/sync.js');
type TeamSourceModule = typeof import('../src/team/source.js');

function fail(msg: string): never {
  console.error(`dev-catalogue-sync: ${msg}`);
  process.exit(1);
}

/** The built module (dist/), typed as its source. A variable specifier keeps tsc off dist/. */
async function built<T>(path: string): Promise<T> {
  const url = new URL(`../dist/${path}`, import.meta.url);
  if (!existsSync(url)) fail('the worker is not built: run `pnpm build` first');
  return (await import(url.href)) as T;
}

async function main(): Promise<void> {
  const nodeEnv = process.env['NODE_ENV'];
  if (nodeEnv !== 'development') fail('refusing: NODE_ENV must be development');
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  const dir = resolve(values.dir ?? DEFAULT_CATALOGUE_OUT);
  if (!existsSync(join(dir, 'feed.json')))
    fail(`no feed.json in ${dir}: run scripts/dev-catalogue-fixtures.ts first`);

  const { CatalogueSync } = await built<SyncModule>('catalogue/sync.js');
  const { FixtureCatalogueSource } = await built<SourceModule>('catalogue/source.js');
  const { createLogger } = await built<LoggerModule>('logger.js');

  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL_SYNC'] ?? '', max: 2 });
  try {
    const run = await new CatalogueSync({
      pool,
      source: new FixtureCatalogueSource(dir, nodeEnv),
      log: createLogger(undefined, 'error'),
      // A smaller --dir than the last run is a shrink: allowed only when asked for.
      allowShrink: process.env['CATALOGUE_ALLOW_SHRINK'] === 'true',
    }).run();
    if (run.outcome === 'ok')
      console.log(
        `dev-catalogue-sync: ok, ${run.items} items; photos ${run.photos.encoded} encoded, ` +
          `${run.photos.kept} unchanged, ${run.photos.skipped} skipped`,
      );
    else {
      console.log(
        `dev-catalogue-sync: ${run.outcome}${run.outcome === 'rejected' ? ` (${run.reason})` : ''}`,
      );
      if (run.outcome === 'rejected' && run.reason === 'shrunk')
        console.log('dev-catalogue-sync: set CATALOGUE_ALLOW_SHRINK=true to accept a smaller feed');
      process.exitCode = 1;
    }
    // Offers and bundles (plan 7), when the directory has an offers.json.
    if (existsSync(join(dir, 'offers.json'))) {
      const { OffersSync } = await built<OffersSyncModule>('offers/sync.js');
      const { FixtureOffersSource } = await built<OffersSourceModule>('offers/source.js');
      const offers = await new OffersSync({
        pool,
        source: new FixtureOffersSource(dir, nodeEnv),
        log: createLogger(undefined, 'error'),
      }).run();
      if (offers.outcome === 'ok')
        console.log(
          `dev-catalogue-sync: offers ok, ${offers.offers} offers, ${offers.bundles} bundles` +
            (offers.refused > 0 ? `, ${offers.refused} refused for their text` : ''),
        );
      else {
        console.log(
          `dev-catalogue-sync: offers ${offers.outcome}` +
            (offers.outcome === 'rejected' ? ` (${offers.reason})` : ''),
        );
        process.exitCode = 1;
      }
    }
    // The team card's names (plan 9), when the directory has a team.json.
    if (existsSync(join(dir, 'team.json'))) {
      const { TeamSync } = await built<TeamSyncModule>('team/sync.js');
      const { FixtureTeamSource } = await built<TeamSourceModule>('team/source.js');
      const team = await new TeamSync({
        pool,
        source: new FixtureTeamSource(dir, nodeEnv),
        log: createLogger(undefined, 'error'),
      }).run();
      if (team.outcome === 'ok')
        console.log(
          `dev-catalogue-sync: team ok, ${team.firms} firms` +
            (team.refused > 0 ? `, ${team.refused} names refused` : ''),
        );
      else {
        console.log(
          `dev-catalogue-sync: team ${team.outcome}` +
            (team.outcome === 'rejected' ? ` (${team.reason})` : ''),
        );
        process.exitCode = 1;
      }
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
