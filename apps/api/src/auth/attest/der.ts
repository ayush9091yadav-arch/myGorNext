/** One DER element: its tag, and where its content starts and ends in the buffer. */
interface Tlv {
  tag: number;
  start: number;
  end: number;
}

/** Reads the DER element at `at` (single-byte tags, definite lengths); throws when malformed. */
function tlv(buf: Buffer, at: number, limit: number): Tlv {
  if (at + 2 > limit) throw new Error('der: truncated');
  const tag = buf[at] as number;
  if ((tag & 0x1f) === 0x1f) throw new Error('der: long tag');
  let len = buf[at + 1] as number;
  let start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 3 || start + n > limit) throw new Error('der: bad length');
    len = buf.readUIntBE(start, n);
    start += n;
  }
  if (start + len > limit) throw new Error('der: truncated');
  return { tag, start, end: start + len };
}

function children(buf: Buffer, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  for (let at = parent.start; at < parent.end;) {
    const t = tlv(buf, at, parent.end);
    out.push(t);
    at = t.end;
  }
  return out;
}

/**
 * The value (extnValue's content) of the X.509 v3 extension with this DER-encoded OID, or null
 * when the certificate does not carry it. node's X509Certificate exposes no custom extensions.
 */
export function certificateExtension(certDer: Buffer, oidDer: Buffer): Buffer | null {
  const cert = tlv(certDer, 0, certDer.length);
  const tbs = children(certDer, cert)[0];
  if (cert.tag !== 0x30 || tbs?.tag !== 0x30) throw new Error('der: not a certificate');
  const wrapper = children(certDer, tbs).find((c) => c.tag === 0xa3);
  if (wrapper === undefined) return null;
  const list = children(certDer, wrapper)[0];
  if (list?.tag !== 0x30) throw new Error('der: bad extensions');
  for (const ext of children(certDer, list)) {
    const parts = children(certDer, ext);
    const oid = parts[0];
    const value = parts[parts.length - 1];
    if (oid?.tag !== 0x06 || value?.tag !== 0x04) throw new Error('der: bad extension');
    if (certDer.subarray(oid.start, oid.end).equals(oidDer))
      return Buffer.from(certDer.subarray(value.start, value.end));
  }
  return null;
}

/**
 * Apple's App Attest nonce extension (1.2.840.113635.100.8.2) holds
 * `SEQUENCE { [1] EXPLICIT OCTET STRING nonce }`; returns the nonce.
 */
export function appAttestNonce(extValue: Buffer): Buffer {
  const seq = tlv(extValue, 0, extValue.length);
  const tagged = children(extValue, seq)[0];
  if (seq.tag !== 0x30 || seq.end !== extValue.length || tagged?.tag !== 0xa1)
    throw new Error('der: bad nonce extension');
  const octets = children(extValue, tagged)[0];
  if (octets?.tag !== 0x04) throw new Error('der: bad nonce extension');
  return Buffer.from(extValue.subarray(octets.start, octets.end));
}
