/* global process */
// `pnpm test` for the api: runs vitest, then enforces the route coverage gate
// (security design section 5) from the JSON results file, independent of any
// reporter configuration. Fail-closed: a missing/unreadable results file, a run
// that skipped any api test file (filter, shard, -t), or any leak/role test that
// is missing, skipped or failed exits 1. For focused local runs use `pnpm test:focus`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTE_TESTS } from '../test/route-registry.ts';
import { checkRuntimeCoverage } from '../test/runtime-coverage.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const results = resolve(root, '.test-results/gate.json');
const fail = (msg) => {
  process.stderr.write(`\nROUTE COVERAGE GATE FAILED (security design section 5):\n${msg}\n`);
  process.exit(1);
};

rmSync(results, { force: true });
mkdirSync(dirname(results), { recursive: true });
const extra = process.argv.slice(2).filter((a) => a !== '--');
const run = spawnSync(
  'pnpm',
  [
    'exec',
    'vitest',
    'run',
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${results}`,
    ...extra,
  ],
  { cwd: root, stdio: 'inherit' },
);

if (!existsSync(results)) fail('  - no results file was written (was the json reporter removed?)');
let json;
try {
  json = JSON.parse(readFileSync(results, 'utf8'));
} catch (e) {
  fail(`  - results file is not valid JSON: ${e.message}`);
}

const expected = readdirSync(resolve(root, 'test'), { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => resolve(root, 'test', f));
const ranFiles = new Set((json.testResults ?? []).map((r) => r.name));
const notRun = expected.filter((f) => !ranFiles.has(f));
if (notRun.length > 0) {
  fail(
    `  - run did not include all api test files (filter/shard?); missing:\n${notRun.map((f) => `      ${f}`).join('\n')}`,
  );
}

const ran = (json.testResults ?? []).flatMap((r) =>
  (r.assertionResults ?? []).map((t) => ({
    describes: t.ancestorTitles ?? [],
    title: t.title,
    state: t.status,
  })),
);
const problems = checkRuntimeCoverage(ROUTE_TESTS, ran);
if (problems.length > 0) fail(problems.map((p) => `  - ${p}`).join('\n'));

process.exit(run.status ?? 1);
