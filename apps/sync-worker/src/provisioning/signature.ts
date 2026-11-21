import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_SKEW_MS = 300_000;
const MIN_KEY_BYTES = 32;

export interface SignatureHeaders {
  keyId: string;
  timestamp: string;
  eventId: string;
  signature: string;
}

export type SignatureVerdict =
  { ok: true; keyId: string } | { ok: false; reason: 'unknown_key' | 'stale' | 'bad_signature' };

function mac(
  key: Buffer,
  keyId: string,
  timestamp: string,
  eventId: string,
  rawBody: Buffer,
): Buffer {
  return createHmac('sha256', key)
    .update(`${keyId}\n${timestamp}\n${eventId}\n`)
    .update(rawBody)
    .digest();
}

/** base64 HMAC-SHA256 over `keyId\ntimestamp\neventId\nrawBody` (the sender's side; tests and dev-seed). */
export function sign(
  key: Buffer,
  keyId: string,
  timestamp: string,
  eventId: string,
  rawBody: Buffer,
): string {
  return mac(key, keyId, timestamp, eventId, rawBody).toString('base64');
}

/** Checks key id, freshness (±300 s, Unix seconds) and the signature, in constant time. */
export function verifySignature(
  h: SignatureHeaders,
  rawBody: Buffer,
  keys: Map<string, Buffer>,
  nowMs: number,
): SignatureVerdict {
  const key = keys.get(h.keyId);
  if (key === undefined) return { ok: false, reason: 'unknown_key' };
  if (!/^\d{1,12}$/.test(h.timestamp) || Math.abs(nowMs - Number(h.timestamp) * 1000) > MAX_SKEW_MS)
    return { ok: false, reason: 'stale' };
  const want = mac(key, h.keyId, h.timestamp, h.eventId, rawBody);
  const got = /^[A-Za-z0-9+/]{43}=$/.test(h.signature) ? Buffer.from(h.signature, 'base64') : null;
  if (got === null || got.length !== want.length || !timingSafeEqual(got, want))
    return { ok: false, reason: 'bad_signature' };
  return { ok: true, keyId: h.keyId };
}

/**
 * `keyId:base64,keyId:base64` -> Map. At most two keys (rotation), each at least 32 bytes.
 * Errors name the setting (`label`) and the key id, never the key. The catalogue feed
 * (CATALOGUE_KEYS) uses the same format.
 */
export function parseKeys(spec: string, label = 'PROVISIONING_KEYS'): Map<string, Buffer> {
  const keys = new Map<string, Buffer>();
  for (const part of spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const i = part.indexOf(':');
    const id = i > 0 ? part.slice(0, i) : '';
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(id)) throw new Error(`${label}: each entry is keyId:base64`);
    const key = Buffer.from(part.slice(i + 1), 'base64');
    if (key.length < MIN_KEY_BYTES)
      throw new Error(`${label}: key ${id} must be at least ${MIN_KEY_BYTES} bytes`);
    if (keys.has(id)) throw new Error(`${label}: key id ${id} appears twice`);
    keys.set(id, key);
  }
  if (keys.size > 2) throw new Error(`${label}: at most two keys (one rotation)`);
  return keys;
}
