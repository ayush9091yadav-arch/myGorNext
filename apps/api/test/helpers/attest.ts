import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
  X509Certificate,
} from 'node:crypto';

/**
 * Throwaway App Attest material for tests: a test root and intermediate CA, and "devices" that
 * attest keys and sign assertions exactly as an iPhone and Apple's service do. Everything is
 * generated at run time (no private key is ever committed) with a minimal DER and CBOR writer.
 */

// ---------------------------------------------------------------- DER
function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  return Buffer.from([0x82, n >> 8, n & 0xff]);
}
const tlv = (tag: number, ...content: Buffer[]): Buffer => {
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...c: Buffer[]) => tlv(0x30, ...c);
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, 'hex'));
const octets = (b: Buffer) => tlv(0x04, b);
const utcTime = (ms: number) =>
  tlv(0x17, Buffer.from(new Date(ms).toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const name = (cn: string) => seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from(cn)))));

const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));
/** basicConstraints, critical, CA = true. */
const CA_EXTENSION = seq(
  oid('551d13'),
  tlv(0x01, Buffer.from([0xff])),
  octets(seq(tlv(0x01, Buffer.from([0xff])))),
);
/** Apple's App Attest nonce extension: SEQUENCE { [1] { OCTET STRING nonce } }. */
export const nonceExtension = (nonce: Buffer) =>
  seq(oid('2a864886f763640802'), octets(seq(tlv(0xa1, octets(nonce)))));

interface CertOptions {
  subject: string;
  issuer: string;
  publicKey: KeyObject;
  signer: KeyObject;
  extensions?: Buffer[];
  notBefore: number;
  notAfter: number;
}

export function makeCertificate(o: CertOptions): Buffer {
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.concat([Buffer.from([0x01]), randomBytes(8)])),
    ECDSA_SHA256,
    name(o.issuer),
    seq(utcTime(o.notBefore), utcTime(o.notAfter)),
    name(o.subject),
    o.publicKey.export({ type: 'spki', format: 'der' }),
    ...(o.extensions?.length ? [tlv(0xa3, seq(...o.extensions))] : []),
  );
  const signature = sign('sha256', tbs, o.signer);
  return seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature));
}

// ---------------------------------------------------------------- CBOR
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}
export type CborIn =
  number | string | Buffer | CborIn[] | { [k: string]: CborIn } | Map<number, CborIn>;
export function cbor(v: CborIn): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  const entries: [number | string, CborIn][] = v instanceof Map ? [...v] : Object.entries(v);
  return Buffer.concat([
    head(5, entries.length),
    ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)]),
  ]);
}

// ---------------------------------------------------------------- App Attest
const sha256 = (...p: (Buffer | string)[]): Buffer => {
  const h = createHash('sha256');
  for (const x of p) h.update(x);
  return h.digest();
};
const p256 = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const DAY = 86_400_000;

/** A test root and intermediate that stand in for Apple's. */
export class TestAppleCa {
  readonly root = p256();
  readonly mid = p256();
  readonly rootDer: Buffer;
  readonly midDer: Buffer;
  readonly rootPem: string;

  constructor(readonly now = Date.now()) {
    this.rootDer = makeCertificate({
      subject: 'Test App Attestation Root CA',
      issuer: 'Test App Attestation Root CA',
      publicKey: this.root.publicKey,
      signer: this.root.privateKey,
      extensions: [CA_EXTENSION],
      notBefore: now - 365 * DAY,
      notAfter: now + 3650 * DAY,
    });
    this.midDer = this.intermediate();
    this.rootPem = new X509Certificate(this.rootDer).toString();
  }

  intermediate(o: { ca?: boolean; signer?: KeyObject } = {}): Buffer {
    return makeCertificate({
      subject: 'Test App Attestation CA 1',
      issuer: 'Test App Attestation Root CA',
      publicKey: this.mid.publicKey,
      signer: o.signer ?? this.root.privateKey,
      extensions: o.ca === false ? [] : [CA_EXTENSION],
      notBefore: this.now - 30 * DAY,
      notAfter: this.now + 3650 * DAY,
    });
  }
}

export interface AttestOptions {
  appId: string;
  clientDataHash: Buffer;
  env?: 'production' | 'development';
  /** Deliberate faults, one per check of the verifier. */
  signCount?: number;
  credentialId?: Buffer;
  /** Bytes after the COSE key (newer iOS may add data there). */
  afterKey?: Buffer;
  nonce?: Buffer;
  fmt?: string;
  x5c?: (leaf: Buffer) => Buffer[];
  leafSigner?: KeyObject;
  notBefore?: number;
  notAfter?: number;
}

/** One iPhone install: a P-256 key in the "Secure Enclave" with its assertion counter. */
export class TestAppleDevice {
  readonly key = p256();
  /** SHA-256 of the uncompressed public point, as DCAppAttestService names the key. */
  readonly keyIdBytes: Buffer;
  readonly keyId: string;
  counter = 0;

  constructor(private readonly ca: TestAppleCa) {
    const jwk = this.key.publicKey.export({ format: 'jwk' });
    const point = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(jwk.x ?? '', 'base64url'),
      Buffer.from(jwk.y ?? '', 'base64url'),
    ]);
    this.keyIdBytes = sha256(point);
    this.keyId = this.keyIdBytes.toString('base64');
  }

  /** What `attestKeyAsync` returns: base64 of the CBOR attestation object. */
  attest(o: AttestOptions): string {
    const jwk = this.key.publicKey.export({ format: 'jwk' });
    const cose = cbor(
      new Map<number, CborIn>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? '', 'base64url')],
        [-3, Buffer.from(jwk.y ?? '', 'base64url')],
      ]),
    );
    const credentialId = o.credentialId ?? this.keyIdBytes;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(o.signCount ?? 0);
    const idLen = Buffer.alloc(2);
    idLen.writeUInt16BE(credentialId.length);
    const authData = Buffer.concat([
      sha256(o.appId),
      Buffer.from([0x40]),
      counter,
      o.env === 'development'
        ? Buffer.from('appattestdevelop')
        : Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]),
      idLen,
      credentialId,
      cose,
      o.afterKey ?? Buffer.alloc(0),
    ]);
    const leaf = makeCertificate({
      subject: this.keyIdBytes.toString('hex'),
      issuer: 'Test App Attestation CA 1',
      publicKey: this.key.publicKey,
      signer: o.leafSigner ?? this.ca.mid.privateKey,
      extensions: [nonceExtension(o.nonce ?? sha256(authData, o.clientDataHash))],
      notBefore: o.notBefore ?? this.ca.now - DAY,
      notAfter: o.notAfter ?? this.ca.now + 3 * DAY,
    });
    return cbor({
      fmt: o.fmt ?? 'apple-appattest',
      attStmt: { x5c: o.x5c?.(leaf) ?? [leaf, this.ca.midDer], receipt: Buffer.from('receipt') },
      authData,
    }).toString('base64');
  }

  /** What `generateAssertionAsync` returns: base64 of the CBOR assertion. */
  assert(o: {
    appId: string;
    clientDataHash: Buffer;
    counter?: number;
    signer?: KeyObject;
  }): string {
    this.counter = o.counter ?? this.counter + 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const authenticatorData = Buffer.concat([sha256(o.appId), Buffer.from([0x40]), counter]);
    const signature = sign(
      'sha256',
      sha256(authenticatorData, o.clientDataHash),
      o.signer ?? this.key.privateKey,
    );
    return cbor({ signature, authenticatorData }).toString('base64');
  }
}
