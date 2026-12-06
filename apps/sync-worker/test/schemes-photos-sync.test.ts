import { createHash } from 'node:crypto';
import type { FeedSchemeProgress, SchemesFeed } from '@mygronext/shared';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { SchemePhotoRefused, type SchemesSource } from '../src/schemes/source.js';
import { SchemesSync } from '../src/schemes/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Scheme photos (feed change 14): parse with and without `photos`, SHA check, an unchanged SHA is
// never fetched again, a photo the feed drops is removed. Every firm, scheme and image is synthetic.
const T0 = new Date('2026-12-06T06:00:00.000Z');
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let firmA: string;
const tag = `SPH${Date.now().toString(36)}`;
const cardA = `${tag}-A`;
const log = createLogger({ write: () => undefined }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_scheme_photos');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query(
    `TRUNCATE catalogue.scheme, catalogue.scheme_sync_state, dealer.scheme_seen, audit.alert CASCADE`,
  );
  await admin.query(`DELETE FROM core.firm WHERE card_code = $1`, [cardA]);
  const f = await admin.query<{ id: string }>(
    `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ($1, 'Firm A', $1, true) RETURNING id`,
    [cardA],
  );
  firmA = f.rows[0]!.id;
});

const png = (color: string) =>
  sharp({ create: { width: 60, height: 40, channels: 3, background: color } })
    .png()
    .toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

class PhotoSource implements SchemesSource {
  value: unknown;
  files = new Map<string, Buffer>();
  asked: string[] = [];
  feed(): Promise<unknown> {
    return Promise.resolve(structuredClone(this.value));
  }
  photo(code: string, hash: string): Promise<Buffer> {
    this.asked.push(`${code}:${hash.slice(0, 8)}`);
    const b = this.files.get(hash);
    return b === undefined
      ? Promise.reject(new SchemePhotoRefused('http_404'))
      : Promise.resolve(b);
  }
}

const photoEntry = (code: string, hash: string, order: number, caption: string | null = null) => ({
  id: hash.slice(0, 16),
  caption,
  order,
  url: `/api/method/sales_connect.portal.scheme_photo?v=1&scheme=${code}&photo=${hash}`,
  sha256: hash,
  width: 60,
  height: 40,
});
const scheme = (code: string, photos?: unknown): Record<string, unknown> => ({
  code,
  title: `Buy 6, get 1 free ${code}`,
  kind: 'buy_x_get_y',
  status: 'active',
  brand: 'B1',
  category: 'CE',
  valid_from: '2026-12-01',
  valid_to: '2026-12-31',
  terms: [],
  letter_url: null,
  items: ['I-1'],
  slabs: [{ block_size: 6, free_qty: 1, free_item_code: 'I-1', free_item_name: 'TV 32' }],
  limit: { scope: 'none', qty: null, counts: 'units' },
  ...(photos === undefined ? {} : { photos }),
});
const progress = (code: string): FeedSchemeProgress =>
  ({
    card_code: cardA,
    scheme_code: code,
    units: 0,
    value: 0,
    blocks_done: 0,
    blocks_waiting_choice: 0,
    earned_amount: 0,
    on_hold_amount: 0,
    adjusted_amount: 0,
    settled: false,
    updated_at: '2026-12-06T05:00:00Z',
    lines: [],
  }) as unknown as FeedSchemeProgress;
const feed = (schemes: Record<string, unknown>[]): unknown =>
  ({
    v: 1,
    generated_at: '2026-12-06T05:30:00Z',
    schemes,
    progress: schemes.map((s) => progress(s['code'] as string)),
  }) as unknown as SchemesFeed;

const rows = async () =>
  (
    await admin.query<{
      code: string;
      sha256: string;
      ord: number;
      caption: string | null;
      w: number;
      fw: boolean;
    }>(
      `SELECT s.code, p.sha256, p.ord, p.caption, p.width AS w,
              (substring(p.full_webp from 9 for 4) = 'WEBP'::bytea) AS fw
         FROM catalogue.scheme_photo p JOIN catalogue.scheme s ON s.id = p.scheme_id
        ORDER BY s.code, p.ord`,
    )
  ).rows;

function make(value: unknown, source = new PhotoSource()) {
  source.value = value;
  return Object.assign(new SchemesSync({ pool: sync, source, log, now: () => T0 }), { source });
}

