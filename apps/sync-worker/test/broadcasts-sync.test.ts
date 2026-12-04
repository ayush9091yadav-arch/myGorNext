import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import type { BroadcastsSource } from '../src/broadcasts/source.js';
import { BroadcastsSync } from '../src/broadcasts/sync.js';
import { createLogger } from '../src/logger.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Fixed clock: 2026-12-04 11:30 IST. Every firm and broadcast is synthetic.
const T0 = new Date('2026-12-04T06:00:00.000Z');
const HOUR = 3_600_000;
let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let firmA: string;
let firmB: string;
let firmOff: string;
const tag = `BC${Date.now().toString(36)}`;
const cardA = `${tag}-A`;
const cardB = `${tag}-B`;
const cardOff = `${tag}-OFF`;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_broadcasts');
  release = db.release;
  sync = new pg.Pool({ connectionString: db.urls.SYNC, max: 4 });
  admin = new pg.Pool({ connectionString: db.urls.ADMIN, max: 2 });
});
afterAll(async () => {
  await Promise.all([sync.end(), admin.end()]);
  await release();
});
beforeEach(async () => {
  lines.length = 0;
  await admin.query('TRUNCATE catalogue.notify_settings, audit.alert CASCADE');
  await admin.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
  await admin.query(`DELETE FROM core.firm WHERE card_code LIKE $1`, [`${tag}-%`]);
  const f = await admin.query<{ id: string; card_code: string }>(
    `INSERT INTO core.firm (card_code, name, group_key, active)
     VALUES ($1, 'A', $1, true), ($2, 'B', $2, true), ($3, 'Off', $3, false) RETURNING id, card_code`,
    [cardA, cardB, cardOff],
  );
  const id = (c: string) => f.rows.find((r) => r.card_code === c)!.id;
  firmA = id(cardA);
  firmB = id(cardB);
  firmOff = id(cardOff);
});

class Mem implements BroadcastsSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    return this.error ? Promise.reject(this.error) : Promise.resolve(structuredClone(this.value));
  }
}
const bc = (id: string, o: Record<string, unknown> = {}) => ({
  id,
  title: 'Orders cut-off today',
  text: 'Orders after 6 PM are processed the next working day.',
  opens: null,
  send_at: new Date(T0.getTime() - HOUR).toISOString(),
  expires_at: new Date(T0.getTime() + 20 * HOUR).toISOString(),
  card_codes: [cardA, cardB],
  ...o,
});
const feed = (broadcasts: unknown[]) => ({ v: 1, generated_at: T0.toISOString(), broadcasts });
function setup(value: unknown, now = T0) {
  const source = new Mem();
  source.value = value;
  const at = { now };
  return Object.assign(new BroadcastsSync({ pool: sync, source, log, now: () => at.now }), {
    source,
    at,
  });
}
const notes = async () =>
  (
    await admin.query<{
      firm_id: string;
      event_key: string;
      ref: string | null;
      name: string;
      body: string;
      opens: string;
      broadcast_type: string;
      fanned_out: boolean;
    }>(
      `SELECT firm_id, event_key, ref, name, body, opens, broadcast_type, fanned_out
         FROM dealer.notification WHERE kind = 'broadcast' AND firm_id = ANY($1)
        ORDER BY event_key, firm_id`,
      [[firmA, firmB, firmOff]],
    )
  ).rows;
const alerts = async (code: string) =>
  (
    await admin.query<{ detail: Record<string, unknown> }>(
      'SELECT detail FROM audit.alert WHERE code = $1',
      [code],
    )
  ).rows.map((r) => r.detail);

