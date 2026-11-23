import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { CacheEntry, CacheStorage } from '@mygronext/shared';

/**
 * Ruling 396: the phone's saved copies, encrypted. One file in the app's private files holds
 * every saved read (the catalogue and the account's money reads alike) as AES-256-GCM:
 *
 *   [1 byte version][12 bytes nonce][ciphertext + 16 bytes tag]
 *
 * - The key is 32 random bytes, made on this phone and held only in the Keychain / Keystore
 *   (through token-store.ts, this-device-only); it never touches the file system.
 * - The additional data binds the file to the session that wrote it (a hash of the bearer): a
 *   file written for another session, firm or person does not open, and is wiped.
 * - Wiping removes the file and the key. Nothing is ever written in plain text.
 *
 * The file system, the key store and the random source are passed in, so this is tested in node.
 */

const VERSION = 1;
const NONCE = 12;

export interface VaultFile {
  read(): Promise<Uint8Array | null>;
  write(bytes: Uint8Array): Promise<void>;
  remove(): Promise<void>;
}

export interface VaultKey {
  get(): Promise<string | null>;
  set(hex: string): Promise<void>;
  clear(): Promise<void>;
}

export interface VaultDeps {
  file: VaultFile;
  key: VaultKey;
  /** The signed-in session's bearer, or null (signed out: nothing is read or written). */
  session(): Promise<string | null>;
  random(n: number): Uint8Array;
}

/** The session's tag: never the bearer itself. */
export const ownerOf = (sid: string): string => bytesToHex(sha256(utf8ToBytes(`owner:${sid}`)));

const aad = (owner: string) => utf8ToBytes(`mygronext-offline-v${VERSION}|${owner}`);

export function encrypt(key: Uint8Array, owner: string, plain: Uint8Array, nonce: Uint8Array) {
  const ct = gcm(key, nonce, aad(owner)).encrypt(plain);
  const out = new Uint8Array(1 + NONCE + ct.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(ct, 1 + NONCE);
  return out;
}

/** The plain bytes, or null when the file is not ours (another session, a wrong key, tampered). */
export function decrypt(key: Uint8Array, owner: string, file: Uint8Array): Uint8Array | null {
  if (file.length < 1 + NONCE + 16 || file[0] !== VERSION) return null;
  try {
    return gcm(key, file.subarray(1, 1 + NONCE), aad(owner)).decrypt(file.subarray(1 + NONCE));
  } catch {
    return null;
  }
}

export function createVault(d: VaultDeps): CacheStorage {
  const wipe = async () => {
    await d.file.remove().catch(() => undefined);
    await d.key.clear().catch(() => undefined);
  };
  return {
    async load() {
      const sid = await d.session();
      if (sid === null) return null;
      const [hex, file] = await Promise.all([d.key.get(), d.file.read()]);
      if (file === null) return null;
      const plain = hex === null ? null : decrypt(hexToBytes(hex), ownerOf(sid), file);
      if (plain === null) {
        // Not this session's file, or its key is gone: it can never be read; remove it.
        await wipe();
        return null;
      }
      try {
        return JSON.parse(utf8Decode(plain)) as Record<string, CacheEntry>;
      } catch {
        await wipe();
        return null;
      }
    },
    async save(entries) {
      const sid = await d.session();
      if (sid === null) return;
      let hex = await d.key.get();
      if (hex === null) {
        hex = bytesToHex(d.random(32));
        await d.key.set(hex);
      }
      const plain = utf8ToBytes(JSON.stringify(entries));
      await d.file.write(encrypt(hexToBytes(hex), ownerOf(sid), plain, d.random(NONCE)));
    },
    wipe,
  };
}

/**
 * Secure random bytes: the platform's `crypto.getRandomValues` when present, else the native
 * UUID v4 of expo-modules-core (`globalThis.expo.uuidv4`: Java's SecureRandom on Android,
 * the system CSPRNG on iOS; 122 random bits each), several of them hashed together.
 * Never a non-secure generator: with no secure source it throws, and nothing is saved.
 */
export function secureRandom(n: number): Uint8Array {
  const g = globalThis as {
    crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array };
    expo?: { uuidv4?: () => string };
  };
  if (typeof g.crypto?.getRandomValues === 'function')
    return g.crypto.getRandomValues(new Uint8Array(n));
  const uuid = g.expo?.uuidv4;
  if (typeof uuid !== 'function') throw new Error('no secure random source');
  const out = new Uint8Array(n);
  for (let at = 0, block = 0; at < n; block += 1) {
    // Three UUIDs (366 random bits) per 32-byte block.
    const seed = utf8ToBytes(`${block}|${uuid()}|${uuid()}|${uuid()}`);
    const h = sha256(seed);
    out.set(h.subarray(0, Math.min(32, n - at)), at);
    at += 32;
  }
  return out;
}

/** UTF-8 by hand: Hermes has no TextDecoder on every version the app supports. */
export function utf8ToBytes(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo < 0xe000) {
        c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function utf8Decode(b: Uint8Array): string {
  let s = '';
  const chunk: number[] = [];
  const flush = () => {
    s += String.fromCharCode(...chunk);
    chunk.length = 0;
  };
  for (let i = 0; i < b.length;) {
    const x = b[i++] ?? 0;
    let c: number;
    if (x < 0x80) c = x;
    else if (x < 0xe0) c = ((x & 31) << 6) | ((b[i++] ?? 0) & 63);
    else if (x < 0xf0) c = ((x & 15) << 12) | (((b[i++] ?? 0) & 63) << 6) | ((b[i++] ?? 0) & 63);
    else
      c =
        ((x & 7) << 18) |
        (((b[i++] ?? 0) & 63) << 12) |
        (((b[i++] ?? 0) & 63) << 6) |
        ((b[i++] ?? 0) & 63);
    if (c >= 0x10000) {
      c -= 0x10000;
      chunk.push(0xd800 + (c >> 10), 0xdc00 + (c & 1023));
    } else chunk.push(c);
    if (chunk.length >= 8192) flush();
  }
  flush();
  return s;
}
