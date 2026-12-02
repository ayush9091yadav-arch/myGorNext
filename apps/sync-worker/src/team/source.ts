/**
 * Where the SC-6 team feed comes from (docs/team-issues-contract.md, plan 9): Sales Connect over
 * the catalogue feed's signed HTTP scheme and keys (HttpTeamSource, unused until SC-6 has the
 * endpoint) or, in development and test only, `team.json` in the catalogue fixture directory
 * (FixtureTeamSource). A source returns parsed but UNCHECKED JSON; the sync checks it. Errors
 * follow the catalogue source: FeedRejected for a document the contract refuses (an alert),
 * anything else just fails the run.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FeedRejected, MAX_FEED_BYTES, fetchSignedFeed, parseJson } from '../catalogue/source.js';

export interface TeamSource {
  /** The team document, parsed JSON, not yet validated. */
  feed(): Promise<unknown>;
}

/** Reads `<dir>/team.json`. Development/test only. */
export class FixtureTeamSource implements TeamSource {
  /** `nodeEnv` is the worker's configured NODE_ENV, passed explicitly (never defaulted). */
  constructor(
    private readonly dir: string,
    nodeEnv: string | undefined,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FixtureTeamSource is allowed only in development or test');
  }

  async feed(): Promise<unknown> {
    const file = join(this.dir, 'team.json');
    if ((await lstat(file)).size > MAX_FEED_BYTES) throw new FeedRejected('too_large');
    return parseJson(await readFile(file));
  }
}

export interface HttpTeamSourceOptions {
  /** TEAM_FEED_URL (https outside development/test; config enforces it). */
  url: string;
  /** CATALOGUE_KEYS: the team feed shares the catalogue feed's keys (ruling 146). */
  keys: Map<string, Buffer>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** The signed GET of the catalogue feed, at the team address. */
export class HttpTeamSource implements TeamSource {
  constructor(private readonly o: HttpTeamSourceOptions) {}

  feed(): Promise<unknown> {
    return fetchSignedFeed({
      url: this.o.url,
      keys: this.o.keys,
      fetch: this.o.fetch ?? globalThis.fetch,
      now: this.o.now ?? Date.now,
    });
  }
}
