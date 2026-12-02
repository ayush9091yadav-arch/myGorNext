/**
 * The production PdfSource (Rulings 282-287): Inkwell's S3 bucket (AWS S3 ap-south-1 in
 * production; MinIO stands in for it in development, tests and the rehearsal), read with the
 * portal's own read-only key. Layout and contract: docs/pdf-store-contract.md.
 *
 * - Static credentials from the settings only. The SDK's default chain (instance metadata,
 *   profile files, environment) is never asked.
 * - Every request is pinned to the one host, protocol and port worked out from the settings;
 *   anything else fails closed (PdfSourceRefused). No redirect is followed: S3 region redirects
 *   are off and the Node handler does not follow HTTP 3xx.
 * - Outside development/test the address the host name resolves to is checked at every connect
 *   (Ruling 295): never loopback, link-local (the metadata address), unspecified or multicast,
 *   and for AWS itself never a private range either. The checked address is the one dialled.
 * - TLS 1.2+ outside development/test (http only for a local MinIO), with an optional private CA.
 * - Connect 5 s, socket idle 20 s (the handler's socketTimeout), 30 s per call; 3 attempts
 *   (5xx, throttling, network).
 * - Bounded reads (Ruling 96): the manifest at MAX_MANIFEST_BYTES, a PDF at MAX_PDF_BYTES, each
 *   checked on Content-Length before the body is read and again while streaming.
 * - A 404 is "not there"; a 403 or any other answer is an error (Ruling 286).
 * - A source that is down is not asked again for 5 minutes (Ruling 294): the manifest's error, or
 *   an unreachable store during a PDF read, is handed straight back meanwhile, so one outage
 *   costs a sync run of many firms one wait, not one per firm.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { readFileSync } from 'node:fs';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { LookupFunction } from 'node:net';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  InvalidObjectKey,
  MAX_MANIFEST_BYTES,
  MAX_PDF_BYTES,
  ObjectTooLarge,
  parseManifest,
  type ManifestRow,
  type PdfSource,
} from './pdf-source.js';
import {
  BUCKET,
  devOrTest,
  FY,
  expectedTarget,
  forbiddenAddress,
  privateAddress,
  REGION,
  s3EndpointProblem,
  validObjectKey,
} from './s3-rules.js';

export { expectedTarget, s3EndpointProblem, validObjectKey };

export interface S3PdfSourceOptions {
  bucket: string;
  region: string;
  /** An S3-compatible origin (MinIO, on-prem); unset = AWS's regional endpoint. */
  endpoint?: string;
  /** Path-style addressing (`<endpoint>/<bucket>/<key>`), as MinIO needs. */
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  /** PEM file of a private CA for the endpoint's certificate. */
  caFile?: string;
  /** The worker's configured NODE_ENV, passed explicitly. */
  nodeEnv: string | undefined;
  /** Tests only: shorter limits. */
  limits?: Partial<S3Limits>;
  /** Tests only: the resolver behind the connect-time address check (default: dns.lookup). */
  resolver?: LookupFunction;
}

export interface S3Limits {
  connectMs: number;
  idleMs: number;
  callMs: number;
  attempts: number;
  /** A manifest read is reused this long (and revalidated by ETag after). */
  manifestReuseMs: number;
  /** After a failed manifest read or an unreachable store, nothing is asked this long. */
  failureHoldMs: number;
}

export const S3_LIMITS: S3Limits = {
  connectMs: 5_000,
  idleMs: 20_000,
  callMs: 30_000,
  attempts: 3,
  manifestReuseMs: 60_000,
  failureHoldMs: 300_000,
};

/** A request that would leave the configured endpoint (Ruling 285). */
export class PdfSourceRefused extends Error {
  constructor(message = 'request outside the configured endpoint refused') {
    super(message);
    this.name = 'PdfSourceRefused';
  }
}

/**
 * Ruling 295: a DNS answer cannot point the client at this machine, the cloud metadata service
 * or (for AWS, `strict`) the private network. Every address of the answer is checked and the
 * socket connects to that same answer, so there is no second lookup to race.
 */
