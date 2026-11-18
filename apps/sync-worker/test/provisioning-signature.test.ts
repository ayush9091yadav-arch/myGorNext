import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseKeys, sign, verifySignature } from '../src/provisioning/signature.js';

const K1 = Buffer.alloc(32, 1);
const K2 = Buffer.alloc(32, 2);
const NOW = 1_795_000_000_000;
const TS = String(NOW / 1000);
const EVENT = '11111111-1111-4111-8111-111111111111';
const BODY = Buffer.from('{"personRef":"PU-00001","seq":1,"type":"user.logout_all"}');

const headers = (keyId: string, key: Buffer, over: Partial<Record<string, string>> = {}) => ({
  keyId,
  timestamp: TS,
  eventId: EVENT,
  signature: sign(key, keyId, TS, EVENT, BODY),
  ...over,
});

describe('verifySignature', () => {
  const keys = new Map([['k1', K1]]);

  it('valid', () => {
    expect(verifySignature(headers('k1', K1), BODY, keys, NOW)).toEqual({ ok: true, keyId: 'k1' });
    // Within ±300 s either way.
    expect(verifySignature(headers('k1', K1), BODY, keys, NOW + 300_000).ok).toBe(true);
    expect(verifySignature(headers('k1', K1), BODY, keys, NOW - 300_000).ok).toBe(true);
  });

  it('wrong key id', () => {
    expect(verifySignature(headers('k9', K1), BODY, keys, NOW)).toEqual({
      ok: false,
      reason: 'unknown_key',
    });
    // The right id with the wrong key is a bad signature.
    expect(verifySignature(headers('k1', K2), BODY, keys, NOW)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('tampered body', () => {
    const tampered = Buffer.from(BODY.toString().replace('"seq":1', '"seq":2'));
    expect(verifySignature(headers('k1', K1), tampered, keys, NOW)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    // Every signed part counts: event id and timestamp too.
    const h = headers('k1', K1);
    expect(verifySignature({ ...h, eventId: EVENT.replace('1', '2') }, BODY, keys, NOW).ok).toBe(
      false,
    );
    expect(verifySignature({ ...h, timestamp: String(Number(TS) + 1) }, BODY, keys, NOW).ok).toBe(
      false,
    );
    expect(verifySignature({ ...h, signature: 'not base64 at all' }, BODY, keys, NOW).ok).toBe(
      false,
    );
    expect(verifySignature({ ...h, signature: '' }, BODY, keys, NOW).ok).toBe(false);
  });

  it('timestamp 301 s old', () => {
    expect(verifySignature(headers('k1', K1), BODY, keys, NOW + 301_000)).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(verifySignature(headers('k1', K1), BODY, keys, NOW - 301_000)).toEqual({
      ok: false,
      reason: 'stale',
    });
    // Unix seconds only: milliseconds or an ISO time is not fresh.
    for (const ts of [String(NOW), '2026-11-18T00:00:00Z', '', '1795000000.5'])
      expect(verifySignature(headers('k1', K1, { timestamp: ts }), BODY, keys, NOW).ok, ts).toBe(
        false,
      );
  });

  it('second key during rotation', () => {
    const both = new Map([
      ['k1', K1],
      ['k2', K2],
    ]);
    expect(verifySignature(headers('k1', K1), BODY, both, NOW)).toEqual({ ok: true, keyId: 'k1' });
    expect(verifySignature(headers('k2', K2), BODY, both, NOW)).toEqual({ ok: true, keyId: 'k2' });
    expect(verifySignature(headers('k2', K1), BODY, both, NOW).ok).toBe(false);
  });
});

describe('golden vector shared with Sales Connect (docs/provisioning-contract.md)', () => {
  const doc = readFileSync(
    new URL('../../../docs/provisioning-contract.md', import.meta.url),
    'utf8',
  );
  const field = (name: string): string => {
    const m = new RegExp(`^- ${name}: \`([^\`]*)\``, 'm').exec(doc);
    if (m?.[1] === undefined) throw new Error(`golden vector field missing: ${name}`);
    return m[1];
  };

  it('the documented vector signs and verifies', () => {
    const key = Buffer.from(field('Key \\(base64\\)'), 'base64');
    expect(key).toEqual(Buffer.from([...Array(32).keys()]));
    const body = Buffer.from(field('Body'));
    expect(body.toString()).toBe('{"personRef":"PU-00001","seq":7,"type":"user.logout_all"}');
    const keyId = field('Key id');
    const ts = field('Timestamp');
    const eventId = field('Event id');
    const expected = field('Signature');
    expect(expected).toBe('+hXr0IhC7qcjBy0dAauZDcAjyn1an+JTraDWZbgGDac=');
    expect(sign(key, keyId, ts, eventId, body)).toBe(expected);
    expect(
      verifySignature(
        { keyId, timestamp: ts, eventId, signature: expected },
        body,
        new Map([[keyId, key]]),
        Number(ts) * 1000,
      ),
    ).toEqual({ ok: true, keyId });
  });
});

describe('parseKeys', () => {
  const b64 = (b: Buffer) => b.toString('base64');

  it('reads keyId:base64 pairs, two during rotation', () => {
    const keys = parseKeys(`k1:${b64(K1)}, k2:${b64(K2)}`);
    expect([...keys.keys()]).toEqual(['k1', 'k2']);
    expect(keys.get('k2')).toEqual(K2);
    expect(parseKeys('').size).toBe(0);
  });

  it('refuses a short key, a third key or a repeated id, without echoing the key', () => {
    const short = b64(Buffer.alloc(31, 7));
    expect(() => parseKeys(`k1:${short}`)).toThrow(/32 bytes/);
    try {
      parseKeys(`k1:${short}`);
    } catch (e) {
      expect(String(e)).not.toContain(short);
    }
    expect(() => parseKeys(`a:${b64(K1)},b:${b64(K2)},c:${b64(K1)}`)).toThrow(/two/);
    expect(() => parseKeys(`a:${b64(K1)},a:${b64(K2)}`)).toThrow(/twice/);
    expect(() => parseKeys('nokey')).toThrow();
  });
});
