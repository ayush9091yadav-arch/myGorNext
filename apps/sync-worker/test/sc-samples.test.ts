import { mkdtempSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BroadcastsFeed,
  SchemesFeed,
  SettingsFeed,
  broadcastForbiddenKeysIn,
  broadcastTextProblem,
  schemeForbiddenKeysIn,
  schemeTextProblem,
  schemeTexts,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BroadcastsSync } from '../src/broadcasts/sync.js';
import { FixtureBroadcastsSource } from '../src/broadcasts/source.js';
import { createLogger } from '../src/logger.js';
import { FixtureSchemesSource } from '../src/schemes/source.js';
import { SchemesSync } from '../src/schemes/sync.js';
import { FixtureSettingsSource } from '../src/settings/source.js';
import { SettingsSync } from '../src/settings/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Sales Connect's real sample documents (feature/scheme-master-feed, 04-12; demo data only), copied
// from reports/2026-12-04-*-sample.json. They must parse with the strict contracts and sync.
const SAMPLES = new URL('./fixtures/sc-samples/', import.meta.url);
const read = (f: string): unknown => JSON.parse(readFileSync(new URL(f, SAMPLES), 'utf8'));
const NOW = new Date('2026-12-04T06:00:00.000Z');
const quiet = createLogger({ write: () => undefined }, 'error');

describe("Sales Connect's sample feeds", () => {
  it('parse with the strict contracts: no forbidden key, no refused text, counts and opens as sent', () => {
    const schemes = SchemesFeed.parse(read('schemes.json'));
    expect(schemeForbiddenKeysIn(read('schemes.json'))).toEqual([]);
    for (const s of schemes.schemes) {
      expect(
        schemeTexts(s).filter((t) => schemeTextProblem(t) !== null),
        s.code,
      ).toEqual([]);
      expect(['units', 'orders']).toContain(s.limit.counts);
    }
    expect(new Set(schemes.schemes.map((s) => s.kind))).toEqual(
      new Set(['price_support', 'buy_x_get_y', 'target_slab']),
    );
    const settings = SettingsFeed.parse(read('settings.json'));
    expect(settings.notification_types).toHaveLength(16);
    expect(settings.contact).toBeNull();
    expect(settings.quiet_hours).toBeNull();
    const raw = read('broadcasts.json');
    expect(broadcastForbiddenKeysIn(raw)).toEqual([]);
    expect(JSON.stringify(raw)).not.toMatch(/approv/i);
    const b = BroadcastsFeed.parse(raw);
    for (const x of b.broadcasts) {
      expect(x.opens).not.toBeNull();
      expect(broadcastTextProblem(x.title, 60)).toBeNull();
      expect(broadcastTextProblem(x.text, 180)).toBeNull();
    }
    // a Send notification has no prefix: kind `broadcast`
    expect(b.broadcasts[0]?.id).toMatch(/^MGN-/);
  });

  describe('synced', () => {
    let dir: string;
    let pool: pg.Pool;
    let admin: pg.Pool;
    let release: () => Promise<void>;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'sc-samples-'));
      for (const f of ['schemes.json', 'settings.json', 'broadcasts.json'])
        copyFileSync(new URL(f, SAMPLES), join(dir, f));
      const db = await useIsolatedDatabase('worker_sc_samples');
      release = db.release;
      pool = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
      admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
      await admin.query(
        'TRUNCATE catalogue.scheme, catalogue.scheme_sync_state, catalogue.notify_settings, audit.alert CASCADE',
      );
      await admin.query(`DELETE FROM dealer.notification WHERE kind IN ('scheme', 'broadcast')`);
      await admin.query(
        `INSERT INTO core.firm (card_code, name, group_key, active)
         VALUES ('C-DEV-0001', 'Sample Electronics', 'dev', true),
                ('C-DEV-0002', 'Sample Appliances', 'dev', true)
         ON CONFLICT (card_code) DO UPDATE SET active = true`,
      );
    }, 60_000);
    afterAll(async () => {
      rmSync(dir, { recursive: true, force: true });
      await Promise.all([pool.end(), admin.end()]);
      await release();
    });

    it('the schemes sample syncs: every scheme kept, the progress rows and ledger lines stored', async () => {
      const feed = SchemesFeed.parse(read('schemes.json'));
      const run = await new SchemesSync({
        pool,
        source: new FixtureSchemesSource(dir, 'test'),
        log: quiet,
        now: () => NOW,
      }).run();
      const started = new Set(
        feed.schemes.filter((s) => s.valid_from <= '2026-12-04').map((s) => s.code),
      );
      const rows = feed.progress.filter((p) => started.has(p.scheme_code));
      expect(run).toMatchObject({
        outcome: 'ok',
        schemes: feed.schemes.length,
        refused: 0,
        progress: rows.length,
      });
      const lines = Number(
        (await admin.query<{ n: string }>('SELECT count(*) AS n FROM dealer.scheme_line')).rows[0]!
          .n,
      );
      expect(lines).toBe(rows.reduce((n, p) => n + p.lines.length, 0));
      const c = await admin.query<{ code: string; limit_counts: string }>(
        'SELECT code, limit_counts FROM catalogue.scheme',
      );
      for (const s of feed.schemes)
        expect(c.rows.find((r) => r.code === s.code)?.limit_counts, s.code).toBe(s.limit.counts);
      expect(
        await admin.query(`SELECT 1 FROM audit.alert WHERE code LIKE 'schemes_%'`),
      ).toMatchObject({ rowCount: 0 });
    });

    it('the settings sample syncs; the broadcasts sample makes one notice per named firm, kind broadcast, opens Home', async () => {
      expect(
        await new SettingsSync({
          pool,
          source: new FixtureSettingsSource(dir, 'test'),
          log: quiet,
          now: () => NOW,
        }).run(),
      ).toEqual({ outcome: 'ok', types: 16 });
      const run = await new BroadcastsSync({
        pool,
        source: new FixtureBroadcastsSource(dir, 'test'),
        log: quiet,
        now: () => NOW,
      }).run();
      expect(run).toMatchObject({ outcome: 'ok', broadcasts: 1, notices: 2, refused: 0 });
      const n = await admin.query<{ broadcast_type: string; opens: string; ref: string | null }>(
        `SELECT broadcast_type, opens, ref FROM dealer.notification WHERE kind = 'broadcast'`,
      );
      expect(n.rows).toEqual([
        { broadcast_type: 'broadcast', opens: 'home', ref: null },
        { broadcast_type: 'broadcast', opens: 'home', ref: null },
      ]);
      expect(await admin.query(`SELECT 1 FROM audit.alert`)).toMatchObject({ rowCount: 0 });
    });
  });
});
