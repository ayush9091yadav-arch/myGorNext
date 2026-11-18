import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const banned = /\b(localStorage|sessionStorage|indexedDB|openDatabase|caches)\b|document\.cookie/;

describe('no client-side persistence of dealer data', () => {
  it('the guard regex matches what it should (self-check)', () => {
    for (const s of [
      'localStorage.setItem(a, b)',
      'window.sessionStorage.getItem(k)',
      'indexedDB.open("x")',
      'openDatabase("x")',
      'await caches.open("v1")',
      'document.cookie = "a=b"',
    ]) {
      expect(banned.test(s)).toBe(true);
    }
    expect(banned.test("import { useState } from 'react'")).toBe(false);
  });

  it('src never references localStorage, sessionStorage, indexedDB or document.cookie', () => {
    const files = walk(join(import.meta.dirname, '../src'));
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
