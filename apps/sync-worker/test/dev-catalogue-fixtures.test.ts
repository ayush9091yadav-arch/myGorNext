import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CatalogueFeed,
  BroadcastsFeed,
  OffersFeed,
  SchemesFeed,
  SettingsFeed,
  TeamFeed,
  broadcastTextProblem,
  schemeForbiddenKeysIn,
  schemeTextProblem,
  schemeTexts,
  plainTextProblem,
  stockKeysIn,
  teamNameProblem,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  devCatalogue,
  devBroadcasts,
  devOffers,
  devSchemes,
  devSettings,
  devTeam,
  writeDevCatalogue,
} from '../scripts/dev-catalogue-fixtures.ts';
import { FixtureCatalogueSource } from '../src/catalogue/source.js';
import { CatalogueSync } from '../src/catalogue/sync.js';
import { createLogger } from '../src/logger.js';
import { BroadcastsSync } from '../src/broadcasts/sync.js';
import { FixtureBroadcastsSource } from '../src/broadcasts/source.js';
import { FixtureOffersSource } from '../src/offers/source.js';
import { FixtureSchemesSource } from '../src/schemes/source.js';
import { SchemesSync } from '../src/schemes/sync.js';
import { FixtureSettingsSource } from '../src/settings/source.js';
import { SettingsSync } from '../src/settings/sync.js';
import { OffersSync } from '../src/offers/sync.js';
import { FixtureTeamSource } from '../src/team/source.js';
import { TeamSync } from '../src/team/sync.js';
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

  it('synthetic offers and bundles: valid, no stock key, over real fixture codes', () => {
    const { feed } = devCatalogue(TODAY);
    const offers = devOffers(TODAY, feed);
    expect(OffersFeed.parse(offers)).toEqual(offers);
    expect(stockKeysIn(offers)).toEqual([]);
    const codes = new Set(feed.items.map((i) => i.code));
    for (const b of offers.bundles) expect(codes.has(b.mainItem), b.code).toBe(true);
    for (const o of offers.offers)
      for (const l of o.lines) for (const i of l.items) expect(codes.has(i), o.code).toBe(true);
    // exactly two offers carry text the sync must refuse: a link (092), and "scheme" in GroNext's
    // own note (090; the brand's own text may say it, Ruling 337)
    const brand = { brandOfferText: true };
    const bad = offers.offers.filter(
      (o) =>
        (o.partnerNote !== null && plainTextProblem(o.partnerNote) !== null) ||
        [o.title, ...o.lines.map((l) => l.benefitText)].some(
          (t) => t !== null && plainTextProblem(t, brand) !== null,
        ),
    );
    expect(bad.map((o) => o.code)).toEqual(['BO-DEV-090', 'BO-DEV-092']);
    expect(devOffers(TODAY, feed)).toEqual(offers);
  });

  it('the demo schemes: valid, over real fixture codes, every kind and state, one the sync drops', () => {
    const { feed } = devCatalogue(TODAY);
    const schemes = devSchemes(TODAY, feed);
    expect(SchemesFeed.parse(schemes)).toEqual(schemes);
    expect(schemeForbiddenKeysIn(schemes)).toEqual([]);
    const codes = new Set(feed.items.map((i) => i.code));
    for (const sc of schemes.schemes)
      for (const i of sc.items) expect(codes.has(i), sc.code).toBe(true);
    expect(new Set(schemes.schemes.map((s) => s.kind))).toEqual(
      new Set(['price_support', 'buy_x_get_y', 'target_slab']),
    );
    expect(schemes.schemes.some((s) => s.status === 'paused')).toBe(true);
    expect(schemes.schemes.some((s) => s.valid_to < TODAY)).toBe(true);
    // one block waiting for GroNext's reward choice, one chosen, a return and an adjustment
    const rows = schemes.progress.filter((p) => p.scheme_code === 'SCH-DEV-002');
    expect(rows.some((p) => p.blocks_waiting_choice > 0 && p.reward_choice === null)).toBe(true);
    expect(rows.some((p) => p.reward_choice === 'cn')).toBe(true);
    expect(rows.flatMap((p) => p.lines.map((l) => l.effect))).toEqual(
      expect.arrayContaining(['returned', 'adjusted', 'free_piece', 'earned']),
    );
    // the one ending in 2 days has a gap
    const end = schemes.schemes.find((s) => s.code === 'SCH-DEV-004')!;
    expect(Date.parse(end.valid_to) - Date.parse(TODAY)).toBe(2 * 86_400_000);
    // exactly one scheme carries text the sync must refuse
    const bad = schemes.schemes.filter((s) =>
      schemeTexts(s).some((t) => schemeTextProblem(t) !== null),
    );
    expect(bad.map((s) => s.code)).toEqual(['SCH-DEV-090']);
    expect(devSchemes(TODAY, feed)).toEqual(schemes);
  });

  it('the demo settings and broadcasts: valid; one broadcast the sync must drop', () => {
    const { feed } = devCatalogue(TODAY);
    const settings = devSettings(TODAY);
    expect(SettingsFeed.parse(settings)).toEqual(settings);
    expect(settings.notification_types.every((t) => t.push && t.in_app && !t.show_amounts)).toBe(
      true,
    );
    const b = devBroadcasts(TODAY, feed);
    expect(BroadcastsFeed.parse(b)).toEqual(b);
    const refused = b.broadcasts.filter(
      (x) =>
        broadcastTextProblem(x.title, 60) !== null || broadcastTextProblem(x.text, 180) !== null,
    );
    expect(refused.map((x) => x.id)).toEqual(['BCN-DEV-0090']);
    expect(b.broadcasts.map((x) => x.id)).toEqual(
      expect.arrayContaining(['ann:ANN-DEV-0001', 'let:LET-DEV-0001']),
    );
    expect(devBroadcasts(TODAY, feed)).toEqual(b);
  });

  it('a synthetic team feed: names only, plain, the three dev firms and one unknown', () => {
    const team = devTeam(TODAY);
    expect(TeamFeed.parse(team)).toEqual(team);
    expect(stockKeysIn(team)).toEqual([]);
    expect(team.firms.map((f) => f.cardCode)).toEqual([
      'C-DEV-0001',
      'C-DEV-0002',
      'C-DEV-0003',
      'C-DEV-0099',
    ]);
    const names = team.firms.flatMap((f) => [
      f.salesPerson?.name,
      ...Object.values(f.territoryOwners ?? {}).map((o) => o?.name),
    ]);
    for (const n of names) if (n) expect(teamNameProblem(n), n).toBeNull();
    expect(JSON.stringify(team)).not.toMatch(/\d{6,}|phone|mobile|whatsapp/i);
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
      // Ruling 280: the "Other" group (CABLES) is not stored at all
      const shown = feed.items
        .filter((i) => i.displayStatus === 'Enabled' && !['DORMANT'].includes(i.brand))
        .filter((i) => i.group !== 'SERVICE-SPARES');
      const kept = shown.filter((i) => i.group !== 'CABLES');
      expect(kept.length).toBeLessThan(shown.length);
      expect(run).toMatchObject({ outcome: 'ok', items: kept.length, photos: { skipped: 0 } });
      const photos = kept.reduce((n, i) => n + i.photos.length, 0);
      expect(run.outcome === 'ok' && run.photos.encoded).toBe(photos);
      const cats = await admin.query<{ category: string; n: number }>(
        `SELECT g.category, count(*)::int AS n FROM catalogue.item i
           JOIN catalogue.item_group g ON g.id = i.group_id GROUP BY 1 ORDER BY 1`,
      );
      expect(cats.rows.map((r) => r.category)).toEqual(['CE', 'IT', 'SDA']);
      const offers = await new OffersSync({
        pool,
        source: new FixtureOffersSource(dir, 'test'),
        log: createLogger({ write: () => undefined }, 'error'),
        now: () => new Date(`${TODAY}T06:00:00Z`),
      }).run();
      // 12 live + 1 scheduled stored; expired dropped, the scheme-note and link ones refused
      expect(offers).toEqual({ outcome: 'ok', offers: 13, bundles: 6, refused: 2 });
      // the team feed: only firms the portal has (none here but those the test adds)
      await admin.query(
        `INSERT INTO core.firm (card_code, name, group_key, active)
         VALUES ('C-DEV-0001', 'Sample Electronics', 'dev', true) ON CONFLICT DO NOTHING`,
      );
      const team = await new TeamSync({
        pool,
        source: new FixtureTeamSource(dir, 'test'),
        log: createLogger({ write: () => undefined }, 'error'),
      }).run();
      expect(team).toMatchObject({ outcome: 'ok', refused: 0 });
      // the demo schemes, settings and broadcasts sync through their fixture sources
      await admin.query(
        `INSERT INTO core.firm (card_code, name, group_key, active)
         VALUES ('C-DEV-0002', 'Sample Appliances', 'dev', true), ('C-DEV-0003', 'Sample Digital', 'dev3', true)
         ON CONFLICT DO NOTHING`,
      );
      await admin.query("DELETE FROM dealer.notification WHERE kind IN ('broadcast', 'scheme')");
      await admin.query('TRUNCATE catalogue.scheme, catalogue.scheme_sync_state CASCADE');
      const quiet = createLogger({ write: () => undefined }, 'error');
      const now = () => new Date(`${TODAY}T06:00:00Z`);
      expect(
        await new SchemesSync({
          pool,
          source: new FixtureSchemesSource(dir, 'test'),
          log: quiet,
          now,
        }).run(),
      ).toMatchObject({ outcome: 'ok', schemes: 6, refused: 1, progress: 12 });
      expect(
        await new SettingsSync({
          pool,
          source: new FixtureSettingsSource(dir, 'test'),
          log: quiet,
          now,
        }).run(),
      ).toEqual({ outcome: 'ok', types: 16 });
      expect(
        await new BroadcastsSync({
          pool,
          source: new FixtureBroadcastsSource(dir, 'test'),
          log: quiet,
          now,
        }).run(),
      ).toMatchObject({ outcome: 'ok', broadcasts: 6, refused: 1, notices: 6 });
    }, 120_000);
  });
});
