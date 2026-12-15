import {
  createHash,
  createPublicKey,
  verify as verifySignature,
  X509Certificate,
} from 'node:crypto';
import { type Cbor, type CborMap, decodeCbor } from './cbor.js';
import { appAttestNonce, certificateExtension } from './der.js';

/**
 * Apple App Attest, verified offline (no call to Apple), following Apple's "Validating apps
 * that connect to your server". Every numbered step of that page is one check below; a failed
 * check returns its short reason (for logs), never an exception with request data.
 */

export type AppAttestEnv = 'production' | 'development';

/** Why a proof was refused: a short fixed word for the log, never request data. */
export type AppAttestFailure =
  | 'malformed'
  | 'malformed_cbor'
  | 'malformed_shape'
  | 'malformed_authdata'
  | 'format'
  | 'chain'
  | 'nonce'
  | 'key_id'
  | 'app_id'
  | 'counter'
  | 'environment'
  | 'credential_id'
  | 'signature';

export type AttestationResult =
  | {
      ok: true;
      /** The attested key, SPKI DER (P-256). */
      publicKey: Buffer;
      env: AppAttestEnv;
      receipt: Buffer | null;
    }
  | { ok: false; reason: AppAttestFailure };

export type AssertionResult =
  { ok: true; counter: number } | { ok: false; reason: AppAttestFailure };

/** OID 1.2.840.113635.100.8.2, DER content bytes. */
const NONCE_OID = Buffer.from('2a864886f763640802', 'hex');
const AAGUID_PRODUCTION = Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]);
const AAGUID_DEVELOPMENT = Buffer.from('appattestdevelop');

const sha256 = (...parts: Buffer[]): Buffer => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

const isMap = (v: Cbor | undefined): v is CborMap => v instanceof Map;

/** Standard or URL-safe base64 to bytes; null when it is not base64. */
export function fromBase64(s: string): Buffer | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return null;
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/** The uncompressed P-256 point (0x04 || X || Y) of a certificate's key, or null for another key. */
function uncompressedPoint(cert: X509Certificate): Buffer | null {
  const jwk = cert.publicKey.export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || jwk.x === undefined || jwk.y === undefined)
    return null;
  return Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
}

const validAt = (c: X509Certificate, now: number): boolean =>
  c.validFromDate.getTime() <= now && now <= c.validToDate.getTime();

/** Step 1: leaf signed by the intermediate, the intermediate (a CA) by the pinned root, all in date. */
function chainOk(x5c: Buffer[], root: X509Certificate, now: number): X509Certificate | null {
  if (x5c.length !== 2) return null;
  let leaf: X509Certificate;
  let mid: X509Certificate;
  try {
    leaf = new X509Certificate(x5c[0] as Buffer);
    mid = new X509Certificate(x5c[1] as Buffer);
  } catch {
    return null;
  }
  const ok =
    mid.ca &&
    mid.checkIssued(root) &&
    mid.verify(root.publicKey) &&
    leaf.checkIssued(mid) &&
    leaf.verify(mid.publicKey) &&
    validAt(root, now) &&
    validAt(mid, now) &&
    validAt(leaf, now);
  return ok ? leaf : null;
}

export interface AttestationInput {
  /** The CBOR attestation object from DCAppAttestService.attestKey. */
  attestation: Buffer;
  /** The key identifier the app sent (raw bytes: SHA-256 of the public key). */
  keyId: Buffer;
  /** SHA-256 of the client data the app attested (our binding string). */
  clientDataHash: Buffer;
  /** `<Team ID>.<bundle id>`. */
  appId: string;
  /** `production` refuses a key attested in the development environment. */
  env: AppAttestEnv;
  /** PEM of the root the chain must end in (Apple App Attestation Root CA). */
  rootPem: string;
  now: number;
}

