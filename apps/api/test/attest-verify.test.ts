import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APPLE_APP_ATTEST_ROOT_PEM } from '../src/auth/attest/apple-root.js';
import {
  type AttestationInput,
  fromBase64,
  verifyAssertion,
  verifyAttestation,
} from '../src/auth/attest/app-attest.js';
import { CborError, decodeCbor, decodeCborFirst } from '../src/auth/attest/cbor.js';
import { appAttestNonce, certificateExtension } from '../src/auth/attest/der.js';
import {
  cbor,
  makeCertificate,
  nonceExtension,
  TestAppleCa,
  TestAppleDevice,
} from './helpers/attest.js';

// Ruling 533: App Attest verified offline. No test calls Apple or Google.

const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest();
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/attest/${name}.json`, import.meta.url), 'utf8')) as {
    attestation: string;
    keyId: string;
    challenge: string;
  };

describe('CBOR reader (strict, only what App Attest uses)', () => {
  it('reads integers, strings, bytes, arrays and maps', () => {
    const v = decodeCbor(cbor({ a: 1, b: [Buffer.from('xy'), 'z', 300, 70000], c: -7 }));
    expect(v).toEqual(
      new Map<string, unknown>([
        ['a', 1],
        ['b', [Buffer.from('xy'), 'z', 300, 70000]],
        ['c', -7],
      ]),
    );
    expect(decodeCbor(Buffer.from([0xf5]))).toBe(true);
    expect(decodeCbor(Buffer.from([0xf6]))).toBeNull();
  });
  it('decodeCborFirst reports where the item ends', () => {
    const one = cbor({ k: 1 });
    expect(decodeCborFirst(Buffer.concat([one, Buffer.from([1, 2])])).end).toBe(one.length);
  });
  it.each([
    ['trailing bytes', Buffer.from([0x01, 0x02])],
    ['truncated string', Buffer.from([0x45, 0x01])],
    ['truncated head', Buffer.from([0x19, 0x01])],
    ['indefinite length', Buffer.from([0x5f, 0x41, 0x00, 0xff])],
    ['a tag', Buffer.from([0xc0, 0x01])],
    ['a float', Buffer.from([0xf9, 0x00, 0x00])],
    ['a map key that is bytes', Buffer.from([0xa1, 0x41, 0x00, 0x01])],
    ['a duplicate key', Buffer.from([0xa2, 0x01, 0x01, 0x01, 0x02])],
    ['a huge array', Buffer.from([0x98, 0xff])],
    ['empty', Buffer.alloc(0)],
    ['nesting too deep', Buffer.from([0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x01])],
  ])('refuses %s', (_n, bytes) => {
    expect(() => decodeCbor(bytes)).toThrow(CborError);
  });
});

describe('certificate extension reader', () => {
  it('finds the nonce extension and reads the nonce; null when the certificate has none', () => {
    const k = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const base = {
      subject: 's',
      issuer: 's',
      publicKey: k.publicKey,
      signer: k.privateKey,
      notBefore: Date.now() - 1000,
      notAfter: Date.now() + 86_400_000,
    };
    const nonce = sha256('n');
    const oid = Buffer.from('2a864886f763640802', 'hex');
    const withExt = makeCertificate({ ...base, extensions: [nonceExtension(nonce)] });
    const ext = certificateExtension(withExt, oid);
    expect(ext).not.toBeNull();
    expect(appAttestNonce(ext as Buffer)).toEqual(nonce);
    expect(certificateExtension(makeCertificate(base), oid)).toBeNull();
    expect(() => certificateExtension(Buffer.from('nonsense'), oid)).toThrow();
    expect(() => appAttestNonce(Buffer.from([0x04, 0x01, 0x00]))).toThrow();
  });
});

describe('Apple App Attest: real attestation objects issued by Apple', () => {
  const APP = 'V8H6LQ9448.io.uebelacker.AppAttestExample';
  // the leaf certificates are valid from 06-02-2024
  const NOW = Date.parse('2024-02-08T00:00:00Z');
  const input = (name: string, over: Partial<AttestationInput> = {}): AttestationInput => {
    const f = fixture(name);
    return {
      attestation: Buffer.from(f.attestation, 'base64'),
      keyId: Buffer.from(f.keyId, 'base64'),
      clientDataHash: sha256(Buffer.from(f.challenge, 'base64')),
      appId: APP,
      env: 'production',
      rootPem: APPLE_APP_ATTEST_ROOT_PEM,
      now: NOW,
      ...over,
    };
  };

  it('a production attestation passes against the pinned Apple root', () => {
    const r = verifyAttestation(input('apple-attestation-production'));
    expect(r).toMatchObject({ ok: true, env: 'production' });
    if (r.ok) {
      expect(r.publicKey.length).toBe(91); // P-256 SPKI
      expect(r.receipt?.length).toBeGreaterThan(100);
    }
  });
  it('a development attestation is refused in production and accepted in development', () => {
    expect(verifyAttestation(input('apple-attestation-development'))).toEqual({
      ok: false,
      reason: 'environment',
    });
    expect(
      verifyAttestation(input('apple-attestation-development', { env: 'development' })),
    ).toMatchObject({ ok: true, env: 'development' });
  });
  it.each([
    ['another app (Team ID or bundle)', { appId: 'ABCDE12345.in.gronext.my' }, 'app_id'],
    ['another client data (number or challenge)', { clientDataHash: sha256('other') }, 'nonce'],
    ['another key id', { keyId: sha256('other') }, 'key_id'],
    ['a certificate that has expired', { now: Date.parse('2030-01-01T00:00:00Z') }, 'chain'],
    ['a certificate not yet valid', { now: Date.parse('2020-06-01T00:00:00Z') }, 'chain'],
    ['a root that is not Apple’s', { rootPem: new TestAppleCa().rootPem }, 'chain'],
  ] as const)('refuses %s', (_n, over, reason) => {
    expect(verifyAttestation(input('apple-attestation-production', over))).toEqual({
      ok: false,
      reason,
    });
  });
});

describe('Apple App Attest: generated cases, one per check', () => {
  const APP = 'ABCDE12345.in.gronext.my';
  const ca = new TestAppleCa();
  const hash = sha256('mygronext-otp-v1|c|9825000000');
  const run = (make: (d: TestAppleDevice) => string, over: Partial<AttestationInput> = {}) => {
    const d = new TestAppleDevice(ca);
    return verifyAttestation({
      attestation: Buffer.from(make(d), 'base64'),
      keyId: d.keyIdBytes,
      clientDataHash: hash,
      appId: APP,
      env: 'production',
      rootPem: ca.rootPem,
      now: ca.now,
      ...over,
    });
  };
  const base = { appId: APP, clientDataHash: hash };
  const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  it('a well-formed attestation passes and gives the key, the environment and the receipt', () => {
    const r = run((d) => d.attest(base));
    expect(r).toMatchObject({ ok: true, env: 'production' });
    if (r.ok) expect(r.receipt).toEqual(Buffer.from('receipt'));
  });
  it.each([
    ['a format that is not apple-appattest', { fmt: 'packed' }, 'format'],
    ['a counter that is not 0', { signCount: 1 }, 'counter'],
    ['a credential id that is not the key id', { credentialId: sha256('x') }, 'credential_id'],
    ['a nonce that does not match', { nonce: sha256('x') }, 'nonce'],
    ['a development key in production', { env: 'development' as const }, 'environment'],
    ['a leaf signed by someone else', { leafSigner: stranger.privateKey }, 'chain'],
    ['a chain of one certificate', { x5c: (leaf: Buffer) => [leaf] }, 'chain'],
    [
      'a chain of three certificates',
      { x5c: (leaf: Buffer) => [leaf, ca.midDer, ca.rootDer] },
      'chain',
    ],
    [
      'an intermediate that is not a CA',
      { x5c: (leaf: Buffer) => [leaf, ca.intermediate({ ca: false })] },
      'chain',
    ],
    [
      'an intermediate not signed by the root',
      { x5c: (leaf: Buffer) => [leaf, ca.intermediate({ signer: stranger.privateKey })] },
      'chain',
    ],
    [
      'a leaf that has expired',
      { notBefore: ca.now - 10 * 86_400_000, notAfter: ca.now - 86_400_000 },
      'chain',
    ],
    [
      'certificates that are not certificates',
      { x5c: () => [Buffer.from('a'), Buffer.from('b')] },
      'chain',
    ],
  ])('refuses %s', (_n, fault, reason) => {
    expect(run((d) => d.attest({ ...base, ...fault }))).toEqual({ ok: false, reason });
  });
  it('refuses the attestation of another app, another number, another key', () => {
    expect(run((d) => d.attest(base), { appId: 'ABCDE12345.in.gronext.other' })).toEqual({
      ok: false,
      reason: 'app_id',
    });
    expect(
      run((d) => d.attest(base), { clientDataHash: sha256('mygronext-otp-v1|c|9825000001') }),
    ).toEqual({ ok: false, reason: 'nonce' });
    expect(run((d) => d.attest(base), { keyId: sha256('k') })).toEqual({
      ok: false,
      reason: 'key_id',
    });
  });
  it('accepts data after the key in authData (bound by the nonce; a real iPhone sent it 15-12)', () => {
    const extensions = cbor({ x: 1 });
    expect(run((d) => d.attest({ ...base, afterKey: extensions }))).toMatchObject({ ok: true });
    expect(run((d) => d.attest({ ...base, afterKey: Buffer.from([0xff, 0x00]) }))).toMatchObject({
      ok: true,
    });
  });
  it('names the malformed part', () => {
    expect(run(() => Buffer.from('hello').toString('base64'))).toEqual({
      ok: false,
      reason: 'malformed_cbor',
    });
    expect(run(() => cbor([1, 2]).toString('base64'))).toEqual({
      ok: false,
      reason: 'malformed_shape',
    });
  });
  it('refuses garbage without throwing', () => {
    for (const junk of [
      Buffer.alloc(0),
      Buffer.from('hello'),
      cbor([1, 2]),
      cbor({ fmt: 'apple-appattest' }),
      cbor({ fmt: 'apple-appattest', attStmt: { x5c: ['a'] }, authData: 'x' }),
    ])
      expect(run(() => junk.toString('base64')).ok).toBe(false);
  });

  describe('assertions', () => {
    const d = new TestAppleDevice(ca);
    const att = verifyAttestation({
      attestation: Buffer.from(d.attest(base), 'base64'),
      keyId: d.keyIdBytes,
      clientDataHash: hash,
      appId: APP,
      env: 'production',
      rootPem: ca.rootPem,
      now: ca.now,
    });
    if (!att.ok) throw new Error('setup');
    const check = (assertion: string, over: Partial<Parameters<typeof verifyAssertion>[0]> = {}) =>
      verifyAssertion({
        assertion: Buffer.from(assertion, 'base64'),
        clientDataHash: hash,
        publicKey: att.publicKey,
        storedCounter: 0,
        appId: APP,
        ...over,
      });

    it('a signed assertion with a higher counter passes and gives the new counter', () => {
      expect(check(d.assert({ ...base, counter: 1 }))).toEqual({ ok: true, counter: 1 });
      expect(check(d.assert({ ...base, counter: 9 }), { storedCounter: 8 })).toEqual({
        ok: true,
        counter: 9,
      });
    });
    it('refuses a counter that did not go up (a replay or a cloned key)', () => {
      expect(check(d.assert({ ...base, counter: 5 }), { storedCounter: 5 })).toEqual({
        ok: false,
        reason: 'counter',
      });
      expect(check(d.assert({ ...base, counter: 4 }), { storedCounter: 5 })).toEqual({
        ok: false,
        reason: 'counter',
      });
    });
    it('refuses another number or challenge, another key, another app, and garbage', () => {
      const a = d.assert({ ...base, counter: 2 });
      expect(check(a, { clientDataHash: sha256('other') })).toEqual({
        ok: false,
        reason: 'signature',
      });
      expect(check(d.assert({ ...base, counter: 3, signer: stranger.privateKey }))).toEqual({
        ok: false,
        reason: 'signature',
      });
      expect(check(d.assert({ appId: 'X.other', clientDataHash: hash, counter: 4 }))).toEqual({
        ok: false,
        reason: 'app_id',
      });
      expect(check(a, { publicKey: Buffer.from('not a key') })).toEqual({
        ok: false,
        reason: 'signature',
      });
      expect(check(Buffer.from('junk').toString('base64'))).toEqual({
        ok: false,
        reason: 'malformed',
      });
      expect(
        check(
          cbor({ signature: Buffer.alloc(8), authenticatorData: Buffer.alloc(10) }).toString(
            'base64',
          ),
        ),
      ).toEqual({ ok: false, reason: 'malformed' });
    });
  });

  it('fromBase64 reads standard and URL-safe base64 and refuses anything else', () => {
    expect(fromBase64('-_8=')).toEqual(Buffer.from([0xfb, 0xff]));
    expect(fromBase64('+/8=')).toEqual(Buffer.from([0xfb, 0xff]));
    expect(fromBase64('a b')).toBeNull();
  });
});