export function guardedLookup(
  strict: boolean,
  resolver: LookupFunction = dnsLookup as LookupFunction,
): LookupFunction {
  return (hostname, options, callback) => {
    resolver(hostname, options, (err, address, family) => {
      if (err !== null) return callback(err, address, family);
      const all = Array.isArray(address) ? address.map((a: LookupAddress) => a.address) : [address];
      if (all.some((a) => forbiddenAddress(a) || (strict && privateAddress(a))))
        return callback(
          new PdfSourceRefused('the PDF store resolves to a forbidden address'),
          address,
          family,
        );
      callback(null, address, family);
    });
  };
}

/** An object over its cap by Content-Length or while streaming (manifest: Ruling 96). */
export class ManifestTooLarge extends Error {
  constructor() {
    super('manifest too large');
    this.name = 'ManifestTooLarge';
  }
}

interface CachedManifest {
  etag: string | undefined;
  rows: ManifestRow[];
  at: number;
}

const status = (err: unknown): number | undefined =>
  (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

/** No answer at all (network, TLS, timeout), throttling or a 5xx: the store itself is down. */
const unreachable = (err: unknown): boolean => {
  if (err instanceof ObjectTooLarge || err instanceof ManifestTooLarge) return false;
  const s = status(err);
  return s === undefined || s === 429 || s >= 500;
};

export class S3PdfSource implements PdfSource {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly limits: S3Limits;
  private readonly manifests = new Map<string, CachedManifest>();
  /** Ruling 294: the failure that stopped the source, handed back until `until`. */
  private down: { until: number; error: unknown } | undefined;

  constructor(o: S3PdfSourceOptions) {
    if (!BUCKET.test(o.bucket)) throw new Error('PDF_S3_BUCKET: not a valid bucket name');
    if (!REGION.test(o.region)) throw new Error('PDF_S3_REGION: not a region name');
    if (o.accessKeyId === '' || o.secretAccessKey === '')
      throw new Error('PDF_S3 credentials are required');
    if (o.endpoint !== undefined) {
      const p = s3EndpointProblem(o.endpoint, o.nodeEnv);
      if (p !== null) throw new Error(p);
    } else if (o.caFile !== undefined) throw new Error('PDF_S3_CA_FILE needs PDF_S3_ENDPOINT');
    this.bucket = o.bucket;
    this.limits = { ...S3_LIMITS, ...o.limits };
    const pin = expectedTarget(o);
    const ca = o.caFile === undefined ? undefined : readFileSync(o.caFile);
    // Development/test reach MinIO on loopback; everywhere else the resolved address is checked.
    const lookup = devOrTest(o.nodeEnv)
      ? undefined
      : guardedLookup(o.endpoint === undefined, o.resolver);
    this.client = new S3Client({
      region: o.region,
      ...(o.endpoint !== undefined && { endpoint: o.endpoint }),
      forcePathStyle: o.pathStyle,
      credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
      useFipsEndpoint: false,
      useDualstackEndpoint: false,
      useArnRegion: false,
      disableMultiregionAccessPoints: true,
      followRegionRedirects: false,
      maxAttempts: this.limits.attempts,
      retryMode: 'standard',
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: {
        connectionTimeout: this.limits.connectMs,
        // The idle limit is the handler's `socketTimeout`, which ends the request (also while
        // the body streams). Its `requestTimeout` only logs a warning in this SDK version.
        socketTimeout: this.limits.idleMs,
        httpsAgent: new HttpsAgent({
          keepAlive: true,
          maxSockets: 8,
          minVersion: 'TLSv1.2',
          ...(ca !== undefined && { ca }),
          ...(lookup !== undefined && { lookup }),
        }),
        httpAgent: new HttpAgent({
          keepAlive: true,
          maxSockets: 8,
          ...(lookup !== undefined && { lookup }),
        }),
      },
    });
    // Ruling 285: the last step before the wire, on every attempt. A request to any other host,
    // protocol or port (an AWS_ENDPOINT_URL* in the environment, a resolver change) never leaves.
    this.client.middlewareStack.add(
      (next) => async (args) => {
        const r = args.request as { hostname?: string; protocol?: string; port?: number };
        const port = r.port ?? (r.protocol === 'https:' ? 443 : 80);
        if (r.hostname !== pin.hostname || r.protocol !== pin.protocol || port !== pin.port)
          throw new PdfSourceRefused();
        return next(args);
      },
      { step: 'finalizeRequest', priority: 'low', name: 'mygronextPinHost' },
    );
    if (!devOrTest(o.nodeEnv) && pin.protocol !== 'https:')
      throw new Error('PDF_S3_ENDPOINT must be https');
  }

  async manifest(fy: string): Promise<ManifestRow[]> {
    if (!FY.test(fy)) throw new Error('invalid financial year');
    const now = Date.now();
    const cached = this.manifests.get(fy);
    if (cached !== undefined && now - cached.at < this.limits.manifestReuseMs)
      return [...cached.rows];
    this.held();
    const key = `manifest/${fy}/documents.csv`;
    let got: { bytes: Buffer; etag: string | undefined } | null;
    try {
      got = await this.read(key, MAX_MANIFEST_BYTES, () => new ManifestTooLarge(), cached?.etag);
    } catch (err) {
      if (status(err) === 304 && cached !== undefined) {
        cached.at = now;
        return [...cached.rows];
      }
      // Any manifest failure (key, bucket, network, TLS, size) holds the source.
      this.trip(err);
      throw err;
    }
    if (got === null) {
      this.manifests.delete(fy);
      return [];
    }
    const rows = parseManifest(got.bytes.toString('utf8'));
    this.manifests.set(fy, { etag: got.etag, rows, at: now });
    return [...rows];
  }

  async size(key: string): Promise<number | null> {
    if (!validObjectKey(key)) throw new InvalidObjectKey();
    this.held();
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(this.limits.callMs),
      });
      return r.ContentLength ?? 0;
    } catch (err) {
      if (status(err) === 404) return null;
      if (unreachable(err)) this.trip(err);
      throw err;
    }
  }

  async get(key: string): Promise<Buffer | null> {
    if (!validObjectKey(key)) throw new InvalidObjectKey();
    this.held();
    try {
      const got = await this.read(key, MAX_PDF_BYTES, () => new ObjectTooLarge());
      return got === null ? null : got.bytes;
    } catch (err) {
      if (unreachable(err)) this.trip(err);
      throw err;
    }
  }

  /** Ruling 294: while the source is held, its last failure is the answer (no request). */
  private held(): void {
    if (this.down === undefined) return;
    if (Date.now() < this.down.until) throw this.down.error;
    this.down = undefined;
  }

  private trip(error: unknown): void {
    this.down = { until: Date.now() + this.limits.failureHoldMs, error };
  }

  /** GET with a cap on Content-Length and on the streamed bytes; null on 404. */
  private async read(
    key: string,
    cap: number,
    tooLarge: () => Error,
    ifNoneMatch?: string,
  ): Promise<{ bytes: Buffer; etag: string | undefined } | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.limits.callMs);
    try {
      let r;
      try {
        r = await this.client.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: key,
            ...(ifNoneMatch !== undefined && { IfNoneMatch: ifNoneMatch }),
          }),
          { abortSignal: abort.signal },
        );
      } catch (err) {
        if (status(err) === 404) return null;
        throw err;
      }
      const body = r.Body as (AsyncIterable<Uint8Array> & { destroy?: () => void }) | undefined;
      if (r.ContentLength !== undefined && r.ContentLength > cap) {
        body?.destroy?.();
        throw tooLarge();
      }
      const chunks: Buffer[] = [];
      let total = 0;
      if (body !== undefined)
        for await (const chunk of body) {
          total += chunk.length;
          if (total > cap) {
            body.destroy?.();
            throw tooLarge();
          }
          chunks.push(Buffer.from(chunk));
        }
      if (abort.signal.aborted) throw new Error('read timed out');
      return { bytes: Buffer.concat(chunks, total), etag: r.ETag };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Closes the client's sockets (the CLI and tests). */
  destroy(): void {
    this.client.destroy();
  }
}
