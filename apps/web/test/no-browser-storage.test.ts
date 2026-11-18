import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

describe('no client-side persistence of dealer data', () => {
  it('src never references localStorage, sessionStorage, indexedDB or document.cookie', () => {
    const banned =
      /\b(localStorage|sessionStorage|indexedDB|openDatabase|caches)\b|document\.cookie/;
    const offenders = walk(join(import.meta.dirname, '../src')).filter((f) =>
      banned.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
