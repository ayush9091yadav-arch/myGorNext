/**
 * Where the SC-9 announcements feed comes from (docs/announcements-contract.md, Ruling 411):
 * Sales Connect over the catalogue feed's signed HTTP scheme and keys (HttpAnnouncementsSource)
 * or, in development and test only, `announcements.json` in the catalogue fixture directory
 * (FixtureAnnouncementsSource). A source returns parsed but UNCHECKED JSON; the sync checks it.
 * FeedRejected for a document the contract refuses (an alert); anything else fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface AnnouncementsSource {
  /** The announcements document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/announcements.json`. Development/test only. */
export class FixtureAnnouncementsSource implements AnnouncementsSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureAnnouncementsSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'announcements.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpAnnouncementsSourceOptions {
  /** ANNOUNCEMENTS_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the feed shares the catalogue feed's keys (as offers and letters). */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the announcements address. */
export class HttpAnnouncementsSource implements AnnouncementsSource {
  constructor(private readonly o: HttpAnnouncementsSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
