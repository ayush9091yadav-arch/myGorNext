import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CatalogueFeed } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BESTSELLER_SQL,
  BestsellerSync,
  FixtureBestsellerSource,
  SapBestsellerSource,
  type SapSalesRow,
  parseSales,
  salesSince,
} from '../src/catalogue/bestsellers.js';
import type { CatalogueSource } from '../src/catalogue/source.js';
import { PhotoRefused } from '../src/catalogue/source.js';
import { CatalogueSync } from '../src/catalogue/sync.js';
import { createLogger } from '../src/logger.js';
import { assertReadOnlySql } from '../src/sap/sql-guard.js';
import { useIsolatedDatabase } from './helpers/db.js';

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const log = createLogger({ write: () => undefined }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_badges');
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
    `TRUNCATE catalogue.photo, catalogue.item, catalogue.brand, catalogue.item_group,
              catalogue.sync_state, catalogue.item_presence, catalogue.item_sales,
              catalogue.sales_state, catalogue.bestseller, audit.alert CASCADE`,
  );
});

class MemorySource implements CatalogueSource {
  readonly photoHosts = ['photos.example.test'];
  feedValue: unknown;
  feed(): Promise<unknown> {
    return Promise.resolve(structuredClone(this.feedValue));
  }
  photo(): Promise<Buffer> {
    return Promise.reject(new PhotoRefused('missing'));
  }
}

type FeedItem = CatalogueFeed['items'][number];
const item = (code: string, group = 'LAPTOP'): FeedItem => ({
  code,
  name: `Product ${code}`,
  model: null,
  partNo: null,
  warranty: null,
  brand: 'B1',
  group,
  displayStatus: 'Enabled',
  createdOn: '2026-01-01',
  nlc: 1000,
  nlcFrom: null,
  photos: [],
});
const feed = (items: FeedItem[]): CatalogueFeed => ({
  v: 1,
  generatedAt: '2026-11-22T08:30:00Z',
  photoHost: 'photos.example.test',
  brands: [{ code: 'B1', name: 'Brand One', listed: true }],
  groups: [
    { code: 'LAPTOP', name: 'Laptops', listed: true, category: 'IT' },
    { code: 'MOUSE', name: 'Mice', listed: true, category: 'IT' },
  ],
  items,
});

async function catalogueRun(at: string, items: FeedItem[]): Promise<void> {
  const src = new MemorySource();
  src.feedValue = feed(items);
  const r = await new CatalogueSync({
    pool: sync,
    source: src,
    log,
    now: () => new Date(at),
  }).run();
  expect(r.outcome).toBe('ok');
}

async function presence() {
  const r = await admin.query<{ code: string; gone_at: Date | null; back_at: Date | null }>(
    'SELECT code, gone_at, back_at FROM catalogue.item_presence ORDER BY code',
  );
  return r.rows.map((x) => ({
    code: x.code,
    gone: x.gone_at?.toISOString() ?? null,
    back: x.back_at?.toISOString() ?? null,
  }));
}

const T1 = '2026-11-20T09:00:00.000Z';
const T2 = '2026-11-21T09:00:00.000Z';
const T3 = '2026-11-22T09:00:00.000Z';

describe('Ruling 408: back in stock (the catalogue sync records each code leaving and returning)', () => {
  it('an item that leaves the feed and comes back gets back_at; a brand-new item does not', async () => {
    await catalogueRun(T1, [item('A1'), item('A2')]);
    expect(await presence()).toEqual([]);
    await catalogueRun(T2, [item('A1')]);
    expect(await presence()).toEqual([{ code: 'A2', gone: T2, back: null }]);
    await catalogueRun(T3, [item('A1'), item('A2'), item('A3')]);
    expect(await presence()).toEqual([{ code: 'A2', gone: T2, back: T3 }]);
    // Still listed on the next run: the time it came back does not move.
    await catalogueRun('2026-11-23T09:00:00.000Z', [item('A1'), item('A2'), item('A3')]);
    expect(await presence()).toEqual([{ code: 'A2', gone: T2, back: T3 }]);
  });

  it('leaving again moves gone_at; coming back again moves back_at', async () => {
    await catalogueRun(T1, [item('A1'), item('A2')]);
    await catalogueRun(T2, [item('A1')]);
    await catalogueRun(T3, [item('A1'), item('A2')]);
    await catalogueRun('2026-11-24T09:00:00.000Z', [item('A1')]);
    expect(await presence()).toEqual([{ code: 'A2', gone: '2026-11-24T09:00:00.000Z', back: T3 }]);
    await catalogueRun('2026-11-25T09:00:00.000Z', [item('A1'), item('A2')]);
    expect(await presence()).toEqual([
      { code: 'A2', gone: '2026-11-24T09:00:00.000Z', back: '2026-11-25T09:00:00.000Z' },
    ]);
  });

  it('a gone code is forgotten after a year (unless it is listed)', async () => {
    await catalogueRun(T1, [item('A1'), item('A2')]);
    await catalogueRun(T2, [item('A1')]);
    await catalogueRun('2027-11-22T09:00:00.000Z', [item('A1')]);
    expect(await presence()).toEqual([]);
  });
});

/** A fake SAP reader: records the statement and its parameters. */
class FakeReader {
  calls: { sql: string; params: unknown }[] = [];
  constructor(public rows: SapSalesRow[]) {}
  query<T>(sql: string, params?: unknown): Promise<T[]> {
    this.calls.push({ sql, params });
    return Promise.resolve(this.rows as T[]);
  }
}

const sale = (code: string, units: number, buyers: number): SapSalesRow => ({
  ItemCode: code,
  Units: `${units}.000000`,
  Buyers: buyers,
});

