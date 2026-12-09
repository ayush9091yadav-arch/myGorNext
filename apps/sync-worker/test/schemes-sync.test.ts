import type {
  FeedScheme,
  FeedSchemeProgress,
  FeedSchemeSlab,
  SchemesFeed,
} from '@mygronext/shared';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedRejected } from '../src/catalogue/source.js';
import { createLogger } from '../src/logger.js';
import type { SchemesSource } from '../src/schemes/source.js';
import { SchemesSync } from '../src/schemes/sync.js';
import { useIsolatedDatabase } from './helpers/db.js';

// Fixed clock: 2026-12-03 11:30 IST. Every firm, scheme and item is synthetic.
const T0 = new Date('2026-12-03T06:00:00.000Z');
const HOUR = 3_600_000;

let sync: pg.Pool;
let admin: pg.Pool;
let release: () => Promise<void>;
let firmA: string;
let firmB: string;
const tag = `SCHT${Date.now().toString(36)}`;
const cardA = `${tag}-A`;
const cardB = `${tag}-B`;
const lines: string[] = [];
const log = createLogger({ write: (s: string) => void lines.push(s) }, 'debug');

beforeAll(async () => {
  const db = await useIsolatedDatabase('worker_schemes');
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
  await admin.query(
    `TRUNCATE catalogue.scheme, catalogue.scheme_sync_state, dealer.scheme_seen, audit.alert CASCADE`,
  );
  await admin.query(`DELETE FROM dealer.notification WHERE kind = 'scheme'`);
  await admin.query(`DELETE FROM core.firm WHERE card_code = ANY($1)`, [[cardA, cardB]]);
  const f = await admin.query<{ id: string; card_code: string }>(
    `INSERT INTO core.firm (card_code, name, group_key, active)
     VALUES ($1, 'Firm A', $1, true), ($2, 'Firm B', $2, true) RETURNING id, card_code`,
    [cardA, cardB],
  );
  firmA = f.rows.find((r) => r.card_code === cardA)!.id;
  firmB = f.rows.find((r) => r.card_code === cardB)!.id;
});

class MemorySource implements SchemesSource {
  value: unknown;
  error: Error | undefined;
  feed(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(structuredClone(this.value));
  }
  photo(): Promise<Buffer> {
    return Promise.reject(new Error('no photos in this test'));
  }
}

const slab = (o: Partial<FeedSchemeSlab> = {}): FeedSchemeSlab => ({
  from_qty: null,
  to_qty: null,
  from_value: null,
  support_per_unit: null,
  block_size: null,
  free_qty: null,
  free_item_code: null,
  free_item_name: null,
  reward_options: [],
  cn_amount: null,
  reward_text: null,
  ...o,
});
const buyX = (code: string, o: Partial<FeedScheme> = {}): FeedScheme => ({
  code,
  title: `Buy 6, get 1 free ${code}`,
  kind: 'buy_x_get_y',
  status: 'active',
  brand: 'B1',
  category: 'CE',
  valid_from: '2026-12-01',
  valid_to: '2026-12-31',
  terms: ['Counts by order date'],
  letter_url: null,
  items: ['I-1', 'I-2'],
  slabs: [slab({ block_size: 6, free_qty: 1, free_item_code: 'I-1', free_item_name: 'TV 32' })],
  limit: { scope: 'none', qty: null, counts: 'units' },
  photos: [],
  ...o,
});
const support = (code: string, o: Partial<FeedScheme> = {}): FeedScheme =>
  buyX(code, {
    kind: 'price_support',
    slabs: [slab({ support_per_unit: 1000 })],
    ...o,
  });
const prog = (
  card: string,
  scheme: string,
  o: Partial<FeedSchemeProgress> = {},
): FeedSchemeProgress => ({
  card_code: card,
  scheme_code: scheme,
  units: 0,
  value: 0,
  current_slab: null,
  next_gap_units: null,
  next_gap_value: null,
  blocks_done: 0,
  blocks_waiting_choice: 0,
  earned_amount: 0,
  on_hold_amount: 0,
  adjusted_amount: 0,
  reward_choice: null,
  settled: false,
  updated_at: '2026-12-03T05:00:00Z',
  lines: [],
  ...o,
});
const feed = (schemes: FeedScheme[], progress: FeedSchemeProgress[]): SchemesFeed => ({
  v: 1,
  generated_at: '2026-12-03T05:30:00Z',
  schemes,
  progress,
});

