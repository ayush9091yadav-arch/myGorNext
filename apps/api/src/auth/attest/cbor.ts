/**
 * A small, strict CBOR reader for App Attest objects (RFC 8949): unsigned and negative
 * integers, byte and text strings, arrays, maps with text or integer keys, false/true/null.
 * Definite lengths only; anything else (tags, floats, indefinite lengths, deep nesting, a length
 * past the end) throws. Our own, so every accepted shape is visible and tested.
 */
export type Cbor = number | string | boolean | null | Buffer | Cbor[] | CborMap;
export type CborMap = Map<string | number, Cbor>;

const MAX_DEPTH = 6;
const MAX_ITEMS = 64;

export class CborError extends Error {}

/** The first CBOR item of `buf` from `offset`, and the offset just after it. */
export function decodeCborFirst(buf: Buffer, offset = 0): { value: Cbor; end: number } {
  return read(buf, offset, 0);
}

/** One CBOR item that fills `buf` exactly. */
export function decodeCbor(buf: Buffer): Cbor {
  const { value, end } = read(buf, 0, 0);
  if (end !== buf.length) throw new CborError('trailing bytes');
  return value;
}

function read(buf: Buffer, at: number, depth: number): { value: Cbor; end: number } {
  if (depth > MAX_DEPTH) throw new CborError('too deep');
  if (at >= buf.length) throw new CborError('truncated');
  const first = buf[at] as number;
  const major = first >> 5;
  const info = first & 0x1f;
  let pos = at + 1;
  let arg: number;
  if (info < 24) arg = info;
  else if (info === 24 || info === 25 || info === 26) {
    const size = info === 24 ? 1 : info === 25 ? 2 : 4;
    if (pos + size > buf.length) throw new CborError('truncated');
    arg = buf.readUIntBE(pos, size);
    pos += size;
  } else if (info === 27) {
    if (pos + 8 > buf.length) throw new CborError('truncated');
    const big = buf.readBigUInt64BE(pos);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new CborError('integer too large');
    arg = Number(big);
    pos += 8;
  } else throw new CborError('unsupported length');

  switch (major) {
    case 0:
      return { value: arg, end: pos };
    case 1:
      return { value: -1 - arg, end: pos };
    case 2:
    case 3: {
      if (pos + arg > buf.length) throw new CborError('truncated');
      const bytes = buf.subarray(pos, pos + arg);
      return { value: major === 2 ? Buffer.from(bytes) : bytes.toString('utf8'), end: pos + arg };
    }
    case 4: {
      if (arg > MAX_ITEMS) throw new CborError('too many items');
      const out: Cbor[] = [];
      for (let i = 0; i < arg; i++) {
        const item = read(buf, pos, depth + 1);
        out.push(item.value);
        pos = item.end;
      }
      return { value: out, end: pos };
    }
    case 5: {
      if (arg > MAX_ITEMS) throw new CborError('too many items');
      const out: CborMap = new Map();
      for (let i = 0; i < arg; i++) {
        const k = read(buf, pos, depth + 1);
        if (typeof k.value !== 'string' && typeof k.value !== 'number')
          throw new CborError('unsupported map key');
        if (out.has(k.value)) throw new CborError('duplicate map key');
        const v = read(buf, k.end, depth + 1);
        out.set(k.value, v.value);
        pos = v.end;
      }
      return { value: out, end: pos };
    }
    case 7:
      if (first === 0xf4) return { value: false, end: pos };
      if (first === 0xf5) return { value: true, end: pos };
      if (first === 0xf6) return { value: null, end: pos };
      throw new CborError('unsupported simple value');
    default:
      throw new CborError('unsupported type');
  }
}
