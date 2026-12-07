/**
 * Where the SC-2 catalogue feed and its photos come from (docs/catalogue-contract.md): Sales
 * Connect over signed HTTP (HttpCatalogueSource, unused until SC-2 exists) or, in development
 * and test only, a fixture directory (FixtureCatalogueSource).
 *
 * A source returns the feed as parsed but UNCHECKED JSON: the sync runs the stock-key walk and
 * the strict schema on it. A source throws FeedRejected for a document the contract refuses
 * (bad signature, too large, not JSON); the sync turns that into a `catalogue_feed_rejected`
 * alert. Any other error (network down, a timeout, an HTTP 5xx) just fails the run, with no
 * alert; the old catalogue stays.
 * Errors never carry a key, a signature or a feed value.
 */
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sign, verifySignature } from '../provisioning/signature.js';

/** Contract: the feed document is at most 20 MB, a photo at most 10 MB (decision 105). */
export const MAX_FEED_BYTES = 20 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const FEED_TIMEOUT_MS = 60_000;
const PHOTO_TIMEOUT_MS = 20_000;

/** The photo host a fixture feed names (its photos are files, not URLs). */
export const FIXTURE_PHOTO_HOST = 'local';

export interface CatalogueSource {
  /** The hosts this source accepts as the feed's `photoHost` (lower case). */
  readonly photoHosts: readonly string[];
  /** The feed document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
  /** The bytes of one photo named by the feed (a URL, or a fixture-relative path). */
  photo(ref: string): Promise<Buffer>;
}

export type FeedRejectReason =
  | 'unknown_key'
  | 'stale'
  | 'bad_signature'
  | 'too_large'
  | 'not_json'
  | 'http_status'
  | 'event_mismatch';

/** The feed document itself is refused by the contract; the run is rejected whole. */
export class FeedRejected extends Error {
  constructor(readonly reason: FeedRejectReason) {
    super(`catalogue feed rejected: ${reason}`);
    this.name = 'FeedRejected';
  }
}

/** One photo is refused (wrong host, too large, not found); the item is shown without it. */
export class PhotoRefused extends Error {
  constructor(readonly reason: string) {
    super(`catalogue photo refused: ${reason}`);
    this.name = 'PhotoRefused';
  }
}

export function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    throw new FeedRejected('not_json');
  }
}

/** A fixture photo ref: a relative path of plain segments, never `..`, never absolute. */
const FIXTURE_REF =
  /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/;

/**
 * Reads `<dir>/feed.json`; photo refs are relative paths under `<dir>/photos/`. A ref that is
 * absolute, has a `..` segment, or resolves (through a symlink too) outside `photos/` is
 * refused. Development/test only.
 */
export class FixtureCatalogueSource implements CatalogueSource {
  readonly photoHosts = [FIXTURE_PHOTO_HOST];
  private readonly photosDir: string;

  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureCatalogueSource is allowed only in development or test');
    this.photosDir = resolve(dir, 'photos');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'feed.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }

  async photo(ref: string): Promise<Buffer> {
    if (!FIXTURE_REF.test(ref) || ref.split('/').some((s) => s === '.' || s === '..'))
      throw new PhotoRefused('bad_ref');
    const path = resolve(this.photosDir, ref);
    if (!inside(this.photosDir, path)) throw new PhotoRefused('outside');
    let real: string;
    try {
      real = await realpath(path);
    } catch {
      throw new PhotoRefused('missing');
    }
    // A symlink inside photos/ must not lead out of it.
    if (!inside(await realpath(this.photosDir), real)) throw new PhotoRefused('outside');
    const st = await lstat(real);
    if (!st.isFile()) throw new PhotoRefused('not_file');
    if (st.size > MAX_PHOTO_BYTES) throw new PhotoRefused('too_large');
    return readFile(real);
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}

export interface HttpCatalogueSourceOptions {
  /** The SC-2 endpoint (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: key id -> key (at most two during a rotation). */
  keys: Map<string, Buffer>;
  /** CATALOGUE_PHOTO_HOSTS: the only hosts photo URLs may name (lower-case host names). */
  photoHosts: string[];
  fetch?: typeof fetch;
  now?: () => number;
}

/** A transient HTTP failure (5xx): the run fails without an alert and the next tick retries. */
export class SourceUnavailable extends Error {
  constructor(readonly status: number) {
    super(`catalogue source unavailable: HTTP ${status}`);
    this.name = 'SourceUnavailable';
  }
}

/**
 * Pulls the feed with a signed GET (the request carries X-Catalogue-* headers over an empty
 * body, the same HMAC scheme and keys, so SC-2 can authenticate the worker) and verifies the
 * response signature over the exact bytes received (contract: X-Catalogue-* headers, the
 * provisioning HMAC scheme). Redirects are
 * errors, so neither the feed nor a photo can be bounced to another host (SSRF); a photo URL
 * must be https, carry no credentials or port, and name an allow-listed host.
 */
export class HttpCatalogueSource implements CatalogueSource {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly hosts: Set<string>;
  readonly photoHosts: readonly string[];

