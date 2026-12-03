/**
 * Where the Sales Connect contact feed comes from (Ruling 525): Sales Connect over the catalogue
 * feed's signed HTTP scheme and keys (HttpContactSource, CONTACT_FEED_URL) or, in development
 * and test only, `contact.json` in the catalogue fixture directory (FixtureContactSource, the
 * fake Sales Connect answer). A source returns parsed but UNCHECKED JSON; the sync checks it.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface ContactSource {
  /** The contact document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/contact.json`. Development/test only. */
export class FixtureContactSource implements ContactSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureContactSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'contact.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpContactSourceOptions {
  /** CONTACT_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the feed shares the catalogue feed's keys. */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the contact feed address. */
export class HttpContactSource implements ContactSource {
  constructor(private readonly o: HttpContactSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
