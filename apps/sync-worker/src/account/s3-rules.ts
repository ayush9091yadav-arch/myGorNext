/**
 * The S3 PDF source's settings rules (Rulings 284-286), without the SDK, so the config check
 * (config.ts, check-config) can use them cheaply. s3-pdf-source.ts applies them again.
 */
import { isIP } from 'node:net';

export const devOrTest = (nodeEnv: string | undefined): boolean =>
  nodeEnv === 'development' || nodeEnv === 'test';

/** A bucket name that works virtual-hosted over TLS: a lower-case DNS label, no dots. */
export const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
/** An AWS region name, e.g. ap-south-1 (MinIO accepts any; ours use us-east-1). */
export const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;
export const FY = /^\d{4}-\d{2}$/;

/** Ruling 286: `[A-Za-z0-9._-]` segments joined by '/', no '.' or '..' segment, <= 512 chars. */
export function validObjectKey(key: string): boolean {
  if (key.length === 0 || key.length > 512) return false;
  return key.split('/').every((s) => SEGMENT.test(s) && s !== '.' && s !== '..');
}

/** True for an address no PDF store may have (loopback, link-local/metadata, unspecified...). */
export function forbiddenAddress(host: string): boolean {
  const h = host
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  const v = isIP(h);
  if (v === 4) {
    const [a = 0, b = 0] = h.split('.').map(Number);
    return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
  }
  if (v === 6)
    return (
      h === '::' ||
      h === '::1' ||
      /^fe[89ab]/.test(h) ||
      /^ff/.test(h) ||
      h.startsWith('::ffff:') ||
      h === 'fd00:ec2::254'
    );
  return false;
}

/** A private or shared range (RFC 1918, RFC 6598, IPv6 unique local): never where AWS S3 is. */
export function privateAddress(address: string): boolean {
  const h = address.toLowerCase();
  const v = isIP(h);
  if (v === 4) {
    const [a = 0, b = 0] = h.split('.').map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  return v === 6 && /^f[cd]/.test(h);
}

/**
 * Ruling 284: why PDF_S3_ENDPOINT is refused, or null. An origin only; outside development/test
 * https and no loopback, link-local, unspecified or multicast address nor a placeholder host.
 */
export function s3EndpointProblem(raw: string, nodeEnv: string | undefined): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'PDF_S3_ENDPOINT: not a URL';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    return 'PDF_S3_ENDPOINT: must be an https:// origin';
  if (u.username !== '' || u.password !== '') return 'PDF_S3_ENDPOINT: must not carry credentials';
  if (
    (u.pathname !== '/' && u.pathname !== '') ||
    u.search !== '' ||
    u.hash !== '' ||
    /[?#]/.test(raw)
  )
    return 'PDF_S3_ENDPOINT: an origin only (no path, query or fragment)';
  if (!devOrTest(nodeEnv)) {
    if (u.protocol !== 'https:') return 'PDF_S3_ENDPOINT must be https';
    if (forbiddenAddress(u.hostname))
      return 'PDF_S3_ENDPOINT: a loopback, link-local or unspecified address';
    if (/\.invalid$/i.test(u.hostname) || /(^|\.)example\./i.test(u.hostname))
      return 'PDF_S3_ENDPOINT is a placeholder host';
  }
  return null;
}

export interface Pin {
  hostname: string;
  protocol: 'https:' | 'http:';
  port: number;
}

/** The only host, protocol and port a request may go to (Ruling 285). */
export function expectedTarget(o: {
  bucket: string;
  region: string;
  endpoint?: string;
  pathStyle: boolean;
}): Pin {
  if (o.endpoint === undefined) {
    const host = `s3.${o.region}.amazonaws.com`;
    return { hostname: o.pathStyle ? host : `${o.bucket}.${host}`, protocol: 'https:', port: 443 };
  }
  const u = new URL(o.endpoint);
  const protocol = u.protocol === 'http:' ? 'http:' : 'https:';
  const port = u.port === '' ? (protocol === 'https:' ? 443 : 80) : Number(u.port);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return { hostname: o.pathStyle ? host : `${o.bucket}.${host}`, protocol, port };
}
