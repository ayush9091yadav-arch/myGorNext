/**
 * Ruling 433 (review point 75): load the Home slider's art set (content.hero_art, the approved
 * list) into the database DATABASE_URL_SYNC names, as portal_sync. For the demo and a manual
 * reload; the pictures are demo assets and are never committed.
 *
 *  - the makers' official renders: `<dir>/manifest.json` ([{ code, file, match, sourcePage,
 *    model }]) and the PNG cut-outs beside it (`<dir>/SOURCES.md` names each source);
 *  - our own catalogue photos that someone looked at and passed (`--catalogue I0001,I0002`): read
 *    from the same database's catalogue.photo and cut from their white once.
 *
 * Idempotent: a picture already stored with the same bytes and words writes nothing. Nothing is
 * deleted. Prints counts and codes only. Runs the built worker code: `pnpm build` first.
 *
 *   node --env-file=<env> scripts/hero-art-load.ts <dir> [--catalogue <codes>] [--looked-on <date>]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

type HeroArtModule = typeof import('../src/catalogue/hero-art.js');

function fail(msg: string): never {
  console.error(`hero-art-load: ${msg}`);
  process.exit(1);
}

async function built<T>(path: string): Promise<T> {
  const url = new URL(`../dist/${path}`, import.meta.url);
  if (!existsSync(url)) fail('the worker is not built: run `pnpm build` first');
  return (await import(url.href)) as T;
}

const CODE = /^[A-Za-z0-9._-]{1,40}$/;

interface ManifestEntry {
  code: string;
  file: string;
  match: 'exact' | 'family';
  sourcePage: string;
  model?: string;
}

function args() {
  const [dir, ...rest] = process.argv.slice(2);
  if (dir === undefined || !existsSync(join(dir, 'manifest.json')))
    fail(
      'usage: hero-art-load.ts <dir with manifest.json> [--catalogue <codes>] [--looked-on YYYY-MM-DD]',
    );
  let catalogue: string[] = [];
  let lookedOn = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < rest.length; i += 2) {
    const v = rest[i + 1] ?? '';
    if (rest[i] === '--catalogue') catalogue = v.split(',').filter((c) => c !== '');
    else if (rest[i] === '--looked-on' && /^\d{4}-\d{2}-\d{2}$/.test(v)) lookedOn = v;
    else fail(`unknown option ${rest[i]}`);
  }
  if (!catalogue.every((c) => CODE.test(c))) fail('--catalogue takes item codes');
  return { dir: resolve(dir), catalogue, lookedOn };
}

async function main(): Promise<void> {
  const { dir, catalogue, lookedOn } = args();
  const url = process.env['DATABASE_URL_SYNC'];
  if (url === undefined || url === '') fail('DATABASE_URL_SYNC is not set');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ManifestEntry[];
  const { cutOut, encodeHeroArt, saveHeroArt, catalogueSource } =
    await built<HeroArtModule>('catalogue/hero-art.js');
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const counts = { added: 0, updated: 0, same: 0, skipped: 0 };
  const note = (code: string, outcome: string) => console.log(`hero-art-load: ${code} ${outcome}`);
  try {
    for (const m of manifest) {
      if (
        !CODE.test(m.code) ||
        !/^[\w.-]+\.png$/.test(m.file) ||
        !m.sourcePage.startsWith('https://')
      ) {
        counts.skipped += 1;
        note(String(m.code), 'skipped (bad manifest entry)');
        continue;
      }
      const art = await encodeHeroArt(await cutOut(readFileSync(join(dir, m.file)), false));
      const outcome = await saveHeroArt(
        pool,
        {
          code: m.code,
          kind: 'render',
          match: m.match === 'exact' ? 'exact' : 'family',
          sourceUrl: m.sourcePage,
          note: m.model ? m.model.slice(0, 500) : null,
          lookedOn,
        },
        art,
      );
      counts[outcome] += 1;
      note(m.code, `render ${outcome}`);
    }
    for (const code of catalogue) {
      const src = await catalogueSource(pool, code);
      if (src === null) {
        counts.skipped += 1;
        note(code, 'skipped (no catalogue photo)');
        continue;
      }
      const art = await encodeHeroArt(await cutOut(src, true));
      const outcome = await saveHeroArt(
        pool,
        { code, kind: 'catalogue', match: 'exact', sourceUrl: null, note: null, lookedOn },
        art,
      );
      counts[outcome] += 1;
      note(code, `catalogue ${outcome}`);
    }
    console.log(`hero-art-load: ${JSON.stringify(counts)}`);
  } finally {
    await pool.end();
  }
}

await main();
