import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AffinityFeed } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FixtureAffinitySource,
  HttpAffinitySource,
  type AffinitySource,
} from '../src/affinity/source.js';
import { AffinitySync, loadAffinityFile } from '../src/affinity/sync.js';
import { FeedRejected, SourceUnavailable } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import { sign } from '../src/provisioning/signature.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Fixed clock; every code is synthetic.
const NOW = new Date('2026-11-23T21:00:00.000Z');
const KEY = Buffer.alloc(32, 7);

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');
const dirs: string[] = [];

class MemorySource implements AffinitySource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
}

const doc = (o: Partial<AffinityFeed> = {}): AffinityFeed => ({
  v: 1,
  kind: 'affinity',
  generatedAt: NOW.toISOString(),
  computedAt: '2026-11-23T20:30:00.000Z',
  items: [
    {
      code: 'LP-1',
      with: [
        { code: 'BAG-1', confidence: 0.553, lift: 6.31 },
        { code: 'KB-1', confidence: 0.12, lift: 7.6 },
      ],
    },
  ],
  groups: [{ code: 'G-LP', with: [{ code: 'G-BAG', confidence: 0.8312, lift: 2.93 }] }],
  groupTop: [{ code: 'G-BAG', items: ['BAG-1', 'BAG-2'] }],
  ...o,
});

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_affinity');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query(
    `TRUNCATE catalogue.item_affinity, catalogue.group_affinity, catalogue.group_top,
              catalogue.affinity_sync_state, audit.alert`,
  );
});

const run = (source: AffinitySource) =>
  new AffinitySync({ pool: sync, source, log, now: () => NOW }).run();
const stored = async () => ({
  items: (
    await admin.query(
      `SELECT item_code, rank, with_code, confidence::text, lift::text
         FROM catalogue.item_affinity ORDER BY item_code, rank`,
    )
  ).rows,
  groups: (
    await admin.query(
      `SELECT group_code, rank, with_group FROM catalogue.group_affinity ORDER BY 1, 2`,
    )
  ).rows,
  top: (
    await admin.query(`SELECT group_code, rank, item_code FROM catalogue.group_top ORDER BY 1, 2`)
  ).rows,
  state: (
    await admin.query(
      `SELECT synced_at, computed_at, items, groups FROM catalogue.affinity_sync_state`,
    )
  ).rows,
});
const alerts = async () =>
  (await admin.query<{ code: string; detail: unknown }>('SELECT code, detail FROM audit.alert'))
    .rows;