export function verifyAttestation(i: AttestationInput): AttestationResult {
  const bad = (reason: AppAttestFailure): AttestationResult => ({ ok: false, reason });
  let x5c: Buffer[];
  let authData: Buffer;
  let receipt: Buffer | null = null;
  try {
    const obj = decodeCbor(i.attestation);
    if (!isMap(obj)) return bad('malformed_shape');
    if (obj.get('fmt') !== 'apple-appattest') return bad('format');
    const stmt = obj.get('attStmt');
    const chain = isMap(stmt) ? stmt.get('x5c') : undefined;
    const ad = obj.get('authData');
    if (!Array.isArray(chain) || !chain.every((c) => Buffer.isBuffer(c)) || !Buffer.isBuffer(ad))
      return bad('malformed_shape');
    x5c = chain;
    authData = ad;
    const r = isMap(stmt) ? stmt.get('receipt') : undefined;
    if (Buffer.isBuffer(r)) receipt = r;
  } catch {
    return bad('malformed_cbor');
  }
  // 1. the certificate chain, up to the pinned Apple root
  const leaf = chainOk(x5c, new X509Certificate(i.rootPem), i.now);
  if (leaf === null) return bad('chain');
  // 2-3. nonce = SHA-256(authData || clientDataHash) is the leaf's 1.2.840.113635.100.8.2
  try {
    const ext = certificateExtension(leaf.raw, NONCE_OID);
    if (ext === null || !appAttestNonce(ext).equals(sha256(authData, i.clientDataHash)))
      return bad('nonce');
  } catch {
    return bad('nonce');
  }
  // 4. the key identifier is the SHA-256 of the leaf's public key
  const point = uncompressedPoint(leaf);
  if (point === null || !sha256(point).equals(i.keyId)) return bad('key_id');
  // authData: rpIdHash(32) flags(1) signCount(4) aaguid(16) credIdLen(2) credId COSE-key
  if (authData.length < 55) return bad('malformed_authdata');
  // 5. the app: SHA-256 of "<Team ID>.<bundle id>"
  if (!authData.subarray(0, 32).equals(sha256(Buffer.from(i.appId, 'utf8')))) return bad('app_id');
  // 6. a new key has signed nothing yet
  if (authData.readUInt32BE(33) !== 0) return bad('counter');
  // 7. the environment the key was attested in
  const aaguid = authData.subarray(37, 53);
  const env: AppAttestEnv | null = aaguid.equals(AAGUID_PRODUCTION)
    ? 'production'
    : aaguid.equals(AAGUID_DEVELOPMENT)
      ? 'development'
      : null;
  if (env === null || (i.env === 'production' && env !== 'production')) return bad('environment');
  // 8. the credential id is the key identifier
  const idLen = authData.readUInt16BE(53);
  if (55 + idLen > authData.length || !authData.subarray(55, 55 + idLen).equals(i.keyId))
    return bad('credential_id');
  // What follows the credential id (the COSE copy of the key, and on newer iOS possibly more) is
  // not read: the key comes from the leaf certificate, and the whole of authData is already bound
  // by the nonce Apple signed in step 2, so a stricter parse here adds no security. Ruling 533,
  // 15-12-2026: the strict "one CBOR item, nothing after it" rule refused a real iPhone.
  return {
    ok: true,
    publicKey: leaf.publicKey.export({ type: 'spki', format: 'der' }),
    env,
    receipt,
  };
}

export interface AssertionInput {
  /** The CBOR assertion from DCAppAttestService.generateAssertion. */
  assertion: Buffer;
  clientDataHash: Buffer;
  /** The key stored at attestation, SPKI DER. */
  publicKey: Buffer;
  /** The counter stored with the key; the assertion's must be higher. */
  storedCounter: number;
  appId: string;
}

export function verifyAssertion(i: AssertionInput): AssertionResult {
  const bad = (reason: AppAttestFailure): AssertionResult => ({ ok: false, reason });
  let signature: Buffer;
  let authData: Buffer;
  try {
    const obj = decodeCbor(i.assertion);
    const sig = isMap(obj) ? obj.get('signature') : undefined;
    const ad = isMap(obj) ? obj.get('authenticatorData') : undefined;
    if (!Buffer.isBuffer(sig) || !Buffer.isBuffer(ad) || ad.length < 37) return bad('malformed');
    signature = sig;
    authData = ad;
  } catch {
    return bad('malformed');
  }
  // 1-3. the signature over nonce = SHA-256(authenticatorData || clientDataHash)
  let signed = false;
  try {
    signed = verifySignature(
      'sha256',
      sha256(authData, i.clientDataHash),
      createPublicKey({ key: i.publicKey, format: 'der', type: 'spki' }),
      signature,
    );
  } catch {
    signed = false;
  }
  if (!signed) return bad('signature');
  // 4. the app
  if (!authData.subarray(0, 32).equals(sha256(Buffer.from(i.appId, 'utf8')))) return bad('app_id');
  // 5. the counter only goes up (a replayed or cloned assertion does not)
  const counter = authData.readUInt32BE(33);
  if (counter <= i.storedCounter) return bad('counter');
  return { ok: true, counter };
}
