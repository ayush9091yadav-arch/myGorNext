import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BroadcastsFeed,
  SettingsFeed,
  broadcastForbiddenKeysIn,
  broadcastTextProblem,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FixtureBroadcastsSource } from '../src/broadcasts/source.js';
import { BroadcastsSync } from '../src/broadcasts/sync.js';
import { createLogger } from '../src/logger.js';
import { FixtureSettingsSource } from '../src/settings/source.js';
import { SettingsSync } from '../src/settings/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Sales Connect's sample documents (reports/2026-12-04-notify-feeds-sample.json, demo data only),
// one file per feed. They must parse with the strict contracts and sync. The broadcasts feed has no
// approval field: Sales Connect sends only due, sent items (no approval step).
const SAMPLES = new URL('./fixtures/sc-samples/', import.meta.url);
const read = (f: string): unknown => JSON.parse(readFileSync(new URL(f, SAMPLES), 'utf8'));
const NOW = new Date('2026-12-04T06:00:00.000Z');
const quiet = createLogger({ write: () => undefined }, 'error');

describe("Sales Connect's sample feeds (settings, broadcasts)", () => {
  it('parse with the strict contracts: no forbidden key, no refused text, no approval field', () => {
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
    // a Send notification has no prefix: type `broadcast`
    expect(b.broadcasts[0]?.id).toMatch(/^MGN-/);
  });

  describe('synced', () => {
    let dir: string;
    let pool: pg.Pool;
    let admin: pg.Pool;
    let release: () => Promise<void>;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'sc-samples-'));
      for (const f of ['settings.json', 'broadcasts.json'])
        copyFileSync(new URL(f, SAMPLES), join(dir, f));
      const db = await useIsolatedDatabase('worker_sc_samples');
      release = db.release;
      pool = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
      admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
      await admin.query('TRUNCATE catalogue.notify_settings, audit.alert CASCADE');
      await admin.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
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

    it('the settings sample syncs; the broadcasts sample makes one notice per named firm, opens Home', async () => {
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
