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
  // Ruling 135: the PDF cache folder, and only through this one file.
  const PDF_CACHE = join('src', 'account', 'pdf.ts');
  // Ruling 396: the encrypted offline copies, and only through this one file.
  const OFFLINE_DISK = join('src', 'offline', 'disk.ts');

  it('SecureStore is imported only by token-store.ts', () => {
    const src = join(import.meta.dirname, '../src');
    const files = walk(src);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files
      .filter((f) => ![TOKEN_STORE, PDF_CACHE, OFFLINE_DISK].some((x) => f.endsWith(x)))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    const store = readFileSync(join(import.meta.dirname, '..', TOKEN_STORE), 'utf8');
    // The one exception may use SecureStore, and nothing else on the list.
    expect(store.replace(/expo-secure-store|\bSecureStore\b/g, '')).not.toMatch(banned);
  });
});

describe('the PDF cache (Ruling 135)', () => {
  it('pdf.ts uses expo-file-system for the cache pdf folder only, and nothing else on the list', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/account/pdf.ts'), 'utf8');
    expect(src).toMatch(/new Directory\(Paths\.cache, 'pdf'\)/);
    expect(src).not.toMatch(/Paths\.document|documentDirectory|Paths\.bundle/);
    expect(src.replace(/expo-file-system/g, '')).not.toMatch(banned);
  });
});

describe('the offline copies (Ruling 396)', () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, '../src', p), 'utf8');

  it('disk.ts writes one file in the private document folder, only what the vault encrypts', () => {
    const src = read('offline/disk.ts');
    expect(src).toMatch(/new Directory\(Paths\.document, 'offline'\)/);
    expect(src).toMatch(/new File\(folder\(\), 'cache\.bin'\)/);
    expect(src).not.toMatch(/Paths\.cache|documentDirectory|Paths\.bundle|SecureStore/);
    // The only writer is the vault (createVault); its file writes take encrypt()'s bytes.
    expect(src).toMatch(/createVault\(/);
    expect(read('offline/vault.ts')).toMatch(
      /d\.file\.write\(encrypt\(hexToBytes\(hex\), ownerOf\(sid\), plain, d\.random\(NONCE\)\)\)/,
    );
    expect(src.replace(/expo-file-system/g, '')).not.toMatch(banned);
  });

  it('the key lives in the Keychain / Keystore through token-store.ts, this device only', () => {
    const src = read('auth/token-store.ts');
    expect(src).toMatch(/OFFLINE_KEY = 'ock'/);
    expect(src).toMatch(/keychainAccessible: SecureStore\.WHEN_UNLOCKED_THIS_DEVICE_ONLY/);
    expect(read('offline/disk.ts')).toMatch(/get: tokenStore\.getOfflineKey/);
  });

  it('only App.tsx attaches the file to the cache', () => {
    const src = join(import.meta.dirname, '../src');
    const users = walk(src).filter((f) =>
      /from '\.\.?\/(offline\/)?disk'/.test(readFileSync(f, 'utf8')),
    );
    expect(users.map((f) => f.slice(src.length + 1))).toEqual(['App.tsx']);
  });
});

describe('sharing (Ruling 219)', () => {
  it('only pdf.ts imports expo-sharing, and the app asks for no storage permission', () => {
    const src = join(import.meta.dirname, '../src');
    const users = walk(src).filter((f) => /expo-sharing/.test(readFileSync(f, 'utf8')));
    expect(users.map((f) => f.slice(src.length + 1))).toEqual([join('account', 'pdf.ts')]);
    const cfg = readFileSync(join(import.meta.dirname, '../app.config.ts'), 'utf8');
    expect(cfg).not.toMatch(/permissions:\s*\[/);
    expect(cfg).toMatch(/blockedPermissions/);
  });
});
