#!/usr/bin/env node
// Docs check: every environment variable the code reads must appear (in backticks) in
// docs/reference/configuration.md. Sources scanned:
//   - apps/api/src/config.ts and apps/sync-worker/src/config.ts: the keys of the `Env` zod object
//   - apps/mobile/app.config.ts: the names passed to v('NAME')
//   - apps/web: VITE_* names and process.env['NAME'] in the Vite config
// Run: node scripts/check-env-docs.mjs   (from the repo root; no dependencies)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

/** Keys of `const Env = z.object({ ... });` written at two-space indent. */
function zodKeys(file) {
  const text = read(file);
  const start = text.indexOf('const Env = z.object({');
  if (start < 0) throw new Error(`${file}: no "const Env = z.object({" found`);
  const end = text.indexOf('\n});', start);
  const body = text.slice(start, end);
  return [...body.matchAll(/^ {2}([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1]);
}

const sources = {
  'apps/api/src/config.ts': zodKeys('apps/api/src/config.ts'),
  'apps/sync-worker/src/config.ts': zodKeys('apps/sync-worker/src/config.ts'),
  'apps/mobile/app.config.ts': [
    ...read('apps/mobile/app.config.ts').matchAll(/\bv\('([A-Z][A-Z0-9_]*)'\)/g),
  ].map((m) => m[1]),
  'apps/web': [
    ...new Set([
      ...[...read('apps/web/vite.config.ts').matchAll(/process\.env\['([A-Z][A-Z0-9_]*)'\]/g)].map(
        (m) => m[1],
      ),
      ...[...read('apps/web/Dockerfile').matchAll(/^ARG (VITE_[A-Z0-9_]+)/gm)].map((m) => m[1]),
    ]),
  ],
};

const doc = read('docs/reference/configuration.md');
const documented = new Set([...doc.matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)].map((m) => m[1]));

let missing = 0;
let total = 0;
for (const [file, keys] of Object.entries(sources)) {
  if (keys.length === 0) {
    console.error(`check-env-docs: found no variables in ${file}; the scanner needs updating`);
    process.exit(1);
  }
  for (const k of keys) {
    total += 1;
    if (!documented.has(k)) {
      missing += 1;
      console.error(`MISSING in docs/reference/configuration.md: ${k} (read in ${file})`);
    }
  }
}
if (missing > 0) {
  console.error(
    `\n${missing} variable(s) are not documented. Add them to docs/reference/configuration.md.`,
  );
  process.exit(1);
}
console.log(`check-env-docs: all ${total} variables are documented.`);
