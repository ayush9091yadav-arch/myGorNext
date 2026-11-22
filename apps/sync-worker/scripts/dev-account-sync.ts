/**
 * Local development only: one account sync run from the dev fixtures (dev-account-fixtures.ts),
 * so the account pages have data without SAP. Makes sure the three dev firms exist and are
 * active, then runs AccountSync.runAll() once with the fixture SAP rows, the fixture PDFs and
 * the fixture delivery states (`<dir>/deliveries`, when present; shown only with the API's
 * DELIVERIES_ENABLED=true, which the read-only pilot refuses).
 * Refuses to run unless NODE_ENV=development. Prints ok / failed per firm, never an amount.
 *
 * PDFs come from `<dir>/pdf` (FsPdfSource), or with `--pdf s3` from the S3 stand-in (MinIO)
 * through the production S3PdfSource, with the reader key from PDF_S3_BUCKET, PDF_S3_REGION,
 * PDF_S3_ENDPOINT, PDF_S3_ACCESS_KEY_ID, PDF_S3_SECRET_ACCESS_KEY and optional PDF_S3_CA_FILE
 * (upload them first with scripts/pdf-upload.ts; Ruling 292).
 *
 * Runs the built worker code: `pnpm build` first.
 *
 *   node scripts/dev-account-sync.ts [--dir <.dev-data>] [--pdf dir|s3]
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { DEFAULT_OUT } from './dev-account-fixtures.ts';
import { DEV_FIRMS, ensureDevFirms } from './dev-firms.ts';

type SyncModule = typeof import('../src/account/sync.js');
type SourceModule = typeof import('../src/account/sap-source.js');
type PdfModule = typeof import('../src/account/pdf-source.js');
type S3Module = typeof import('../src/account/s3-pdf-source.js');
type DeliveryModule = typeof import('../src/deliveries/source.js');
type LoggerModule = typeof import('../src/logger.js');

function fail(msg: string): never {
  console.error(`dev-account-sync: ${msg}`);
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
  const { values } = parseArgs({ options: { dir: { type: 'string' }, pdf: { type: 'string' } } });
  const pdfFrom = values.pdf ?? 'dir';
  if (pdfFrom !== 'dir' && pdfFrom !== 's3') fail('--pdf must be dir or s3');
  const dir = resolve(values.dir ?? DEFAULT_OUT);
  for (const f of DEV_FIRMS)
    if (!existsSync(join(dir, 'sap', `${f.cardCode}.json`)))
      fail(`no fixtures in ${dir}: run scripts/dev-account-fixtures.ts first`);

  const { AccountSync } = await built<SyncModule>('account/sync.js');
  const { FixtureAccountSource } = await built<SourceModule>('account/sap-source.js');
  const { FsPdfSource } = await built<PdfModule>('account/pdf-source.js');
  const { S3PdfSource } = await built<S3Module>('account/s3-pdf-source.js');
  const env = (k: string): string => process.env[k]?.trim() ?? '';
  const pdfSource =
    pdfFrom === 's3'
      ? new S3PdfSource({
          bucket: env('PDF_S3_BUCKET'),
          region: env('PDF_S3_REGION') || 'us-east-1',
          endpoint: env('PDF_S3_ENDPOINT') || fail('--pdf s3 needs PDF_S3_ENDPOINT (MinIO)'),
          pathStyle: true,
          accessKeyId: env('PDF_S3_ACCESS_KEY_ID'),
          secretAccessKey: env('PDF_S3_SECRET_ACCESS_KEY'),
          ...(env('PDF_S3_CA_FILE') !== '' && { caFile: env('PDF_S3_CA_FILE') }),
          nodeEnv,
        })
      : new FsPdfSource(join(dir, 'pdf'), nodeEnv);
  const { FixtureDeliverySource } = await built<DeliveryModule>('deliveries/source.js');
  const deliveryDir = join(dir, 'deliveries');
  const { createLogger } = await built<LoggerModule>('logger.js');

  const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL_SYNC'] ?? '', max: 2 });
  try {
    const ids = await ensureDevFirms(pool);
    const sync = new AccountSync({
      pool,
      source: new FixtureAccountSource(join(dir, 'sap'), nodeEnv),
      pdfSource,
      ...(existsSync(deliveryDir) && {
        deliverySource: new FixtureDeliverySource(deliveryDir, nodeEnv),
      }),
      log: createLogger(undefined, 'error'),
    });
    const { ok, failed } = await sync.runAll();
    for (const f of DEV_FIRMS)
      console.log(
        `dev-account-sync: ${f.cardCode} ${ok.includes(ids.get(f.cardCode)!) ? 'ok' : 'failed'}`,
      );
    // Other active firms in the local database (left by tests, say) have no fixture file.
    const devIds = new Set(ids.values());
    const others = [...ok, ...failed].filter((id) => !devIds.has(id));
    if (others.length > 0)
      console.log(
        `dev-account-sync: ${others.length} other active firm(s) without fixtures, not synced`,
      );
    if (DEV_FIRMS.some((f) => !ok.includes(ids.get(f.cardCode)!))) process.exitCode = 1;
    const pdfs = await pool.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM dealer.document_pdf p JOIN core.firm f ON f.id = p.firm_id WHERE f.card_code = ANY($1)',
      [DEV_FIRMS.map((f) => f.cardCode)],
    );
    console.log(`dev-account-sync: ${pdfs.rows[0]?.n ?? '0'} document PDFs published (${pdfFrom})`);
  } finally {
    (pdfSource as { destroy?: () => void }).destroy?.();
    await pool.end();
  }
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
