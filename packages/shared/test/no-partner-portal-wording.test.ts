import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The owner's naming rule: whatever a user sees says "myGroNext", never "partner portal".
 * Scans the source of every app and shared package with comments taken out, so a string, JSX
 * text, an error message, a notice or an e-mail that says "partner portal" fails here. Code
 * identifiers (PORTAL_ORIGIN, x-portal-csrf, portal_api) are not words in a sentence and pass.
 */
const ROOT = join(import.meta.dirname, '..', '..', '..');
const DIRS = [
  'apps/web/src',
  'apps/web/index.html',
  'apps/mobile/src',
  'apps/mobile/app.config.ts',
  'apps/api/src',
  'apps/sync-worker/src',
  'packages/shared/src',
  'packages/ui/src',
];
const EXT = /\.(tsx?|html)$/;

function files(p: string): string[] {
  const s = statSync(p, { throwIfNoEntry: false });
  if (!s) return [];
  if (s.isFile()) return EXT.test(p) ? [p] : [];
  return readdirSync(p).flatMap((n) => (n === 'node_modules' ? [] : files(join(p, n))));
}

/** Block and line comments out (a `//` inside a string such as a URL is kept). */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');
}

describe('naming: myGroNext, never "partner portal"', () => {
  it('no user-visible text in the apps or packages says "partner portal"', () => {
    const hits: string[] = [];
    for (const d of DIRS)
      for (const f of files(join(ROOT, d))) {
        const lines = code(readFileSync(f, 'utf8')).split('\n');
        lines.forEach((l, i) => {
          if (/partner[\s-]+portal/i.test(l))
            hits.push(`${relative(ROOT, f)}:${i + 1}: ${l.trim()}`);
        });
      }
    expect(hits).toEqual([]);
  });

  it('the scan sees the sources (not an empty pass)', () => {
    expect(files(join(ROOT, 'apps/web/src')).length).toBeGreaterThan(20);
    expect(files(join(ROOT, 'apps/mobile/src')).length).toBeGreaterThan(20);
  });
});
