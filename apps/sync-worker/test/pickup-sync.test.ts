import { DEFAULT_PICKUP_SETTINGS, PickupSettingsFeed } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import { FixturePickupSource, type PickupSource } from '../src/pickup/source.js';
import { PickupSync } from '../src/pickup/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Ruling 402: the Sales Connect pickup feed -> catalogue.pickup_settings.
const NOW = new Date('2026-11-23T03:30:00.000Z');
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');

class MemorySource implements PickupSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const FEED = {
  v: 1,
  kind: 'pickup_settings',
  generatedAt: NOW.toISOString(),
  branches: DEFAULT_PICKUP_SETTINGS.branches,
  slots: DEFAULT_PICKUP_SETTINGS.slots,
  sameDayCutoff: '12:00',
  leadMinutes: 120,
  daysAhead: 7,
  openDates: ['2026-11-23', '2026-11-25'],
};

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_pickup');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('TRUNCATE catalogue.pickup_settings, audit.alert');
});

const stored = async () =>
  (await admin.query<{ doc: unknown }>('SELECT doc FROM catalogue.pickup_settings')).rows;
const alerts = async () =>
  (await admin.query<{ code: string; detail: unknown }>('SELECT code, detail FROM audit.alert'))
    .rows;

describe('pickup settings sync (Ruling 402)', () => {
  it('a good feed is stored as the one row; the next replaces it', async () => {
    const src = new MemorySource();
    src.value = FEED;
    const job = new PickupSync({ pool: sync, source: src, log, now: () => NOW });
    expect(await job.run()).toEqual({ outcome: 'ok', branches: 3, slots: 5, openDates: 2 });
    src.value = { ...FEED, openDates: ['2026-11-24'] };
    await job.run();
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(PickupSettingsFeed.parse(rows[0]?.doc).openDates).toEqual(['2026-11-24']);
  });

  it('a stock-like key, a bad shape or a refused document changes nothing and is alerted', async () => {
    const src = new MemorySource();
    src.value = FEED;
    const job = new PickupSync({ pool: sync, source: src, log, now: () => NOW });
    await job.run();
    for (const [value, reason] of [
      [{ ...FEED, branches: [{ code: 'SRT', name: 'Surat', warehouse: 'SRT' }] }, 'stock_key'],
      [{ ...FEED, branches: [{ code: 'SRT', name: 'Surat', phone: '9876543210' }] }, 'bad_shape'],
      [{ ...FEED, v: 2 }, 'bad_shape'],
    ] as const) {
      src.value = value;
      expect(await job.run()).toEqual({ outcome: 'rejected', reason });
    }
    src.error = new FeedRejected('bad_signature');
    expect(await job.run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    expect(PickupSettingsFeed.parse((await stored())[0]?.doc).openDates).toEqual(FEED.openDates);
    // one alert a day, reasons and paths only
    expect((await alerts()).map((a) => a.code)).toEqual(['pickup_feed_rejected']);
  });

  it('the fixture source is for development and test only', () => {
    expect(() => new FixturePickupSource('/tmp', 'production')).toThrow();
    expect(() => new FixturePickupSource('/tmp', 'test')).not.toThrow();
  });
});
