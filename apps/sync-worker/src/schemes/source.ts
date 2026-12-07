/**
 * Where the GroNext Schemes feed comes from (docs/schemes-contract.md): Sales Connect over the
 * catalogue feed's signed HTTP scheme and keys (HttpSchemesSource) or, in development and test
 * only, `schemes.json` in the catalogue fixture directory (FixtureSchemesSource). A source
 * returns parsed but UNCHECKED JSON; the sync checks it. FeedRejected for a document the contract
 * refuses (an alert); anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifySignature } from '../provisioning/signature.js';
import {
  FeedRejected,
  MAX_FEED_BYTES,
  SourceUnavailable,
  fetchSignedFeed,
  parseJson,
  readCapped,
  requestSignature,
} from '../catalogue/source.js';

export interface SchemesSource {
  /** The schemes document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
  /** The bytes of one photo of a scheme the feed names (refused: SchemePhotoRefused). */
  photo(code: string, sha256: string): Promise<Buffer>;
}

/** One photo could not be had as the contract says (not there, too large, a bad signature). */
export class SchemePhotoRefused extends Error {
  constructor(readonly reason: string) {
    super(`scheme photo refused: ${reason}`);
    this.name = 'SchemePhotoRefused';
  }
}

/** Sales Connect keeps each photo at 5 MB at most (change 14). */
export const SCHEME_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TIMEOUT_MS = 60_000;
const SHA = /^[0-9a-f]{64}$/;
const CODE = /^[A-Za-z0-9._-]{1,64}$/;

/** Reads `<dir>/schemes.json`. Development/test only. */
export class FixtureSchemesSource implements SchemesSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureSchemesSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'schemes.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }

  /** `<dir>/scheme-photos/<sha256>`. */
  async photo(code: string, sha256: string): Promise<Buffer> {
    if (!CODE.test(code) || !SHA.test(sha256)) throw new SchemePhotoRefused('bad_ref');
    const path = join(this.dir, 'scheme-photos', sha256);
    try {
      const st = await lstat(path);
      if (!st.isFile()) throw new SchemePhotoRefused('not_file');
      if (st.size > SCHEME_PHOTO_MAX_BYTES) throw new SchemePhotoRefused('too_large');
    } catch (err) {
      if (err instanceof SchemePhotoRefused) throw err;
      throw new SchemePhotoRefused('missing');
    }
    return readFile(path);
  }
}

export interface HttpSchemesSourceOptions {
  /** SCHEMES_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the schemes feed shares the catalogue feed's keys. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the schemes address. */
export class HttpSchemesSource implements SchemesSource {
  constructor(private readonly o: HttpSchemesSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }

  /**
   * The feed's own host with the contract's photo path (the feed names a path, never a host): a
   * signed GET over an empty body, and the answer's signature checked over the exact bytes, as the
   * letters' files. Redirects are errors.
   */
  async photo(code: string, sha256: string): Promise<Buffer> {
    if (!CODE.test(code) || !SHA.test(sha256)) throw new SchemePhotoRefused('bad_ref');
    const keys = this.o.keys;
    const now = this.o.now ?? Date.now;
    const u = new URL('/api/method/sales_connect.portal.scheme_photo', this.o.url);
    u.searchParams.set('v', '1');
    u.searchParams.set('scheme', code);
    u.searchParams.set('photo', sha256);
    const res = await (this.o.fetch ?? globalThis.fetch)(u.href, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/octet-stream', ...requestSignature(keys, now) },
      signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 500) throw new SourceUnavailable(res.status);
      throw new SchemePhotoRefused(`http_${res.status}`);
    }
    const body = await readCapped(
      res,
      SCHEME_PHOTO_MAX_BYTES,
      () => new SchemePhotoRefused('too_large'),
    );
    const h = (n: string): string => res.headers.get(n) ?? '';
    const verdict = verifySignature(
      {
        keyId: h('x-catalogue-key-id'),
        timestamp: h('x-catalogue-timestamp'),
        eventId: h('x-catalogue-event-id'),
        signature: h('x-catalogue-signature'),
      },
      body,
      keys,
      now(),
    );
    if (!verdict.ok) throw new SchemePhotoRefused(verdict.reason);
    return body;
  }
}