describe('SchemesSync: scheme photos', () => {
  it('a feed without `photos` (an older Sales Connect) is accepted and stores no photo', async () => {
    const s = make(feed([scheme('P0')]));
    expect(await s.run()).toMatchObject({ outcome: 'ok', schemes: 1 });
    expect(await rows()).toEqual([]);
    expect(s.source.asked).toEqual([]);
  });

  it('stores each photo as webp wide + thumb with its caption and order, and checks the sha', async () => {
    const a = await png('#f59e0b');
    const b = await png('#0ea5e9');
    const source = new PhotoSource();
    source.files.set(sha(a), a);
    source.files.set(sha(b), b);
    const s = make(
      feed([
        scheme('P1', [photoEntry('P1', sha(b), 2, 'Back'), photoEntry('P1', sha(a), 1, 'Front')]),
      ]),
      source,
    );
    expect((await s.run()).outcome).toBe('ok');
    const got = await rows();
    expect(got.map((r) => [r.ord, r.caption, r.sha256])).toEqual([
      [1, 'Front', sha(a)],
      [2, 'Back', sha(b)],
    ]);
    expect(got.every((r) => r.fw && r.w === 60)).toBe(true);
    const thumb = await admin.query<{ t: Buffer }>(
      `SELECT thumb_webp AS t FROM catalogue.scheme_photo LIMIT 1`,
    );
    expect((await sharp(thumb.rows[0]!.t).metadata()).format).toBe('webp');
  });

  it('refuses bytes whose sha differs from the feed, stores nothing and alerts once', async () => {
    const a = await png('#f59e0b');
    const other = await png('#10b981');
    const source = new PhotoSource();
    source.files.set(sha(a), other); // the server answers other bytes under this sha
    const s = make(feed([scheme('P2', [photoEntry('P2', sha(a), 1)])]), source);
    expect((await s.run()).outcome).toBe('ok'); // the schemes themselves are not blocked
    expect(await rows()).toEqual([]);
    const al = await admin.query(
      `SELECT detail FROM audit.alert WHERE code = 'scheme_photo_refused'`,
    );
    expect(al.rows.map((r: { detail: unknown }) => r.detail)).toEqual([{ codes: ['P2'] }]);
  });

  it('never fetches an unchanged sha again, but refreshes its caption and order', async () => {
    const a = await png('#f59e0b');
    const source = new PhotoSource();
    source.files.set(sha(a), a);
    const s = make(feed([scheme('P3', [photoEntry('P3', sha(a), 1, 'One')])]), source);
    await s.run();
    await s.run();
    expect(source.asked).toHaveLength(1);
    source.value = feed([scheme('P3', [photoEntry('P3', sha(a), 1, 'Renamed')])]);
    await s.run();
    expect(source.asked).toHaveLength(1);
    expect((await rows())[0]!.caption).toBe('Renamed');
  });

  it('removes a photo the feed no longer lists, fetches a replacement once, and clears all on []', async () => {
    const a = await png('#f59e0b');
    const b = await png('#0ea5e9');
    const source = new PhotoSource();
    source.files.set(sha(a), a);
    source.files.set(sha(b), b);
    const s = make(
      feed([scheme('P4', [photoEntry('P4', sha(a), 1), photoEntry('P4', sha(b), 2)])]),
      source,
    );
    await s.run();
    expect(await rows()).toHaveLength(2);
    source.value = feed([scheme('P4', [photoEntry('P4', sha(b), 1)])]);
    await s.run();
    expect((await rows()).map((r) => r.sha256)).toEqual([sha(b)]);
    expect(source.asked).toHaveLength(2); // b was not fetched again
    source.value = feed([scheme('P4', [])]);
    await s.run();
    expect(await rows()).toEqual([]);
  });

  it('a refused caption becomes no caption; a photo that cannot be fetched is retried next run', async () => {
    const a = await png('#f59e0b');
    const source = new PhotoSource();
    const s = make(
      feed([scheme('P5', [photoEntry('P5', sha(a), 1, 'Call 9876543210 now')])]),
      source,
    );
    await s.run(); // file missing: skipped
    expect(await rows()).toEqual([]);
    source.files.set(sha(a), a);
    await s.run();
    expect((await rows()).map((r) => r.caption)).toEqual([null]);
  });

  it('strict schema: an extra key inside a photo, or a bad url, rejects the run', async () => {
    const a = await png('#f59e0b');
    const bad = { ...photoEntry('P6', sha(a), 1), file_name: 'x.png' };
    expect(await make(feed([scheme('P6', [bad])])).run()).toMatchObject({
      outcome: 'rejected',
      reason: 'bad_shape',
    });
    const badUrl = { ...photoEntry('P6', sha(a), 1), url: 'https://evil.example/x' };
    expect(await make(feed([scheme('P6', [badUrl])])).run()).toMatchObject({
      outcome: 'rejected',
      reason: 'bad_shape',
    });
  });
});
