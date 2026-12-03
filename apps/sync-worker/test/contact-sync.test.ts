import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import { type ContactSource, FixtureContactSource } from '../src/contact/source.js';
import { ContactSync } from '../src/contact/sync.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 525: the Sales Connect contact feed -> catalogue.contact_settings (one row).
const NOW = new Date('2026-12-03T05:00:00.000Z');
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const logs: string[] = [];
const log = createLogger({ write: (l: string) => void logs.push(l) }, 'debug');

class MemorySource implements ContactSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const FEED = {
  v: 1,
  phone: '+917926000000',
  reviewLogin: { enabled: true, until: '2026-12-10' },
};

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_contact');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('TRUNCATE catalogue.contact_settings, audit.alert');
});

const stored = async () =>
  (
    await admin.query<{
      contact_phone: string | null;
      review_login_enabled: boolean;
      review_login_until: string | null;
      fetched_at: Date;
    }>(
      `SELECT contact_phone, review_login_enabled,
              to_char(review_login_until, 'YYYY-MM-DD') AS review_login_until, fetched_at
         FROM catalogue.contact_settings`,
    )
  ).rows;
const alerts = async () =>
  (await admin.query<{ code: string; detail: unknown }>('SELECT code, detail FROM audit.alert'))
    .rows;

const job = (src: ContactSource, now = NOW) =>
  new ContactSync({ pool: sync, source: src, log, now: () => now });

describe('contact feed sync (Ruling 525)', () => {
  it('a good feed is stored as the one row with its fetch time; the next replaces it', async () => {
    const src = new MemorySource();
    src.value = FEED;
    expect(await job(src).run()).toEqual({ outcome: 'ok', reviewLogin: true });
    expect(await stored()).toEqual([
      {
        contact_phone: '+917926000000',
        review_login_enabled: true,
        review_login_until: '2026-12-10',
        fetched_at: NOW,
      },
    ]);
    src.value = { v: 1, phone: null, reviewLogin: { enabled: false, until: null } };
    const later = new Date(NOW.getTime() + 5 * 60_000);
    await job(src, later).run();
    expect(await stored()).toEqual([
      {
        contact_phone: null,
        review_login_enabled: false,
        review_login_until: null,
        fetched_at: later,
      },
    ]);
  });

  it('a refused document switches the reviewer off at once, keeps the number, alerts once', async () => {
    const src = new MemorySource();
    src.value = FEED;
    await job(src).run();
    for (const bad of [
      { ...FEED, extra: 1 },
      { v: 1, phone: FEED.phone },
      { ...FEED, reviewLogin: { enabled: true, until: '2026-12-10', code: '12345678' } },
      { ...FEED, v: 2 },
    ]) {
      src.value = bad;
      expect((await job(src).run()).outcome).toBe('rejected');
    }
    const row = (await stored())[0];
    expect(row).toMatchObject({ contact_phone: '+917926000000', review_login_enabled: false });
    expect(row?.fetched_at).toEqual(NOW);
    const a = await alerts();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ code: 'contact_feed_rejected', detail: { reason: 'bad_shape' } });
    expect(JSON.stringify(a)).not.toContain('12345678');
  });

  it('a source refusal (signature, size) is a rejection; a network error fails the run', async () => {
    const src = new MemorySource();
    src.error = new FeedRejected('bad_signature');
    expect(await job(src).run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    src.error = new TypeError('fetch failed');
    await expect(job(src).run()).rejects.toThrow('fetch failed');
    expect(await stored()).toEqual([]);
  });

  it('the fixture source (the fake Sales Connect answer) reads contact.json in dev/test only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'contact-'));
    try {
      await writeFile(join(dir, 'contact.json'), JSON.stringify(FEED));
      expect(await new FixtureContactSource(dir, 'test').feed()).toEqual(FEED);
      expect(() => new FixtureContactSource(dir, 'production')).toThrow(/development or test/);
      expect(() => new FixtureContactSource(dir, undefined)).toThrow(/development or test/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
