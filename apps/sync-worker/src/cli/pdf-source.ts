/**
 * Document PDF source checks (Ruling 291). Prints counts and yes/no only: never a card code,
 * GSTIN, document number, key or secret from the store.
 *
 *   node dist/cli/pdf-source.js check [--fy 2026-27]
 *     Inside the running worker (its own settings): reads the financial year's manifest
 *     (default: the current one, IST), HEADs one uploaded PDF, and asks for a PDF that cannot
 *     exist: it must answer "not there" (404), which on AWS needs s3:ListBucket (Ruling 296).
 *     Exit 0 = the source works.
 *
 *   node dist/cli/pdf-source.js match <file.pdf> <document number> <GSTIN> [--show-text]
 *     On any machine, for one PDF file: which part of the in-file check (Rulings 75, 96) passes.
 *     For the pre-pilot check of real Crystal PDFs; the file and the values stay on that machine.
 *     --show-text prints the first 1,500 characters pdfjs reads (to see the label wording).
 *     Exit 0 = the file would be published for that number and GSTIN.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { gstinOrNull } from '../account/build.js';
import { pdfMatches, pdfText, numberNearLabel } from '../account/pdf-check.js';
import { pdfSourceFor } from '../account/pdf-source-config.js';
import { financialYear, MAX_PDF_BYTES, type PdfSource } from '../account/pdf-source.js';

type Out = (line: string) => void;

const errorName = (err: unknown): string => {
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  const name = err instanceof Error ? err.name || err.constructor.name : 'unknown';
  return status === undefined ? name : `${name} (HTTP ${status})`;
};

/** The current financial year in India (UTC+05:30). */
export function currentFy(now: Date): string {
  return financialYear(new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10));
}

export async function checkSource(source: PdfSource, fy: string, out: Out): Promise<number> {
  let rows;
  try {
    rows = await source.manifest(fy);
  } catch (err) {
    out(`pdf source FAILED: the manifest of ${fy} could not be read: ${errorName(err)}`);
    return 1;
  }
  const uploaded = rows.filter((r) => r.status === 'uploaded' && r.s3Key !== null);
  out(`manifest ${fy}: ${rows.length} rows, ${uploaded.length} uploaded`);
  // Ruling 296: a PDF that is not there must read as "not there", or every document Inkwell has
  // not uploaded yet would look like a broken key. On AWS that takes s3:ListBucket on the bucket.
  try {
    if ((await source.size(`invoices/${fy}/not-there.pdf`)) !== null) {
      out('pdf source FAILED: a PDF that cannot exist was found');
      return 1;
    }
  } catch (err) {
    out(
      `pdf source FAILED: a missing PDF is refused instead of "not there" (the key needs s3:ListBucket on the bucket): ${errorName(err)}`,
    );
    return 1;
  }
  const first = uploaded[0];
  if (first?.s3Key == null) {
    out(`pdf source ok: reachable, but ${fy} has no uploaded PDF yet`);
    return 0;
  }
  try {
    const size = await source.size(first.s3Key);
    if (size === null) {
      out('pdf source FAILED: an uploaded PDF listed in the manifest is not in the store');
      return 1;
    }
    out(`pdf source ok: one uploaded PDF read (${Math.ceil(size / 1024)} KB)`);
    return 0;
  } catch (err) {
    out(`pdf source FAILED: an uploaded PDF could not be read: ${errorName(err)}`);
    return 1;
  }
}

export async function matchFile(
  bytes: Buffer,
  number: string,
  gstinRaw: string,
  out: Out,
  showText = false,
): Promise<number> {
  const gstin = gstinOrNull(gstinRaw);
  const checks: [string, boolean][] = [
    ['size at most 5 MB', bytes.length > 0 && bytes.length <= MAX_PDF_BYTES],
    ['starts with %PDF-', bytes.subarray(0, 5).toString('latin1') === '%PDF-'],
    ['the GSTIN given is GSTIN-shaped', gstin !== null],
  ];
  let text = '';
  try {
    text = await pdfText(bytes);
    checks.push([`text read (${text.length} characters, 50 pages and 10 s at most)`, text !== '']);
  } catch (err) {
    checks.push([`text read (${errorName(err)})`, false]);
  }
  checks.push([
    'the number stands whole within 40 characters after a document label',
    numberNearLabel(text, number),
  ]);
  const g = (gstin ?? '').toUpperCase();
  checks.push([
    'the GSTIN stands whole in the text',
    g !== '' && new RegExp(`(?<![\\p{L}\\p{N}])${g}(?![\\p{L}\\p{N}])`, 'iu').test(text),
  ]);
  for (const [what, ok] of checks) out(`${ok ? 'yes' : 'NO '}  ${what}`);
  const all = checks.every(([, ok]) => ok) && (await pdfMatches(bytes, { number, gstin: g }));
  if (showText) out(`--- text (first 1500 characters) ---\n${text.slice(0, 1500)}`);
  out(all ? 'MATCH: this file would be published' : 'NO MATCH: this file would stay unpublished');
  return all ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { fy: { type: 'string' }, 'show-text': { type: 'boolean' } },
  });
  const [command, ...rest] = positionals;
  const out: Out = (l) => console.log(l);
  if (command === 'check' && rest.length === 0) {
    const config = loadConfig(process.env);
    const source = pdfSourceFor(config);
    if (source === undefined) {
      out('pdf source FAILED: PDF_SOURCE is off (documents read "PDF not available yet")');
      return 1;
    }
    const fy = values.fy ?? currentFy(new Date());
    if (!/^\d{4}-\d{2}$/.test(fy)) return usage();
    try {
      return await checkSource(source, fy, out);
    } finally {
      (source as { destroy?: () => void }).destroy?.();
    }
  }
  if (command === 'match' && rest.length === 3) {
    const [file = '', number = '', gstin = ''] = rest;
    return matchFile(await readFile(file), number, gstin, out, values['show-text'] === true);
  }
  return usage();
}

function usage(): number {
  console.error(
    'usage: pdf-source.js check [--fy YYYY-YY] | match <file.pdf> <number> <gstin> [--show-text]',
  );
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(`pdf-source: ${err instanceof Error ? err.message : 'failed'}`);
      process.exitCode = 1;
    },
  );