describe('BroadcastsSync', () => {
  it('makes one notice per active firm named by card code (unknown and inactive left out), to be fanned out', async () => {
    const s = setup(feed([bc('B1', { card_codes: [cardA, cardB, cardOff, 'NOBODY'] })]));
    expect(await s.run()).toEqual({ outcome: 'ok', broadcasts: 1, notices: 2, refused: 0 });
    const n = await notes();
    expect(n.map((x) => x.firm_id).sort()).toEqual([firmA, firmB].sort());
    expect(n[0]).toMatchObject({
      event_key: 'broadcast:B1',
      name: 'Orders cut-off today',
      body: 'Orders after 6 PM are processed the next working day.',
      opens: 'home',
      ref: null,
      broadcast_type: 'broadcast',
      fanned_out: false,
    });
  });

  it('is once per (broadcast id, firm): a rerun, a resend and an edited text change nothing', async () => {
    const s = setup(feed([bc('B1')]));
    await s.run();
    expect(await s.run()).toMatchObject({ notices: 0 });
    s.source.value = feed([bc('B1', { text: 'Edited text after sending' })]);
    expect(await s.run()).toMatchObject({ notices: 0 });
    expect((await notes()).map((x) => x.body)).toEqual([
      'Orders after 6 PM are processed the next working day.',
      'Orders after 6 PM are processed the next working day.',
    ]);
    // a firm added to the audience later gets it once
    s.source.value = feed([bc('B1', { card_codes: [cardA, cardB, cardOff] })]);
    expect(await s.run()).toMatchObject({ notices: 0 });
  });

  it('where a tap opens: home, product, brand, scheme or letter, with its code', async () => {
    await admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, broadcast_daily_cap) VALUES (true, now(), '{}', 10)`,
    );
    const s = setup(
      feed([
        bc('H', { opens: { kind: 'home', ref: null } }),
        bc('P', { opens: { kind: 'product', ref: 'ITEM-1' } }),
        bc('BR', { opens: { kind: 'brand', ref: 'HP' } }),
        bc('S', { opens: { kind: 'scheme', ref: 'SCH-2026-0042' } }),
        bc('L', { opens: { kind: 'letter', ref: 'LET-1' } }),
      ]),
    );
    await s.run();
    const byKey = new Map(
      (await notes()).filter((n) => n.firm_id === firmA).map((n) => [n.event_key, n]),
    );
    expect([...byKey.entries()].map(([k, n]) => [k, n.opens, n.ref]).sort()).toEqual(
      [
        ['broadcast:BR', 'brand', 'HP'],
        ['broadcast:H', 'home', null],
        ['broadcast:L', 'letter', 'LET-1'],
        ['broadcast:P', 'product', 'ITEM-1'],
        ['broadcast:S', 'scheme', 'SCH-2026-0042'],
      ].sort(),
    );
  });

  it('announcement and letter pushes (ids ann: and let:) are accepted and open Home or the letter', async () => {
    const s = setup(
      feed([
        bc('ann:ANN-2026-0007', { title: 'Holiday notice', text: 'Closed on Sunday.' }),
        bc('let:LET-2026-0003', {
          title: 'New letter',
          text: 'A new letter is ready.',
          opens: { kind: 'letter', ref: 'LET-2026-0003' },
        }),
      ]),
    );
    expect(await s.run()).toMatchObject({ outcome: 'ok', broadcasts: 2, notices: 4 });
    const a = (await notes()).filter((n) => n.firm_id === firmA);
    expect(a.map((n) => [n.event_key, n.broadcast_type, n.opens, n.ref])).toEqual([
      ['broadcast:ann:ANN-2026-0007', 'announcement', 'home', null],
      ['broadcast:let:LET-2026-0003', 'letter', 'letter', 'LET-2026-0003'],
    ]);
    await s.run();
    expect(await notes()).toHaveLength(4);
  });

  it('only a due, unexpired broadcast: send_at in the future waits; an expired one never goes', async () => {
    const s = setup(
      feed([
        bc('LATER', {
          send_at: new Date(T0.getTime() + 2 * HOUR).toISOString(),
          expires_at: new Date(T0.getTime() + 30 * HOUR).toISOString(),
        }),
        bc('GONE', {
          send_at: new Date(T0.getTime() - 30 * HOUR).toISOString(),
          expires_at: new Date(T0.getTime() - HOUR).toISOString(),
        }),
        bc('NOW'),
      ]),
    );
    expect(await s.run()).toMatchObject({ broadcasts: 1, notices: 2 });
    s.at.now = new Date(T0.getTime() + 3 * HOUR);
    expect(await s.run()).toMatchObject({ notices: 2 });
    expect((await notes()).map((n) => n.event_key)).toEqual([
      'broadcast:LATER',
      'broadcast:LATER',
      'broadcast:NOW',
      'broadcast:NOW',
    ]);
  });

  it('a broadcast sent more than 24 hours ago is never made, even while the feed still lists it unexpired', async () => {
    const s = setup(
      feed([
        bc('OLD', {
          send_at: new Date(T0.getTime() - 25 * HOUR).toISOString(),
          expires_at: new Date(T0.getTime() + 48 * HOUR).toISOString(),
        }),
        bc('DAY', { send_at: new Date(T0.getTime() - 23 * HOUR).toISOString() }),
      ]),
    );
    expect(await s.run()).toMatchObject({ outcome: 'ok', broadcasts: 1, notices: 2 });
    expect(new Set((await notes()).map((n) => n.event_key))).toEqual(new Set(['broadcast:DAY']));
  });

  it('a type GroNext switched off (push and in-app) makes no notice; push off alone still makes the in-app one', async () => {
    await admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, broadcast_daily_cap)
       VALUES (true, now(), $1::jsonb, 10)`,
      [
        JSON.stringify({
          broadcast: { push: false, in_app: false, show_amounts: false },
          announcement: { push: false, in_app: true, show_amounts: false },
        }),
      ],
    );
    const s = setup(feed([bc('OFF'), bc('ann:ANN-1')]));
    expect(await s.run()).toMatchObject({ outcome: 'ok', notices: 2 });
    expect(new Set((await notes()).map((n) => n.event_key))).toEqual(
      new Set(['broadcast:ann:ANN-1']),
    );
    // switched back on while still due: made on the next run
    await admin.query(`UPDATE catalogue.notify_settings SET types = '{}'`);
    expect(await s.run()).toMatchObject({ notices: 2 });
  });

  it('the cap keeps the earliest sent of the day, whatever the feed order', async () => {
    const s = setup(
      feed([
        bc('LATE', { send_at: new Date(T0.getTime() - HOUR).toISOString() }),
        bc('EARLY1', { send_at: new Date(T0.getTime() - 3 * HOUR).toISOString() }),
        bc('EARLY2', { send_at: new Date(T0.getTime() - 2 * HOUR).toISOString() }),
      ]),
    );
    await s.run();
    expect(new Set((await notes()).map((n) => n.event_key))).toEqual(
      new Set(['broadcast:EARLY1', 'broadcast:EARLY2']),
    );
  });

  it('a firm gets at most 2 broadcasts a day (the settings cap when set); one over the cap waits for the next day', async () => {
    const s = setup(
      feed([
        bc('B1'),
        bc('B2'),
        bc('B3', { expires_at: new Date(T0.getTime() + 40 * HOUR).toISOString() }),
      ]),
    );
    expect(await s.run()).toMatchObject({ notices: 4 });
    expect((await notes()).map((n) => n.event_key)).not.toContain('broadcast:B3');
    // the next IST day, still unexpired: it is made
    s.at.now = new Date(T0.getTime() + 20 * HOUR);
    expect(await s.run()).toMatchObject({ notices: 2 });
    expect((await notes()).filter((n) => n.event_key === 'broadcast:B3')).toHaveLength(2);
    // the settings' cap
    await admin.query(`DELETE FROM dealer.notification WHERE kind = 'broadcast'`);
    await admin.query(
      `INSERT INTO catalogue.notify_settings (id, synced_at, types, broadcast_daily_cap) VALUES (true, now(), '{}', 3)`,
    );
    const t = setup(feed([bc('C1'), bc('C2'), bc('C3'), bc('C4')]));
    expect(await t.run()).toMatchObject({ notices: 6 });
  });

  it('partner rules: a price, link, phone, NLC, stock, credit limit, firm or portal wording, or too long, is refused (one alert, ids only)', async () => {
    const bad = [
      bc('PRICE', { text: 'Pay ₹5,000 today' }),
      bc('LINK', { text: 'See https://example.test' }),
      bc('PHONE', { text: 'Call 9876543210' }),
      bc('NLC', { text: 'NLC drops tomorrow' }),
      bc('STOCK', { text: 'Stock is low' }),
      bc('CREDIT', { text: 'Your credit limit is raised' }),
      bc('FIRM', { text: 'Dear firm owner' }),
      bc('PORTAL', { text: 'The portal is updated' }),
      bc('LONG', { text: 'x'.repeat(181) }),
      bc('LONGTITLE', { title: 'y'.repeat(61) }),
    ];
    const s = setup(feed([bc('OK'), ...bad]));
    expect(await s.run()).toMatchObject({ outcome: 'ok', broadcasts: 1, refused: 10 });
    expect((await notes()).map((n) => n.event_key)).toEqual(['broadcast:OK', 'broadcast:OK']);
    expect(await alerts('broadcasts_text_refused')).toEqual([
      {
        ids: [
          'PRICE',
          'LINK',
          'PHONE',
          'NLC',
          'STOCK',
          'CREDIT',
          'FIRM',
          'PORTAL',
          'LONG',
          'LONGTITLE',
        ],
      },
    ]);
    expect(lines.join('')).not.toContain('example.test');
  });

  it('contract breaks reject the run with one alert a day: bad shape, unknown field, forbidden key, duplicate id, a bad opens', async () => {
    const run = async (value: unknown, reason: string) => {
      const s = setup(value);
      expect(await s.run()).toEqual({ outcome: 'rejected', reason });
      expect(await notes()).toEqual([]);
    };
    await run({ ...feed([bc('X')]), extra: 1 }, 'bad_shape');
    await run(feed([{ ...bc('X'), extra: 1 }]), 'bad_shape');
    await run(feed([{ ...bc('X'), nlc: 5 }]), 'forbidden_key');
    await run(feed([bc('X'), bc('X')]), 'duplicate_id');
    await run(feed([bc('X', { opens: { kind: 'product', ref: null } })]), 'bad_shape');
    await run(feed([bc('X', { opens: { kind: 'orders', ref: null } })]), 'bad_shape');
    await run(feed([bc('has space')]), 'bad_shape');
    await run(
      feed([bc('X', { expires_at: new Date(T0.getTime() - 5 * HOUR).toISOString() })]),
      'bad_shape',
    );
    expect(await alerts('broadcasts_feed_rejected')).toHaveLength(1);
    const e = setup(feed([]));
    e.source.error = new FeedRejected('bad_signature');
    expect(await e.run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    e.source.error = new Error('down');
    await expect(e.run()).rejects.toThrow('down');
  });
});
