import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import { FixtureSettingsSource, type SettingsSource } from '../src/settings/source.js';
import { SettingsSync } from '../src/settings/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

const NOW = new Date('2026-12-04T06:00:00.000Z');
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_settings');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 2 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE catalogue.notify_settings, audit.alert CASCADE');
});

class Mem implements SettingsSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    return this.error ? Promise.reject(this.error) : Promise.resolve(structuredClone(this.value));
  }
}
const type = (kind: string, push = true, in_app = true, show_amounts = false) => ({
  kind,
  push,
  in_app,
  show_amounts,
});
const feed = (o: Record<string, unknown> = {}) => ({
  v: 1,
  generated_at: '2026-12-04T05:55:00Z',
  notification_types: [
    type('invoice'),
    type('scheme_new', true, true, false),
    type('broadcast', false),
  ],
  quiet_hours: { start: '21:00', end: '09:00' },
  broadcast_daily_cap: 2,
  contact: null,
  ...o,
});
const setup = (value: unknown) => {
  const source = new Mem();
  source.value = value;
  return Object.assign(new SettingsSync({ pool: sync, source, log, now: () => NOW }), { source });
};
const row = async () =>
  (
    await admin.query(
      'SELECT types, quiet_from, quiet_to, broadcast_daily_cap FROM catalogue.notify_settings',
    )
  ).rows;
const alerts = async () =>
  (
    await admin.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit.alert WHERE code = 'settings_feed_rejected'`,
    )
  ).rows.map((r) => r.detail);

describe('SettingsSync', () => {
  it('stores the last good copy: types, quiet hours in minutes, the broadcast cap', async () => {
    const s = setup(feed({ broadcast_daily_cap: 3 }));
    expect(await s.run()).toEqual({ outcome: 'ok', types: 3 });
    expect(await row()).toEqual([
      {
        types: {
          invoice: { push: true, in_app: true, show_amounts: false },
          scheme_new: { push: true, in_app: true, show_amounts: false },
          broadcast: { push: false, in_app: true, show_amounts: false },
        },
        quiet_from: 1260,
        quiet_to: 540,
        broadcast_daily_cap: 3,
      },
    ]);
    // the next run replaces the copy
    s.source.value = feed({ notification_types: [type('order', false)], quiet_hours: null });
    await s.run();
    expect(await row()).toMatchObject([
      { types: { order: { push: false } }, quiet_from: null, quiet_to: null },
    ]);
  });

  it('defaults for optional fields: no quiet hours, a cap of 2, no contact', async () => {
    const f = feed();
    delete (f as Record<string, unknown>)['quiet_hours'];
    delete (f as Record<string, unknown>)['broadcast_daily_cap'];
    delete (f as Record<string, unknown>)['contact'];
    await setup(f).run();
    expect(await row()).toMatchObject([{ quiet_from: null, broadcast_daily_cap: 2 }]);
  });

  it('a bad document keeps the last good copy and raises one alert a day naming paths, never values', async () => {
    const s = setup(feed());
    await s.run();
    for (const bad of [
      feed({ extra: 1 }),
      feed({ v: 2 }),
      feed({ notification_types: [type('mystery')] }),
      feed({ quiet_hours: { start: '25:00', end: '09:00' } }),
      feed({ quiet_hours: { start: '09:00', end: '09:00' } }),
      feed({
        notification_types: [{ kind: 'invoice', push: 'yes', in_app: true, show_amounts: false }],
      }),
    ]) {
      s.source.value = bad;
      expect((await s.run()).outcome).toBe('rejected');
    }
    s.source.value = feed({ notification_types: [type('invoice'), type('invoice', false)] });
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'duplicate_kind' });
    expect(await row()).toMatchObject([
      { types: { broadcast: { push: false } }, quiet_from: 1260 },
    ]);
    expect(await alerts()).toHaveLength(1);
    expect(JSON.stringify(await alerts())).not.toContain('yes');
  });

  it('a document the source refuses is an alert; a network error just fails; both keep the copy', async () => {
    const s = setup(feed());
    await s.run();
    s.source.error = new FeedRejected('bad_signature');
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    s.source.error = new Error('down');
    await expect(s.run()).rejects.toThrow('down');
    expect(await row()).toHaveLength(1);
  });

  it('the fixture source reads settings.json in development and test only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'settings-'));
    try {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify(feed()));
      expect(await new FixtureSettingsSource(dir, 'test').feed()).toEqual(feed());
      expect(() => new FixtureSettingsSource(dir, 'production')).toThrow(/development or test/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
