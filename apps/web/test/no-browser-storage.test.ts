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

  // Ruling 433 (review point 23, owner): the one exception: the product list's Grid | List
  // choice, one key holding "grid" or "list", no dealer data.
  const VIEW_PREF = join(import.meta.dirname, '../src/catalogue/viewPref.ts');

  it('src never references localStorage, sessionStorage, indexedDB or document.cookie', () => {
    const files = walk(join(import.meta.dirname, '../src'));
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((f) => f !== VIEW_PREF && banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the one exception stores only the list view under one key, in try/catch', () => {
    const src = readFileSync(VIEW_PREF, 'utf8');
    expect(src).not.toMatch(/sessionStorage|indexedDB|openDatabase|caches|document\.cookie/);
    const uses = src.match(/localStorage\.\w+\([^)]*\)/g) ?? [];
    expect(uses).toEqual(['localStorage.getItem(VIEW_KEY)', 'localStorage.setItem(VIEW_KEY, v)']);
    expect(src).toMatch(/export const VIEW_KEY = 'mygronext\.listView';/);
    expect(src).toMatch(/export type ListView = 'grid' \| 'list';/);
    expect(src.match(/try \{/g)).toHaveLength(2);
  });
});