async function bestsellers() {
  const r = await admin.query<{ item_code: string; group_rank: number }>(
    'SELECT item_code, group_rank FROM catalogue.bestseller ORDER BY item_code',
  );
  return r.rows.map((x) => [x.item_code, x.group_rank]);
}

const tenLaptops = Array.from({ length: 10 }, (_, i) => item(`L${i}`));
const twentyMice = Array.from({ length: 20 }, (_, i) =>
  item(`M${String(i).padStart(2, '0')}`, 'MOUSE'),
);

describe('Ruling 408: bestsellers from SAP', () => {
  it('the SAP statement is one read-only SELECT with every exclusion of EXCLUDED_SQL', () => {
    expect(() => assertReadOnlySql(BESTSELLER_SQL)).not.toThrow();
    for (const part of [
      "H.CANCELED = 'N'",
      'L.Price > 0',
      'ISNULL(C.GroupCode, 0) <> 109',
      "NOT LIKE '[0-9][0-9]INT%'",
      'X.BpGSTN <> ISNULL(X.LocGSTN',
      'ISNULL(H.SlpCode, -1) <> 17',
      'COUNT(DISTINCT H.CardCode)',
      'CAST(@since AS date)',
    ])
      expect(BESTSELLER_SQL).toContain(part);
    // No price, card code, stock or quantity-on-hand column leaves SAP.
    expect(BESTSELLER_SQL).not.toMatch(/OnHand|OITW|LineTotal|CardName|SELECT[^]*H\.CardCode,/i);
  });

  it('the window is the last 30 IST days', () => {
    expect(salesSince(new Date('2026-11-23T20:00:00Z'))).toBe('2026-10-25'); // 24-11 IST
    expect(salesSince(new Date('2026-11-23T10:00:00Z'))).toBe('2026-10-24');
  });

  it('ranks within each group: top 10%, at least 3 firms; only the result reaches the API table', async () => {
    await catalogueRun(T1, [...tenLaptops, ...twentyMice]);
    const reader = new FakeReader([
      sale('L0', 500, 1), // one big order: never a bestseller
      sale('L1', 40, 3),
      sale('L2', 30, 9),
      sale('M00', 90, 12),
      sale('M01', 80, 4),
      sale('M02', 70, 5),
      sale('GONE', 900, 40), // not listed
    ]);
    const job = new BestsellerSync({
      pool: sync,
      source: new SapBestsellerSource(reader),
      log,
      now: () => new Date(T3),
    });
    expect(await job.run()).toEqual({ outcome: 'ok', items: 7, bestsellers: 3 });
    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]?.params).toEqual({ since: '2026-10-23' });
    expect(await bestsellers()).toEqual([
      ['L1', 1],
      ['M00', 1],
      ['M01', 2],
    ]);
    const st = await admin.query('SELECT since::text, items FROM catalogue.sales_state');
    expect(st.rows).toEqual([{ since: '2026-10-23', items: 7 }]);
  });

  it('a catalogue run ranks the same sales again against what is listed now', async () => {
    await catalogueRun(T1, [...tenLaptops]);
    const job = new BestsellerSync({
      pool: sync,
      source: new SapBestsellerSource(new FakeReader([sale('L1', 40, 3), sale('L2', 30, 3)])),
      log,
      now: () => new Date(T2),
    });
    await job.run();
    expect(await bestsellers()).toEqual([['L1', 1]]);
    await catalogueRun(
      T3,
      tenLaptops.filter((i) => i.code !== 'L1'),
    );
    expect(await job.rerank()).toBe(1);
    expect(await bestsellers()).toEqual([['L2', 1]]);
  });

  it('a bad SAP row fails the run and keeps the last good ranks', async () => {
    await catalogueRun(T1, tenLaptops);
    const reader = new FakeReader([sale('L1', 40, 3)]);
    const job = new BestsellerSync({
      pool: sync,
      source: new SapBestsellerSource(reader),
      log,
      now: () => new Date(T2),
    });
    await job.run();
    reader.rows = [sale('L1', 40, 3), sale('L1', 2, 3)];
    await expect(job.run()).rejects.toThrow(/bad item sales row/);
    expect(await bestsellers()).toEqual([['L1', 1]]);
    for (const bad of [
      [{ ItemCode: '', Units: '1', Buyers: 1 }],
      [{ ItemCode: 'A', Units: 'x', Buyers: 1 }],
      [{ ItemCode: 'A', Units: '0.000', Buyers: 1 }],
      [{ ItemCode: 'A', Units: '1', Buyers: 0 }],
    ])
      expect(() => parseSales(bad)).toThrow(/bad item sales row/);
  });

  it('no stored SAP run: no bestsellers', async () => {
    await catalogueRun(T1, tenLaptops);
    const job = new BestsellerSync({
      pool: sync,
      source: new SapBestsellerSource(new FakeReader([])),
      log,
    });
    expect(await job.rerank()).toBe(0);
    expect(await bestsellers()).toEqual([]);
  });

  it('the fixture source: rows from bestsellers.json, none without the file, dev/test only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'best-'));
    const src = new FixtureBestsellerSource(dir, 'test');
    expect(await src.rows()).toBeNull();
    await writeFile(join(dir, 'bestsellers.json'), JSON.stringify([sale('L1', 4, 3)]));
    expect(await src.rows()).toEqual([sale('L1', 4, 3)]);
    expect(() => new FixtureBestsellerSource(dir, 'production')).toThrow(/development or test/);
    const off = new BestsellerSync({
      pool: sync,
      source: new FixtureBestsellerSource(join(dir, 'none'), 'test'),
      log,
    });
    expect(await off.run()).toEqual({ outcome: 'off' });
  });
});