  constructor(private readonly o: HttpCatalogueSourceOptions) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.now = o.now ?? Date.now;
    this.photoHosts = o.photoHosts.map((h) => h.toLowerCase());
    this.hosts = new Set(this.photoHosts);
  }

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.fetch,
      now: this.now,
    });
  }

  async photo(ref: string): Promise<Buffer> {
    let u: URL;
    try {
      u = new URL(ref);
    } catch {
      throw new PhotoRefused('bad_url');
    }
    if (u.protocol !== 'https:') throw new PhotoRefused('not_https');
    if (u.username !== '' || u.password !== '' || u.port !== '') throw new PhotoRefused('bad_url');
    if (!this.hosts.has(u.hostname.toLowerCase())) throw new PhotoRefused('foreign_host');
    const res = await this.fetch(u.href, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      // 5xx: transient (the sync keeps the stored photo); anything else: refused.
      if (res.status >= 500) throw new SourceUnavailable(res.status);
      throw new PhotoRefused('http_status');
    }
    return readCapped(res, MAX_PHOTO_BYTES, () => new PhotoRefused('too_large'));
  }
}

/** X-Catalogue-* request headers: signed with the first configured key over an empty body. */
export function requestSignature(
  keys: Map<string, Buffer>,
  now: () => number,
): Record<string, string> {
  const [keyId, key] = [...keys][0] ?? [];
  if (keyId === undefined || key === undefined) return {};
  const timestamp = String(Math.floor(now() / 1000));
  const eventId = randomUUID();
  return {
    'x-catalogue-key-id': keyId,
    'x-catalogue-timestamp': timestamp,
    'x-catalogue-event-id': eventId,
    'x-catalogue-signature': sign(key, keyId, timestamp, eventId, Buffer.alloc(0)),
  };
}

/**
 * FEED_REQUIRE_EVENT_ECHO=true (integration M4): a signed feed or letter-file answer must carry
 * the event id of its request, else `event_mismatch`. Off until Sales Connect echoes it. Read at
 * call time so a test can switch it; compose must pass the variable to switch it on.
 */
export function requireEventEcho(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['FEED_REQUIRE_EVENT_ECHO'] === 'true';
}

/** The answer's event id is the request's (always true while the switch is off). */
export function eventIdMatches(request: Record<string, string>, answerEventId: string): boolean {
  return (
    !requireEventEcho() ||
    (answerEventId !== '' && answerEventId === request['x-catalogue-event-id'])
  );
}

export interface SignedFeedRequest {
  url: string;
  keys: Map<string, Buffer>;
  fetch: typeof fetch;
  now: () => number;
}

/**
 * One SC-2 document (the catalogue feed, or the offers feed of plan 7, which shares the scheme
 * and keys): a signed GET, no redirects, a 20 MB cap, and the response signature verified over
 * the exact bytes received. Returns the parsed, unchecked JSON. FeedRejected for a document the
 * contract refuses; SourceUnavailable for a 5xx; network errors as they come.
 */
export async function fetchSignedFeed(o: SignedFeedRequest): Promise<unknown> {
  const signed = requestSignature(o.keys, o.now);
  const res = await o.fetch(o.url, {
    method: 'GET',
    redirect: 'error',
    headers: { accept: 'application/json', ...signed },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 500) throw new SourceUnavailable(res.status);
    throw new FeedRejected('http_status');
  }
  const body = await readCapped(res, MAX_FEED_BYTES, () => new FeedRejected('too_large'));
  const h = (name: string): string => res.headers.get(name) ?? '';
  const verdict = verifySignature(
    {
      keyId: h('x-catalogue-key-id'),
      timestamp: h('x-catalogue-timestamp'),
      eventId: h('x-catalogue-event-id'),
      signature: h('x-catalogue-signature'),
    },
    body,
    o.keys,
    o.now(),
  );
  if (!verdict.ok) throw new FeedRejected(verdict.reason);
  if (!eventIdMatches(signed, h('x-catalogue-event-id'))) throw new FeedRejected('event_mismatch');
  return parseJson(body);
}

/** The body, refused as soon as it passes `max` bytes (a lying Content-Length too). */
export async function readCapped(
  res: Response,
  max: number,
  tooLarge: () => Error,
): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (res.body === null) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
