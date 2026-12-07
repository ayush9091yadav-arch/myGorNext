import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpBroadcastsSource } from '../src/broadcasts/source.js';
import { BroadcastsSync } from '../src/broadcasts/sync.js';
import { FeedRejected, SourceUnavailable } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import { sign } from '../src/provisioning/signature.js';
import { HttpSettingsSource } from '../src/settings/source.js';
import { SettingsSync } from '../src/settings/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// The settings and broadcasts feeds over the catalogue feed's signed HTTP (CATALOGUE_KEYS): a bad
// signature, a stale one or a server error writes nothing and keeps the last good copy.
const KEY = Buffer.alloc(32, 7);
const KEYS = new Map([['k1', KEY]]);
const quiet = createLogger({ write: () => undefined }, 'error');

function signed(body: string, o: { key?: Buffer; ts?: number } = {}) {
  const ts = String(Math.floor((o.ts ?? Date.now()) / 1000));
  const eventId = randomUUID();
  return {
    'x-catalogue-key-id': 'k1',
    'x-catalogue-timestamp': ts,
    'x-catalogue-event-id': eventId,
    'x-catalogue-signature': sign(o.key ?? KEY, 'k1', ts, eventId, Buffer.from(body)),
  };
}
type Mode = 'good' | 'wrong_key' | 'stale' | 'unsigned' | 'down';
function server(body: () => string) {
  const state = { mode: 'good' as Mode };
  const fetch: typeof globalThis.fetch = () => {
    const b = body();
    switch (state.mode) {
      case 'good':
        return Promise.resolve(new Response(b, { status: 200, headers: signed(b) }));
      case 'wrong_key':
        return Promise.resolve(
          new Response(b, { status: 200, headers: signed(b, { key: Buffer.alloc(32, 9) }) }),
        );
      case 'stale':
        return Promise.resolve(
          new Response(b, { status: 200, headers: signed(b, { ts: Date.now() - 3_600_000 }) }),
        );
      case 'unsigned':
        return Promise.resolve(new Response(b, { status: 200 }));
      case 'down':
        return Promise.resolve(new Response('', { status: 503 }));
    }
  };
  return { state, fetch };
}

const settingsBody = (invoicePush: boolean) =>
  JSON.stringify({
    v: 1,
    generated_at: new Date().toISOString(),
    notification_types: [{ kind: 'invoice', push: invoicePush, in_app: true, show_amounts: false }],
    quiet_hours: { start: '21:00', end: '09:00' },
    broadcast_daily_cap: 3,
    contact: null,
  });

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
const card = `NFS${Date.now().toString(36)}`;

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_notify_feeds_source');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 3 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
  await admin.query(
    `INSERT INTO core.firm (card_code, name, group_key, active) VALUES ($1, 'NFS', $1, true)`,
    [card],
  );
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  await admin.query('TRUNCATE catalogue.notify_settings, audit.alert CASCADE');
  await admin.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
});

const row = async () =>
  (
    await admin.query<{ types: Record<string, { push: boolean }>; quiet_from: number | null }>(
      'SELECT types, quiet_from FROM catalogue.notify_settings',
    )
  ).rows;

describe('settings feed over signed HTTP', () => {
  it('a good document is stored; a wrong key, a stale or missing signature is rejected and the last good copy stays', async () => {
    let push = true;
    const srv = server(() => settingsBody(push));
    const job = new SettingsSync({
      pool: sync,
      source: new HttpSettingsSource({
        url: 'https://sc.example.test/s',
        keys: KEYS,
        fetch: srv.fetch,
      }),
      log: quiet,
    });
    expect(await job.run()).toEqual({ outcome: 'ok', types: 1 });
    expect(await row()).toEqual([
      { types: { invoice: { push: true, in_app: true, show_amounts: false } }, quiet_from: 1260 },
    ]);
    push = false; // what a forged or stale document would say
    for (const mode of ['wrong_key', 'stale', 'unsigned'] as const) {
      srv.state.mode = mode;
      const r = await job.run();
      expect(r.outcome, mode).toBe('rejected');
      expect((await row())[0]?.types.invoice?.push, mode).toBe(true);
    }
    expect(
      (await admin.query(`SELECT 1 FROM audit.alert WHERE code = 'settings_feed_rejected'`))
        .rowCount,
    ).toBe(1);
    // the server is down: the run fails, the copy stays
    srv.state.mode = 'down';
    await expect(job.run()).rejects.toBeInstanceOf(SourceUnavailable);
    expect((await row())[0]?.types.invoice?.push).toBe(true);
    // good again: the new copy replaces it
    srv.state.mode = 'good';
    expect(await job.run()).toEqual({ outcome: 'ok', types: 1 });
    expect((await row())[0]?.types.invoice?.push).toBe(false);
  });

  it('the source itself refuses a bad signature with FeedRejected', async () => {
    const srv = server(() => settingsBody(true));
    srv.state.mode = 'wrong_key';
    const e = await new HttpSettingsSource({
      url: 'https://sc.example.test/s',
      keys: KEYS,
      fetch: srv.fetch,
    })
      .feed()
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(FeedRejected);
  });
});

describe('broadcasts feed over signed HTTP', () => {
  it('a bad signature makes no notice (one alert); the good document then makes it', async () => {
    const now = new Date();
    const body = JSON.stringify({
      v: 1,
      generated_at: now.toISOString(),
      broadcasts: [
        {
          id: 'SIG-1',
          title: 'Holiday notice',
          text: 'Branches are closed on Sunday.',
          opens: { kind: 'home', ref: null },
          send_at: new Date(now.getTime() - 60_000).toISOString(),
          expires_at: new Date(now.getTime() + 3_600_000).toISOString(),
          card_codes: [card],
        },
      ],
    });
    const srv = server(() => body);
    const job = new BroadcastsSync({
      pool: sync,
      source: new HttpBroadcastsSource({
        url: 'https://sc.example.test/b',
        keys: KEYS,
        fetch: srv.fetch,
      }),
      log: quiet,
    });
    srv.state.mode = 'wrong_key';
    expect(await job.run()).toMatchObject({ outcome: 'rejected' });
    srv.state.mode = 'unsigned';
    expect(await job.run()).toMatchObject({ outcome: 'rejected' });
    expect(
      (await admin.query(`SELECT 1 FROM dealer.notification WHERE kind = 'broadcast'`)).rowCount,
    ).toBe(0);
    expect(
      (await admin.query(`SELECT 1 FROM audit.alert WHERE code = 'broadcasts_feed_rejected'`))
        .rowCount,
    ).toBe(1);
    srv.state.mode = 'down';
    await expect(job.run()).rejects.toBeInstanceOf(SourceUnavailable);
    srv.state.mode = 'good';
    expect(await job.run()).toMatchObject({ outcome: 'ok', notices: 1 });
    expect(await job.run()).toMatchObject({ outcome: 'ok', notices: 0 });
  });
});
