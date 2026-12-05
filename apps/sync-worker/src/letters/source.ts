/**
 * Where the SC-8 letters feed and its files come from (docs/letters-contract.md, Ruling 401):
 * Sales Connect over the catalogue feed's signed scheme and keys (HttpLettersSource) or, in
 * development and test only, `letters.json` and `letters/<sha256>` in the catalogue fixture
 * directory (FixtureLettersSource). The feed comes back parsed but UNCHECKED (the sync checks
 * it); a file comes back as raw bytes, also unchecked (the sync checks size, hash and type).
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LETTER_LIMITS } from '@mygronext/shared';
import { verifySignature } from '../provisioning/signature.js';
import {
  FeedRejected,
  MAX_FEED_BYTES,
  SourceUnavailable,
  fetchSignedFeed,
  parseJson,
  readCapped,
  eventIdMatches,
  requestSignature,
} from '../catalogue/source.js';

export interface LettersSource {
  /** The letters document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
  /** The bytes of one file of a letter the feed names (refused: LetterFileRefused). */
  file(code: string, sha256: string): Promise<Buffer>;
}

/** One file could not be had as the contract says (not there, too large, a bad signature). */
export class LetterFileRefused extends Error {
  constructor(readonly reason: string) {
    super(`letter file refused: ${reason}`);
    this.name = 'LetterFileRefused';
  }
}

const SHA = /^[0-9a-f]{64}$/;
const CODE = /^[A-Za-z0-9._-]{1,64}$/;
const FILE_TIMEOUT_MS = 60_000;

/** Reads `<dir>/letters.json` and `<dir>/letters/<sha256>`. Development/test only. */
export class FixtureLettersSource implements LettersSource {
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureLettersSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'letters.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }

  async file(code: string, sha256: string): Promise<Buffer> {
    if (!CODE.test(code) || !SHA.test(sha256)) throw new LetterFileRefused('bad_ref');
    const path = join(this.dir, 'letters', sha256);
    try {
      const st = await lstat(path);
      if (!st.isFile()) throw new LetterFileRefused('not_file');
      if (st.size > LETTER_LIMITS.fileBytes) throw new LetterFileRefused('too_large');
    } catch (err) {
      if (err instanceof LetterFileRefused) throw err;
      throw new LetterFileRefused('missing');
    }
    return readFile(path);
  }
}

export interface HttpLettersSourceOptions {
  /** LETTERS_FEED_URL. The file address is LETTER_FILE_URL (contract section 2). */
  url: string;
  fileUrl: string;
  /** CATALOGUE_KEYS: letters share the catalogue feed's keys (as offers do). */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

export class HttpLettersSource implements LettersSource {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly o: HttpLettersSourceOptions) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.now = o.now ?? Date.now;
  }

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.fetch,
      now: this.now,
    });
  }

  /** A signed GET (empty body) and the answer's signature checked over the exact bytes. */
  async file(code: string, sha256: string): Promise<Buffer> {
    if (!CODE.test(code) || !SHA.test(sha256)) throw new LetterFileRefused('bad_ref');
    const u = new URL(this.o.fileUrl);
    u.searchParams.set('v', '1');
    u.searchParams.set('letter', code);
    u.searchParams.set('file', sha256);
    const signed = requestSignature(this.o.keys, this.now);
    const res = await this.fetch(u.href, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/octet-stream', ...signed },
      signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 500) throw new SourceUnavailable(res.status);
      throw new LetterFileRefused(`http_${res.status}`);
    }
    const body = await readCapped(
      res,
      LETTER_LIMITS.fileBytes,
      () => new LetterFileRefused('too_large'),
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
      this.o.keys,
      this.now(),
    );
    if (!verdict.ok) throw new LetterFileRefused(verdict.reason);
    if (!eventIdMatches(signed, h('x-catalogue-event-id')))
      throw new LetterFileRefused('event_mismatch');
    return body;
  }
}
