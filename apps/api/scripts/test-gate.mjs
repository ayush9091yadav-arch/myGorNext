/* global process */
// `pnpm test` for the api: runs vitest, then enforces the route coverage gate
// (security design section 5) from the JSON results file, independent of any
// reporter configuration. Fail-closed: a test-name filter (-t/--testNamePattern),
// a missing/unreadable results file, a run that skipped any api test file
// (filter, shard), any skipped/pending/todo test, a missing/renamed/unpassed
// gate test, or any leak/role test that is missing, skipped or failed exits 1.
// CI runs have no skipped tests by policy. For focused local runs use `pnpm test:focus`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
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

// The static gate tests in test/route-coverage.test.ts: each must be present
// under describe('route coverage gate') with exactly this title, and pass.
const GATE_FILE = 'test/route-coverage.test.ts';
const GATE_DESCRIBE = 'route coverage gate';
const GATE_TESTS = [
  'every route has leak and role tests',
  'the public route set is pinned',
  'routes flagged public are really public',
];

const extra = process.argv.slice(2).filter((a) => a !== '--');
const nameFilters = extra.filter((a) => /^-t/.test(a) || /^--test-?name-?pattern/i.test(a));
if (nameFilters.length > 0) {
  fail(
    `  - test-name filters are not allowed in the gate run: ${nameFilters.join(' ')}\n` +
      '    use `pnpm --filter @mygronext/api test:focus -t <pattern>` for focused local runs',
  );
}

rmSync(results, { force: true });
mkdirSync(dirname(results), { recursive: true });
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

// realpath both sides so a symlinked checkout path still matches.
const real = (f) => {
  try {
    return realpathSync(f);
  } catch {
    return resolve(f);
  }
};
const expected = readdirSync(resolve(root, 'test'), { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => real(resolve(root, 'test', f)));
const ranFiles = new Set((json.testResults ?? []).map((r) => real(r.name)));
const notRun = expected.filter((f) => !ranFiles.has(f));
if (notRun.length > 0) {
  fail(
    `  - run did not include all api test files (filter/shard?); missing:\n${notRun.map((f) => `      ${f}`).join('\n')}`,
  );
}

const ran = (json.testResults ?? []).flatMap((r) =>
  (r.assertionResults ?? []).map((t) => ({
    file: real(r.name),
    describes: t.ancestorTitles ?? [],
    title: t.title,
    state: t.status,
  })),
);

const notRunTests = ran.filter((t) => t.state !== 'passed' && t.state !== 'failed');
if ((json.numPendingTests ?? 0) > 0 || (json.numTodoTests ?? 0) > 0 || notRunTests.length > 0) {
  fail(
    `  - the gate run must not skip tests (pending ${json.numPendingTests ?? 0}, todo ${json.numTodoTests ?? 0}):\n` +
      notRunTests
        .map((t) => `      ${[...t.describes, t.title].join(' > ')} (state ${t.state})`)
        .join('\n'),
  );
}

const gateFile = real(resolve(root, GATE_FILE));
const gateProblems = GATE_TESTS.filter(
  (title) =>
    !ran.some(
      (t) =>
        t.file === gateFile &&
        t.describes.length === 1 &&
        t.describes[0] === GATE_DESCRIBE &&
        t.title === title &&
        t.state === 'passed',
    ),
);
if (gateProblems.length > 0) {
  fail(
    gateProblems
      .map((t) => `  - gate test missing, renamed or not passed: ${GATE_FILE} > ${GATE_DESCRIBE} > ${t}`)
      .join('\n'),
  );
}
const problems = checkRuntimeCoverage(ROUTE_TESTS, ran);
if (problems.length > 0) fail(problems.map((p) => `  - ${p}`).join('\n'));

process.exit(run.status ?? 1);
