/**
 * The writer side of the PDF store (docs/pdf-store-contract.md), for MinIO in development and
 * the rehearsal only (Ruling 292). In production Inkwell is the only uploader (Ruling 282); this
 * script is its reference in Node and refuses to run without an S3-compatible endpoint, so it can
 * never write to the AWS bucket.
 *
 * Uploads every file under <dir> (Inkwell's layout: the PDFs under their keys, then
 * `manifest/<FY>/documents.csv`) with PutObject only, the same way Inkwell does: PDFs first,
 * each manifest last, so a manifest never names a key that is not there yet. The key must be the
 * writer's: put-only on the bucket (never Get, List or Delete). Nothing is printed but counts.
 *
 *   PDF_UPLOAD_ENDPOINT=http://127.0.0.1:9000 PDF_UPLOAD_BUCKET=mygronext-dev-documents \
 *   PDF_UPLOAD_ACCESS_KEY_ID=... PDF_UPLOAD_SECRET_ACCESS_KEY=... \
 *     node scripts/pdf-upload.ts --dir ../../.dev-data/pdf
 *
 * Optional: PDF_UPLOAD_REGION (default us-east-1), PDF_UPLOAD_CA_FILE (PEM, for a TLS endpoint
 * with a private CA). Path-style addressing always (MinIO).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { Agent } from 'node:https';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

function fail(msg: string): never {
  console.error(`pdf-upload: ${msg}`);
  process.exit(1);
}

const env = (k: string): string | undefined => {
  const v = process.env[k]?.trim();
  return v === '' ? undefined : v;
};

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  if (values.dir === undefined) fail('usage: pdf-upload.ts --dir <directory in Inkwell layout>');
  const root = resolve(values.dir);
  const endpoint = env('PDF_UPLOAD_ENDPOINT');
  const bucket = env('PDF_UPLOAD_BUCKET');
  const accessKeyId = env('PDF_UPLOAD_ACCESS_KEY_ID');
  const secretAccessKey = env('PDF_UPLOAD_SECRET_ACCESS_KEY');
  if (endpoint === undefined)
    fail('PDF_UPLOAD_ENDPOINT is required: this tool writes to MinIO only, never to AWS');
  if (/amazonaws\.com/i.test(new URL(endpoint).hostname))
    fail('refusing an AWS endpoint: Inkwell is the only uploader to the real bucket');
  if (bucket === undefined || accessKeyId === undefined || secretAccessKey === undefined)
    fail(
      'PDF_UPLOAD_BUCKET, PDF_UPLOAD_ACCESS_KEY_ID and PDF_UPLOAD_SECRET_ACCESS_KEY are required',
    );
  const ca = env('PDF_UPLOAD_CA_FILE');
  const client = new S3Client({
    region: env('PDF_UPLOAD_REGION') ?? 'us-east-1',
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    followRegionRedirects: false,
    maxAttempts: 3,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 20_000,
      httpsAgent: new Agent({
        minVersion: 'TLSv1.2',
        ...(ca !== undefined && { ca: readFileSync(ca) }),
      }),
    },
  });
  const all = files(root).map((p) => relative(root, p).split(sep).join('/'));
  const manifests = all.filter((k) => /^manifest\/\d{4}-\d{2}\/documents\.csv$/.test(k));
  const pdfs = all.filter((k) => k.endsWith('.pdf'));
  if (manifests.length === 0) fail(`no manifest/<FY>/documents.csv under ${root}`);
  try {
    for (const key of [...pdfs, ...manifests])
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: readFileSync(join(root, key)),
          ContentType: key.endsWith('.pdf') ? 'application/pdf' : 'text/csv',
        }),
        { abortSignal: AbortSignal.timeout(30_000) },
      );
  } catch (err) {
    fail(`upload failed: ${err instanceof Error ? err.name : 'unknown'}`);
  } finally {
    client.destroy();
  }
  console.log(`pdf-upload: ${pdfs.length} PDFs and ${manifests.length} manifest(s) uploaded`);
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