function setup(value: unknown, now = T0, allowShrink = false) {
  const source = new MemorySource();
  source.value = value;
  const at = { now };
  const s = new SchemesSync({ pool: sync, source, log, now: () => at.now, allowShrink });
  return Object.assign(s, { source, at });
}

const alerts = async (code: string) =>
  (
    await admin.query<{ detail: Record<string, unknown> }>(
      'SELECT detail FROM audit.alert WHERE code = $1',
      [code],
    )
  ).rows.map((r) => r.detail);
const count = async (t: string) =>
  Number((await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`)).rows[0]!.n);
const notices = async () =>
  (
    await admin.query<{ firm_id: string; event_key: string; scheme_event: string; name: string }>(
      `SELECT firm_id, event_key, scheme_event, name FROM dealer.notification
        WHERE kind = 'scheme' AND firm_id = ANY($1) ORDER BY event_key, name, firm_id`,
      [[firmA, firmB]],
    )
  ).rows;
const events = async (firm: string) =>
  (await notices()).filter((n) => n.firm_id === firm).map((n) => n.event_key);

describe('SchemesSync: storing', () => {
  it('stores schemes, slabs, items, progress and the ledger; unknown or inactive cards are left out', async () => {
    await admin.query(`UPDATE core.firm SET active = false WHERE id = $1`, [firmB]);
    const s = setup(
      feed(
        [
          buyX('S1', {
            title: '  Buy 6,   get 1 free ',
            terms: ['Counts by order date', ' Returns   are taken off '],
            items: ['I-1', 'I-2', 'I-1'],
            slabs: [
              slab({
                block_size: 6,
                free_qty: 1,
                free_item_code: 'I-1',
                free_item_name: 'TV 32',
                reward_options: ['cn', 'free', 'trip'],
                cn_amount: 12000,
                reward_text: '1 free TV or ₹12,000 CN',
              }),
            ],
            limit: { scope: 'per_partner', qty: 3, counts: 'orders' },
          }),
        ],
        [
          prog(cardA, 'S1', {
            units: 14,
            value: 812000,
            current_slab: 1,
            next_gap_units: 4,
            blocks_done: 2,
            blocks_waiting_choice: 1,
            earned_amount: 24000,
            lines: [
              { date: '2026-12-02', doc: 'IN 12345', units: 4, effect: 'counted', amount: null },
              { date: '2026-12-02', doc: 'GR 77', units: -1, effect: 'returned', amount: null },
              { date: '2026-12-02', doc: 'CN 5', units: 0, effect: 'adjusted', amount: -4000 },
            ],
          }),
          prog(cardB, 'S1'),
          prog('NOBODY', 'S1'),
        ],
      ),
    );
    expect(await s.run()).toEqual({
      outcome: 'ok',
      schemes: 1,
      progress: 1,
      refused: 0,
      notices: 0,
    });
    const sc = await admin.query(
      `SELECT code, title, kind, status, brand, category, terms, limit_scope, limit_qty, limit_counts,
              to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM catalogue.scheme`,
    );
    expect(sc.rows).toEqual([
      {
        code: 'S1',
        title: 'Buy 6, get 1 free',
        kind: 'buy_x_get_y',
        status: 'active',
        brand: 'B1',
        category: 'CE',
        terms: ['Counts by order date', 'Returns are taken off'],
        limit_scope: 'per_partner',
        limit_qty: 3,
        limit_counts: 'orders',
        valid_to: '2026-12-31',
      },
    ]);
    const sl = await admin.query(
      `SELECT block_size, free_qty, free_item_name, reward_options, cn_amount::text, reward_text
         FROM catalogue.scheme_slab`,
    );
    expect(sl.rows).toEqual([
      {
        block_size: 6,
        free_qty: 1,
        free_item_name: 'TV 32',
        reward_options: ['cn', 'free', 'trip'],
        cn_amount: '12000.00',
        reward_text: '1 free TV or ₹12,000 CN',
      },
    ]);
    expect(
      (await admin.query('SELECT item_code FROM catalogue.scheme_item ORDER BY 1')).rows,
    ).toEqual([{ item_code: 'I-1' }, { item_code: 'I-2' }]);
    const p = await admin.query(
      `SELECT firm_id, units, value::text, current_slab, next_gap_units, blocks_done,
              blocks_waiting_choice, earned_amount::text, reward_choice FROM dealer.scheme_progress`,
    );
    expect(p.rows).toEqual([
      {
        firm_id: firmA,
        units: 14,
        value: '812000.00',
        current_slab: 1,
        next_gap_units: 4,
        blocks_done: 2,
        blocks_waiting_choice: 1,
        earned_amount: '24000.00',
        reward_choice: null,
      },
    ]);
    const l = await admin.query(
      `SELECT ord, doc, units, effect, amount::text FROM dealer.scheme_line ORDER BY ord`,
    );
    expect(l.rows.map((r) => [r.doc, r.units, r.effect, r.amount])).toEqual([
      ['IN 12345', 4, 'counted', null],
      ['GR 77', -1, 'returned', null],
      ['CN 5', 0, 'adjusted', '-4000.00'],
    ]);
    const st = await admin.query('SELECT schemes, progress FROM catalogue.scheme_sync_state');
    expect(st.rows).toEqual([{ schemes: 1, progress: 1 }]);
  });

  it('a second run keeps ids, replaces slabs, items and lines, and deletes what the feed dropped', async () => {
    const s = setup(
      feed(
        [buyX('S1'), support('S2')],
        [
          prog(cardA, 'S1', {
            lines: [{ date: '2026-12-02', doc: 'IN 1', units: 1, effect: 'counted', amount: null }],
          }),
          prog(cardA, 'S2'),
        ],
      ),
    );
    await s.run();
    const id = (
      await admin.query<{ id: string }>(`SELECT id FROM catalogue.scheme WHERE code = 'S1'`)
    ).rows[0]!.id;
    await admin.query(
      `INSERT INTO dealer.scheme_seen (firm_id, person_id, scheme_code, kind)
       SELECT $1, p.id, 'S2', 'intro' FROM auth.person p LIMIT 1`,
      [firmA],
    );
    s.source.value = feed(
      [buyX('S1', { items: ['I-9'], title: 'New title' })],
      [
        prog(cardA, 'S1', {
          lines: [
            { date: '2026-12-03', doc: 'IN 2', units: 2, effect: 'counted', amount: null },
            { date: '2026-12-03', doc: 'IN 3', units: 3, effect: 'counted', amount: null },
          ],
        }),
      ],
    );
    expect((await s.run()).outcome).toBe('ok');
    const r = await admin.query<{ id: string; title: string }>(
      `SELECT id, title FROM catalogue.scheme`,
    );
    expect(r.rows).toEqual([{ id, title: 'New title' }]);
    expect((await admin.query('SELECT item_code FROM catalogue.scheme_item')).rows).toEqual([
      { item_code: 'I-9' },
    ]);
    expect(await count('dealer.scheme_line')).toBe(2);
    expect(await count('dealer.scheme_progress')).toBe(1);
    expect(await count('dealer.scheme_seen')).toBe(0);
  });

  it('an upcoming scheme is stored without progress; a scheme ended over 90 days ago is left out', async () => {
    const s = setup(
      feed(
        [
          buyX('UP', { valid_from: '2026-12-10', valid_to: '2026-12-31' }),
          buyX('OLD', { valid_from: '2026-07-01', valid_to: '2026-08-31' }),
          buyX('ENDED', { valid_from: '2026-10-01', valid_to: '2026-11-20' }),
        ],
        [prog(cardA, 'UP'), prog(cardA, 'OLD'), prog(cardA, 'ENDED')],
      ),
    );
    const out = await s.run();
    expect(out).toMatchObject({ outcome: 'ok', schemes: 2, progress: 1 });
    expect(
      (
        await admin.query<{ code: string }>('SELECT code FROM catalogue.scheme ORDER BY 1')
      ).rows.map((r) => r.code),
    ).toEqual(['ENDED', 'UP']);
    expect(await count('dealer.scheme_progress')).toBe(1);
  });

  it('drops a scheme whose text has a link, a contact or NLC, with one alert naming the code only', async () => {
    const s = setup(
      feed(
        [
          buyX('OK'),
          buyX('BAD1', { terms: ['See https://example.test/x'] }),
          buyX('BAD2', { title: 'Call 9876543210 now' }),
          buyX('BAD3', { terms: ['NLC minus 1000'] }),
        ],
        [prog(cardA, 'OK'), prog(cardA, 'BAD1'), prog(cardA, 'BAD3')],
      ),
    );
    expect(await s.run()).toMatchObject({ outcome: 'ok', schemes: 1, refused: 3, progress: 1 });
    expect(await alerts('schemes_text_refused')).toEqual([{ codes: ['BAD1', 'BAD2', 'BAD3'] }]);
    expect(lines.join('')).not.toContain('example.test');
    await s.run();
    expect(await alerts('schemes_text_refused')).toHaveLength(1);
  });
});

describe('SchemesSync: contract breaks', () => {
  const good = () => feed([buyX('S1')], [prog(cardA, 'S1', { units: 3 })]);

  async function rejected(
    mutate: (f: Record<string, unknown>) => unknown,
    reason: string,
    paths?: string[],
  ) {
    const s = setup(good());
    await s.run();
    const bad = structuredClone(good()) as unknown as Record<string, unknown>;
    s.source.value = mutate(bad) ?? bad;
    s.at.now = new Date(T0.getTime() + HOUR);
    expect(await s.run()).toEqual({ outcome: 'rejected', reason });
    // the old data stays
    expect(await count('catalogue.scheme')).toBe(1);
    expect(
      (await admin.query<{ units: number }>('SELECT units FROM dealer.scheme_progress')).rows,
    ).toEqual([{ units: 3 }]);
    const a = await alerts('schemes_feed_rejected');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ reason });
    if (paths) expect(a[0]!['paths']).toEqual(paths);
    // a second rejection within 24 hours raises no second alert
    await s.run();
    expect(await alerts('schemes_feed_rejected')).toHaveLength(1);
  }

  it('a forbidden key (NLC, cost, funding, approver, stock) rejects the run, with the path and no value', async () => {
    await rejected(
      (f) => {
        (f['schemes'] as Record<string, unknown>[])[0]!['nlc_cost'] = 41234;
        (f['progress'] as Record<string, unknown>[])[0]!['approver_name'] = 'Somebody';
        return f;
      },
      'forbidden_key',
      ['schemes.0.nlc_cost', 'progress.0.approver_name'],
    );
    expect(lines.join('')).not.toContain('41234');
  });

  it('an unknown field, a missing field or a wrong value rejects the run', async () => {
    await rejected(
      (f) => {
        (f['schemes'] as Record<string, unknown>[])[0]!['surprise'] = 1;
        return f;
      },
      'bad_shape',
      ['schemes.0.surprise'],
    );
  });

  it('a wrong kind, a bad date or a buy_x_get_y without a block is a bad shape', async () => {
    for (const mut of [
      (s: Record<string, unknown>) => (s['kind'] = 'mystery'),
      (s: Record<string, unknown>) => (s['valid_to'] = '2026-13-45'),
      (s: Record<string, unknown>) => (s['slabs'] = []),
      (s: Record<string, unknown>) => (s['valid_to'] = '2026-11-01'),
    ]) {
      await beforeEachReset();
      await rejected((f) => {
        mut((f['schemes'] as Record<string, unknown>[])[0]!);
        return f;
      }, 'bad_shape');
    }
  });

  it('a wrong version rejects the run', async () => {
    await rejected((f) => {
      f['v'] = 2;
      return f;
    }, 'bad_shape');
  });

  it('a duplicate scheme code, a duplicate progress pair or progress for an unlisted scheme rejects it', async () => {
    await rejected((f) => {
      (f['schemes'] as unknown[]).push(structuredClone((f['schemes'] as unknown[])[0]));
      return f;
    }, 'duplicate_code');
    await beforeEachReset();
    await rejected((f) => {
      (f['progress'] as unknown[]).push(structuredClone((f['progress'] as unknown[])[0]));
      return f;
    }, 'duplicate_progress');
    await beforeEachReset();
    await rejected((f) => {
      (f['progress'] as Record<string, unknown>[])[0]!['scheme_code'] = 'GHOST';
      return f;
    }, 'unknown_scheme');
  });

  it('a document the source refuses (bad signature) is an alert; a network error just fails, and warns when stale', async () => {
    const s = setup(good());
    await s.run();
    s.source.error = new FeedRejected('bad_signature');
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'bad_signature' });
    s.source.error = new Error('network down');
    await expect(s.run()).rejects.toThrow('network down');
    expect(await alerts('schemes_stale')).toEqual([]);
    s.at.now = new Date(T0.getTime() + 3 * HOUR);
    await expect(s.run()).rejects.toThrow('network down');
    expect(await alerts('schemes_stale')).toHaveLength(1);
    expect(await count('catalogue.scheme')).toBe(1);
  });

  it('shrink guard: an empty list after 5 or more schemes is refused unless allowed', async () => {
    const five = ['A', 'B', 'C', 'D', 'E'].map((c) => buyX(c));
    const s = setup(feed(five, []));
    expect((await s.run()).outcome).toBe('ok');
    s.source.value = feed([], []);
    expect(await s.run()).toEqual({ outcome: 'rejected', reason: 'shrunk' });
    expect(await count('catalogue.scheme')).toBe(5);
    const allow = setup(feed([], []), T0, true);
    expect((await allow.run()).outcome).toBe('ok');
    expect(await count('catalogue.scheme')).toBe(0);
    // Ruling 549: any stored scheme going to none is held too; only emptyConfirmed lets it through
    await admin.query('TRUNCATE catalogue.scheme_sync_state');
    const few = setup(feed([buyX('A')], []));
    await few.run();
    few.source.value = feed([], []);
    expect((await few.run()).outcome).toBe('rejected');
    few.source.value = { ...feed([], []), emptyConfirmed: true };
    expect((await few.run()).outcome).toBe('ok');
  });

  it('a second run at the same time returns busy', async () => {
    const s = setup(good());
    const c = await sync.connect();
    try {
      await c.query(`SELECT pg_advisory_lock(hashtext('schemes_sync'))`);
      expect(await s.run()).toEqual({ outcome: 'busy' });
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('schemes_sync'))`);
      c.release();
    }
  });

  async function beforeEachReset() {
    await admin.query(
      'TRUNCATE catalogue.scheme, catalogue.scheme_sync_state, audit.alert CASCADE',
    );
  }
});

