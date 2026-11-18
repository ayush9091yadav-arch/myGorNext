import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const banned =
  /async-storage|expo-secure-store|react-native-mmkv|\b(AsyncStorage|SecureStore|MMKV)\b|\b(localStorage|sessionStorage|indexedDB|openDatabase)\b|expo-sqlite|expo-file-system/;

describe('no on-device persistence of partner data', () => {
  it('the guard regex matches what it should (self-check)', () => {
    for (const s of [
      "import AsyncStorage from '@react-native-async-storage/async-storage'",
      "import * as SecureStore from 'expo-secure-store'",
      "import { MMKV } from 'react-native-mmkv'",
      'localStorage.setItem(a, b)',
    ]) {
      expect(banned.test(s)).toBe(true);
    }
    expect(banned.test("import { View } from 'react-native'")).toBe(false);
  });

  // Ruling 43: tokens only, and only through this one file.
  const TOKEN_STORE = join('src', 'auth', 'token-store.ts');

  it('SecureStore is imported only by token-store.ts', () => {
    const src = join(import.meta.dirname, '../src');
    const files = walk(src);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files
      .filter((f) => !f.endsWith(TOKEN_STORE))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    const store = readFileSync(join(import.meta.dirname, '..', TOKEN_STORE), 'utf8');
    // The one exception may use SecureStore, and nothing else on the list.
    expect(store.replace(/expo-secure-store|\bSecureStore\b/g, '')).not.toMatch(banned);
  });
});
