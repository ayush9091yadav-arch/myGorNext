import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CatalogueFeed, stockKeysIn } from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devCatalogue, writeDevCatalogue } from '../scripts/dev-catalogue-fixtures.ts';
import { FixtureCatalogueSource } from '../src/catalogue/source.js';
import { CatalogueSync } from '../src/catalogue/sync.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

const TODAY = '2026-11-21';

describe('dev catalogue fixtures', () => {
  it('a synthetic v1 feed: about 240 listed items, new launches, price on request, no stock', () => {
    const { feed, photos } = devCatalogue(TODAY);
    expect(CatalogueFeed.parse(feed)).toEqual(feed);
    expect(stockKeysIn(feed)).toEqual([]);
    const listedB = new Set(feed.brands.filter((b) => b.listed).map((b) => b.code));
    const listedG = new Set(feed.groups.filter((g) => g.listed).map((g) => g.code));
    const shown = feed.items.filter(
      (i) => i.displayStatus === 'Enabled' && listedB.has(i.brand) && listedG.has(i.group),
    );
    expect(shown).toHaveLength(240);
    expect(feed.items.length).toBeGreaterThan(shown.length);
    expect(listedB.size).toBe(12);
    expect(new Set(feed.groups.filter((g) => g.listed).map((g) => g.category))).toEqual(
      new Set(['IT', 'CE', 'SDA', 'Accessories']),
    );
    const fresh = shown.filter((i) => i.createdOn >= '2026-09-22').length;
    expect(fresh).toBeGreaterThanOrEqual(10);
    expect(fresh).toBeLessThanOrEqual(20);
    expect(shown.filter((i) => i.nlc === 0).length).toBeGreaterThanOrEqual(3);
    expect(shown.some((i) => i.photos.length === 0)).toBe(true);
    expect(shown.some((i) => i.photos.length > 1)).toBe(true);
    for (const i of feed.items) for (const ref of i.photos) expect(photos.has(ref), ref).toBe(true);
    // deterministic
    expect(devCatalogue(TODAY).feed).toEqual(feed);
  });

  describe('written and synced', () => {
    let dir: string;
    let pool: pg.Pool;
    let admin: pg.Pool;
    let release: () => Promise<void>;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'dev-catalogue-'));
      await writeDevCatalogue(dir, TODAY);
      const db = await useIsolatedDatabase('worker_catalogue_dev');
      release = db.release;
      pool = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
      admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 1 });
      await admin.query('TRUNCATE catalogue.item, catalogue.brand, catalogue.item_group CASCADE');
    }, 120_000);

    afterAll(async () => {
      rmSync(dir, { recursive: true, force: true });
      await Promise.all([pool.end(), admin.end()]);
      await release();
    });

    it('the dev catalogue syncs cleanly through the fixture source', async () => {
      const feed = JSON.parse(readFileSync(join(dir, 'feed.json'), 'utf8')) as CatalogueFeed;
      const run = await new CatalogueSync({
        pool,
        source: new FixtureCatalogueSource(dir, 'test'),
        log: createLogger({ write: () => undefined }, 'error'),
      }).run();
      expect(run).toMatchObject({ outcome: 'ok', items: 240, photos: { skipped: 0 } });
      const photos = feed.items
        .filter((i) => i.displayStatus === 'Enabled' && !['DORMANT'].includes(i.brand))
        .filter((i) => i.group !== 'SERVICE-SPARES')
        .reduce((n, i) => n + i.photos.length, 0);
      expect(run.outcome === 'ok' && run.photos.encoded).toBe(photos);
      const cats = await admin.query<{ category: string; n: number }>(
        `SELECT g.category, count(*)::int AS n FROM catalogue.item i
           JOIN catalogue.item_group g ON g.id = i.group_id GROUP BY 1 ORDER BY 1`,
      );
      expect(cats.rows.map((r) => r.category)).toEqual(['CE', 'IT', 'OTHER', 'SDA']);
    }, 120_000);
  });
});