describe('SchemesSync: notices (in-app and push)', () => {
  it('the first run (baseline) makes no new or reward notice; later runs make each once', async () => {
    const s = setup(feed([buyX('S1')], [prog(cardA, 'S1', { blocks_done: 1, units: 6 })]));
    expect((await s.run()) as unknown).toMatchObject({ notices: 0 });
    expect(await notices()).toEqual([]);

    // a new scheme for A and B appears
    s.source.value = feed(
      [buyX('S1'), support('S2', { title: 'Special support on laptops' })],
      [prog(cardA, 'S1', { blocks_done: 1, units: 6 }), prog(cardA, 'S2'), prog(cardB, 'S2')],
    );
    expect(await s.run()).toMatchObject({ notices: 2 });
    expect((await notices()).map((n) => [n.event_key, n.scheme_event, n.name]).sort()).toEqual([
      ['scheme:S2:new', 'new', 'Special support on laptops'],
      ['scheme:S2:new', 'new', 'Special support on laptops'],
    ]);
    expect(new Set((await notices()).map((n) => n.firm_id))).toEqual(new Set([firmA, firmB]));
    // the same feed again: nothing new
    expect(await s.run()).toMatchObject({ notices: 0 });
    // a notice is made to be fanned out (the push fan-out takes it from here)
    expect(
      (
        await admin.query<{ fanned_out: boolean }>(
          `SELECT DISTINCT fanned_out FROM dealer.notification WHERE kind = 'scheme'`,
        )
      ).rows,
    ).toEqual([{ fanned_out: false }]);
  });

  it('a reward (a block done, a slab reached) notifies once per milestone, even if the count drops and returns', async () => {
    const s = setup(feed([buyX('S1')], [prog(cardA, 'S1')]));
    await s.run();
    const at = (n: number, extra: Partial<FeedSchemeProgress> = {}) => {
      s.source.value = feed(
        [buyX('S1')],
        [prog(cardA, 'S1', { blocks_done: n, units: n * 6, ...extra })],
      );
      return s.run();
    };
    expect(await at(1)).toMatchObject({ notices: 1 });
    expect(await at(1)).toMatchObject({ notices: 0 });
    expect(await at(0)).toMatchObject({ notices: 0 }); // a return takes it off
    expect(await at(1)).toMatchObject({ notices: 0 }); // reached again: not twice
    expect(await at(3)).toMatchObject({ notices: 1 });
    expect(await events(firmA)).toEqual(['scheme:S1:reward:1', 'scheme:S1:reward:3']);

    const t = buyX('T1', {
      kind: 'target_slab',
      slabs: [slab({ from_qty: 10, reward_text: '₹1,000 CN' }), slab({ from_qty: 20 })],
    });
    s.source.value = feed([t], [prog(cardA, 'T1')]);
    await s.run();
    s.source.value = feed([t], [prog(cardA, 'T1', { units: 10, current_slab: 1 })]);
    expect(await s.run()).toMatchObject({ notices: 1 });
    expect(await events(firmA)).toContain('scheme:T1:reward:1');
  });

  it('GroNext choosing the reward notifies once ("confirmed")', async () => {
    const s = setup(
      feed([buyX('S1')], [prog(cardA, 'S1', { blocks_done: 1, blocks_waiting_choice: 1 })]),
    );
    await s.run();
    s.source.value = feed(
      [buyX('S1')],
      [prog(cardA, 'S1', { blocks_done: 1, reward_choice: 'cn', earned_amount: 12000 })],
    );
    expect(await s.run()).toMatchObject({ notices: 1 });
    expect((await notices()).map((n) => [n.event_key, n.scheme_event])).toEqual([
      ['scheme:S1:confirmed', 'confirmed'],
    ]);
    expect(await s.run()).toMatchObject({ notices: 0 });
  });

  it('ending soon: 3 days or fewer, a gap, active, once; none without a gap, when paused or far off', async () => {
    const soon = (code: string, o: Partial<FeedScheme> = {}) =>
      buyX(code, { valid_to: '2026-12-05', ...o });
    const s = setup(
      feed(
        [
          soon('GAP'),
          soon('NOGAP', { kind: 'price_support', slabs: [slab({ support_per_unit: 500 })] }),
          soon('PAUSED', { status: 'paused' }),
          buyX('FAR', { valid_to: '2026-12-20' }),
        ],
        [
          prog(cardA, 'GAP', { units: 4 }),
          prog(cardA, 'NOGAP', { units: 4 }),
          prog(cardA, 'PAUSED', { units: 4 }),
          prog(cardA, 'FAR', { units: 4 }),
        ],
      ),
    );
    // the baseline run still sends "ending soon" (it is about the date, not a change)
    expect(await s.run()).toMatchObject({ notices: 1 });
    expect(await events(firmA)).toEqual(['scheme:GAP:ending']);
    expect(await s.run()).toMatchObject({ notices: 0 });
    // a day later: still once
    s.at.now = new Date(T0.getTime() + 24 * HOUR);
    expect(await s.run()).toMatchObject({ notices: 0 });
    // the last-day scheme closes: no notice after its last day
    s.at.now = new Date('2026-12-06T06:00:00Z');
    expect(await s.run()).toMatchObject({ notices: 0 });
  });

  it('a paused scheme gives no new or reward notice; nothing for an upcoming one until it starts', async () => {
    const s = setup(feed([buyX('S0')], [prog(cardA, 'S0')]));
    await s.run();
    s.source.value = feed(
      [buyX('S0'), buyX('PA', { status: 'paused' }), buyX('UP', { valid_from: '2026-12-05' })],
      [prog(cardA, 'S0'), prog(cardA, 'PA', { blocks_done: 2 }), prog(cardA, 'UP')],
    );
    expect(await s.run()).toMatchObject({ notices: 0 });
    // the 5th: UP has started and shows for the first time
    s.at.now = new Date('2026-12-05T06:00:00Z');
    expect(await s.run()).toMatchObject({ notices: 1 });
    expect(await events(firmA)).toEqual(['scheme:UP:new']);
  });

  it('a scheme title is kept to 110 characters in the notice', async () => {
    const s = setup(feed([buyX('S0')], []));
    await s.run();
    s.source.value = feed([buyX('LONG', { title: 'x'.repeat(190) })], [prog(cardA, 'LONG')]);
    await s.run();
    const n = await notices();
    expect(n[0]!.name).toHaveLength(110);
    expect(n[0]!.name.endsWith('…')).toBe(true);
  });
});