describe('AffinitySync', () => {
  it('stores pairs in feed order, replacing the last run whole', async () => {
    const src = new MemorySource();
    src.value = doc();
    expect(await run(src)).toEqual({ outcome: 'ok', items: 1, groups: 1 });
    const s = await stored();
    expect(s.items).toEqual([
      { item_code: 'LP-1', rank: 1, with_code: 'BAG-1', confidence: '0.5530', lift: '6.3100' },
      { item_code: 'LP-1', rank: 2, with_code: 'KB-1', confidence: '0.1200', lift: '7.6000' },
    ]);
    expect(s.groups).toEqual([{ group_code: 'G-LP', rank: 1, with_group: 'G-BAG' }]);
    expect(s.top).toEqual([
      { group_code: 'G-BAG', rank: 1, item_code: 'BAG-1' },
      { group_code: 'G-BAG', rank: 2, item_code: 'BAG-2' },
    ]);
    expect(s.state[0]).toMatchObject({ items: 1, groups: 1 });
    expect((s.state[0] as { computed_at: Date }).computed_at.toISOString()).toBe(
      '2026-11-23T20:30:00.000Z',
    );

    src.value = doc({
      items: [{ code: 'LP-2', with: [{ code: 'MS-1', confidence: 0.1, lift: 2 }] }],
      groups: [],
      groupTop: [],
    });
    await run(src);
    const t = await stored();
    expect(t.items.map((r) => r.item_code)).toEqual(['LP-2']);
    expect(t.groups).toEqual([]);
    expect(t.top).toEqual([]);
  });

  it('a feed whose job never ran empties the tables (no stale pairs shown)', async () => {
    const src = new MemorySource();
    src.value = doc();
    await run(src);
    src.value = doc({ computedAt: null, items: [], groups: [], groupTop: [] });
    expect(await run(src)).toEqual({ outcome: 'ok', items: 0, groups: 0 });
    expect((await stored()).items).toEqual([]);
  });

  it('rejects the whole run on a bad shape, a stock key, a duplicate or a self pair; old data stays', async () => {
    const src = new MemorySource();
    src.value = doc();
    await run(src);
    const bad: unknown[] = [
      { ...doc(), cards: ['C0001'] },
      {
        ...doc(),
        items: [{ code: 'LP-1', with: [{ code: 'BAG-1', confidence: 0.5, lift: 2, qty: 3 }] }],
      },
      { ...doc(), items: [...doc().items, ...doc().items] },
      { ...doc(), items: [{ code: 'LP-1', with: [{ code: 'LP-1', confidence: 0.5, lift: 2 }] }] },
      {
        ...doc(),
        items: [
          {
            code: 'LP-1',
            with: [
              { code: 'BAG-1', confidence: 0.5, lift: 2 },
              { code: 'BAG-1', confidence: 0.4, lift: 2 },
            ],
          },
        ],
      },
    ];
    for (const value of bad) {
      src.value = value;
      expect((await run(src)).outcome).toBe('rejected');
    }
    expect((await stored()).items).toHaveLength(2);
    const a = await alerts();
    expect(a.map((x) => x.code)).toEqual(['affinity_feed_rejected']);
    expect(JSON.stringify(a[0]?.detail)).toMatch(/bad_shape/);
  });

  it('a source refusal is an alert; an unreachable source fails the run, data stays', async () => {
    const src = new MemorySource();
    src.value = doc();
    await run(src);
    src.error = new FeedRejected('bad_signature');
    expect(await run(src)).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    src.error = new SourceUnavailable(503);
    await expect(run(src)).rejects.toBeInstanceOf(SourceUnavailable);
    expect((await stored()).items).toHaveLength(2);
  });

  it('loadAffinityFile loads a feed file through the same checks (demo)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aff-'));
    dirs.push(dir);
    const file = join(dir, 'feed.json');
    writeFileSync(file, JSON.stringify(doc()));
    expect(await loadAffinityFile(sync, file, log)).toEqual({ outcome: 'ok', items: 1, groups: 1 });
    expect((await stored()).items).toHaveLength(2);
    writeFileSync(file, '{"v":1}');
    expect((await loadAffinityFile(sync, file, log)).outcome).toBe('rejected');
  });
});

describe('affinity sources', () => {
  it('fixture source reads affinity.json, in development and test only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aff-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'affinity.json'), '{"v":1,"kind":"affinity"}');
    expect(await new FixtureAffinitySource(dir, 'test').feed()).toEqual({ v: 1, kind: 'affinity' });
    expect(() => new FixtureAffinitySource(dir, 'production')).toThrow(/development or test/);
  });

  it('http source verifies the signed answer with the catalogue keys', async () => {
    const body = JSON.stringify(doc());
    const ts = String(Math.floor(Date.now() / 1000));
    const eventId = randomUUID();
    const headers = {
      'x-catalogue-key-id': 'k1',
      'x-catalogue-timestamp': ts,
      'x-catalogue-event-id': eventId,
      'x-catalogue-signature': sign(KEY, 'k1', ts, eventId, Buffer.from(body)),
    };
    const src = (key: Buffer) =>
      new HttpAffinitySource({
        url: 'https://sc.example.test/affinity',
        keys: new Map([['k1', key]]),
        fetch: () => Promise.resolve(new Response(body, { status: 200, headers })),
      });
    expect(await src(KEY).feed()).toEqual(JSON.parse(body));
    await expect(src(Buffer.alloc(32, 9)).feed()).rejects.toBeInstanceOf(FeedRejected);
  });
});
