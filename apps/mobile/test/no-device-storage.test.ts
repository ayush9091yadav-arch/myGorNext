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

  it('src never references device storage', () => {
    const files = walk(join(import.meta.dirname, '../src'));
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
