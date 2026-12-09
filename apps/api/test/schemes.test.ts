import { randomUUID } from 'node:crypto';
import {
  SchemeCartHintResponse,
  SchemePopupsResponse,
  SchemeResponse,
  SchemesForItemResponse,
  SchemesResponse,
  istToday,
  type Role,
} from '@mygronext/shared';
import pg from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, ORIGIN } from './helpers.js';
import { CatalogueSeed } from './helpers/catalogue.js';
import { CHROME_UA, loginAs, Seeder, useIsolatedDatabase } from './helpers/session.js';

// GroNext Schemes: the partner reads of the Sales Connect schemes feed. Every firm, person,
// scheme and item is synthetic. The clock is fixed so "today", "days left" and "once a day" are exact.
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const PRICE: Role[] = ['owner', 'purchaser'];
const DAY = 86_400_000;
let clock = Date.parse('2026-12-03T06:00:00.000Z'); // 11:30 IST
const day = (n: number) => istToday(new Date(clock + n * DAY));
const tag = `SCHA${Date.now().toString(36)}`;
const code = (s: string) => `${tag}-${s}`;

let app: NestFastifyApplication;
let seed: Seeder;
let firmA: string;
let firmB: string;
let items: Map<string, string>;
let lap1Photo: string;

type Who = { id: string; cred: string; firm: string; role: Role };

function call(method: 'GET' | 'POST', url: string, cred: string | null, payload?: unknown) {
  const headers: Record<string, string> = { 'user-agent': CHROME_UA };
  if (cred !== null) headers['cookie'] = cred;
  if (method !== 'GET') {
    headers['x-portal-csrf'] = '1';
    headers['origin'] = ORIGIN;
  }
  return app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
  });
}

async function who(role: Role = 'owner', firm = firmA): Promise<Who> {
  const id = await seed.person();
  await seed.membership(id, firm, role);
  const cred = await loginAs(app, {
    personId: id,
    firmId: firm,
    role,
    kind: 'pc',
    deviceId: randomUUID(),
  });
  return { id, cred, firm, role };
}

interface SlabIn {
  fromQty?: number;
  toQty?: number;
  fromValue?: number;
  support?: number;
  block?: number;
  free?: number;
  freeName?: string;
  rewardText?: string;
  cn?: number;
}
interface SchemeIn {
  code: string;
  title?: string;
  kind?: 'price_support' | 'buy_x_get_y' | 'target_slab';
  status?: 'active' | 'paused';
  from?: string;
  to?: string;
  terms?: string[];
  items?: string[];
  slabs?: SlabIn[];
  limit?: { scope: string; qty: number | null };
  brand?: string;
  category?: string;
}
async function scheme(o: SchemeIn): Promise<string> {
  const kind = o.kind ?? 'buy_x_get_y';
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO catalogue.scheme (code, title, kind, status, brand, category, valid_from, valid_to,
                                   terms, limit_scope, limit_qty)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [
      o.code,
      o.title ?? `Scheme ${o.code}`,
      kind,
      o.status ?? 'active',
      o.brand ?? null,
      o.category ?? null,
      o.from ?? day(-10),
      o.to ?? day(20),
      o.terms ?? ['Counts by order date'],
      o.limit?.scope ?? 'none',
      o.limit?.qty ?? null,
    ],
  );
  const id = r.rows[0]!.id;
  const slabs: SlabIn[] =
    o.slabs ??
    (kind === 'buy_x_get_y'
      ? [{ block: 6, free: 1, freeName: '32" TV' }]
      : kind === 'price_support'
        ? [{ support: 1000 }]
        : [{ fromValue: 500000, rewardText: '₹10,000 credit note' }]);
  for (const [ord, s] of slabs.entries())
    await seed.sync.query(
      `INSERT INTO catalogue.scheme_slab (scheme_id, ord, from_qty, to_qty, from_value,
         support_per_unit, block_size, free_qty, free_item_name, reward_text, cn_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        ord,
        s.fromQty ?? null,
        s.toQty ?? null,
        s.fromValue ?? null,
        s.support ?? null,
        s.block ?? null,
        s.free ?? null,
        s.freeName ?? null,
        s.rewardText ?? null,
        s.cn ?? null,
      ],
    );
  for (const i of o.items ?? ['LAP-1', 'LAP-2'])
    await seed.sync.query('INSERT INTO catalogue.scheme_item VALUES ($1, $2)', [id, i]);
  return id;
}

interface ProgIn {
  units?: number;
  value?: number;
  slab?: number | null;
  gapUnits?: number | null;
  gapValue?: number | null;
  done?: number;
  waiting?: number;
  earned?: number;
  adjusted?: number;
  choice?: string | null;
  updated?: Date;
  lines?: { date: string; doc: string; units: number; effect: string; amount?: number | null }[];
}
async function progress(firm: string, schemeCode: string, o: ProgIn = {}): Promise<void> {
  const r = await seed.sync.query<{ id: string }>(
    `INSERT INTO dealer.scheme_progress (firm_id, scheme_id, units, value, current_slab,
       next_gap_units, next_gap_value, blocks_done, blocks_waiting_choice, earned_amount,
       adjusted_amount, reward_choice, updated_at)
     SELECT $1, s.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
       FROM catalogue.scheme s WHERE s.code = $2
     ON CONFLICT (firm_id, scheme_id) DO UPDATE SET units = EXCLUDED.units, value = EXCLUDED.value,
       current_slab = EXCLUDED.current_slab, next_gap_units = EXCLUDED.next_gap_units,
       next_gap_value = EXCLUDED.next_gap_value, blocks_done = EXCLUDED.blocks_done,
       blocks_waiting_choice = EXCLUDED.blocks_waiting_choice,
       earned_amount = EXCLUDED.earned_amount, adjusted_amount = EXCLUDED.adjusted_amount,
       reward_choice = EXCLUDED.reward_choice, updated_at = EXCLUDED.updated_at
     RETURNING id`,
    [
      firm,
      schemeCode,
      o.units ?? 0,
      o.value ?? 0,
      o.slab ?? null,
      o.gapUnits ?? null,
      o.gapValue ?? null,
      o.done ?? 0,
      o.waiting ?? 0,
      o.earned ?? 0,
      o.adjusted ?? 0,
      o.choice ?? null,
      o.updated ?? new Date(clock - 3_600_000),
    ],
  );
  await seed.sync.query('DELETE FROM dealer.scheme_line WHERE progress_id = $1', [r.rows[0]!.id]);
  for (const [ord, l] of (o.lines ?? []).entries())
    await seed.sync.query(
      `INSERT INTO dealer.scheme_line (progress_id, firm_id, ord, line_date, doc, units, effect, amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [r.rows[0]!.id, firm, ord, l.date, l.doc, l.units, l.effect, l.amount ?? null],
    );
}

/** A fresh session for the same person (the clock moved, so the old one may have expired). */
const relogin = (w: Who) =>
  loginAs(app, {
    personId: w.id,
    firmId: w.firm,
    role: w.role,
    kind: 'pc',
    deviceId: randomUUID(),
  });

const synced = (at = new Date(clock)) =>
  seed.sync.query(
    `INSERT INTO catalogue.scheme_sync_state (id, synced_at, schemes, progress) VALUES (true, $1, 0, 0)
     ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at`,
    [at],
  );

async function list(cred: string, q = '') {
  const r = await call('GET', `/v1/schemes${q}`, cred);
  expect(r.statusCode, r.body).toBe(200);
  return SchemesResponse.parse(r.json()).data.schemes;
}
async function popup(cred: string) {
  const r = await call('GET', '/v1/schemes/popups', cred);
  expect(r.statusCode, r.body).toBe(200);
  return SchemePopupsResponse.parse(r.json()).data.popup;
}
const markSeen = (cred: string, id: string) =>
  call('POST', `/v1/schemes/popups/${encodeURIComponent(id)}/seen`, cred);
async function hints(cred: string, lines?: { itemCode: string; units: number }[]) {
  const r = await call('POST', '/v1/schemes/cart-hint', cred, lines === undefined ? {} : { lines });
  expect(r.statusCode, r.body).toBe(200);
  return SchemeCartHintResponse.parse(r.json()).data.hints;
}

beforeAll(async () => {
  await useIsolatedDatabase('schemes_api');
  seed = await Seeder.open();
  app = await makeApp({}, undefined, { clock: { now: () => clock } });
  const cat = new CatalogueSeed(seed.sync);
  await cat.clear();
  await cat.brand('B1', 'Synthobrand', 'synthobrand');
  await cat.group('G1', 'Televisions', 'televisions', 'CE');
  items = await cat.items(
    ['LAP-1', 'LAP-2', 'LAP-3'].map((c, i) => ({
      code: c,
      name: `Synth TV ${i + 1}`,
      model: i === 2 ? '-' : `M-${i + 1}`,
      brand: 'B1',
      group: 'G1',
      createdOn: '2026-01-01',
      nlc: 50_000,
    })),
  );
  lap1Photo = await cat.photo(items.get('LAP-1')!, 0, 'scheme-photo');
  firmA = await seed.firm();
  firmB = await seed.firm();
});
beforeEach(async () => {
  clock = Date.parse('2026-12-03T06:00:00.000Z');
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await seed.sync.query('DELETE FROM dealer.scheme_seen');
  await seed.admin.query('DELETE FROM dealer.cart_line');
  await seed.admin.query('DELETE FROM dealer.cart');
  await synced();
});
afterAll(async () => {
  await seed.sync.query('DELETE FROM catalogue.scheme');
  await seed.sync.query('DELETE FROM catalogue.scheme_sync_state');
  await app.close();
  await seed.close();
});

describe('GET /v1/schemes', () => {
  it('two-dealer leak: schemes list shows only the schemes and progress of the session firm', async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('BOTH') });
    await scheme({ code: code('ONLYA') });
    await progress(firmA, code('BOTH'), { units: 14, done: 2, gapUnits: 4 });
    await progress(firmB, code('BOTH'), { units: 3 });
    await progress(firmA, code('ONLYA'));
    const la = await list(a.cred);
    const lb = await list(b.cred);
    expect(la.map((s) => s.code).sort()).toEqual([code('BOTH'), code('ONLYA')].sort());
    expect(lb.map((s) => s.code)).toEqual([code('BOTH')]);
    expect(la.find((s) => s.code === code('BOTH'))?.progress.units).toBe(14);
    expect(lb[0]?.progress.units).toBe(3);
    // another firm's scheme is a plain 404, and the answer never carries a firm, a card or a cost
    expect((await call('GET', `/v1/schemes/${code('ONLYA')}`, b.cred)).statusCode).toBe(404);
    const raw = (await call('GET', '/v1/schemes', a.cred)).body;
    expect(raw).not.toMatch(/firm_id|firmId|card_code|nlc|cost|funding|approver|internal/i);
  });

  it('role: only owner and purchaser read schemes; no session is 401', async () => {
    await scheme({ code: code('R') });
    await progress(firmA, code('R'));
    const routes: [string, string][] = [
      ['GET', '/v1/schemes'],
      ['GET', `/v1/schemes/${code('R')}`],
      ['GET', '/v1/schemes/popups'],
      ['GET', '/v1/schemes/for-item/LAP-1'],
      ['POST', '/v1/schemes/cart-hint'],
      ['POST', `/v1/schemes/popups/${code('R')}~intro/seen`],
    ];
    for (const role of ROLES) {
      const w = await who(role);
      for (const [m, url] of routes) {
        const r = await call(m as 'GET' | 'POST', url, w.cred, m === 'POST' ? {} : undefined);
        if (PRICE.includes(role)) expect(r.statusCode, `${role} ${m} ${url}`).toBeLessThan(300);
        else expect(r.statusCode, `${role} ${m} ${url}`).toBe(403);
      }
    }
    for (const [m, url] of routes)
      expect(
        (await call(m as 'GET' | 'POST', url, null, m === 'POST' ? {} : undefined)).statusCode,
      ).toBe(401);
  });

  it('shows price support as "Special support ₹1,000 / unit" and the reward as to be confirmed by GroNext until chosen', async () => {
    const w = await who();
    await scheme({ code: code('PS'), kind: 'price_support', brand: 'B1', category: 'CE' });
    await scheme({ code: code('BX') });
    await progress(firmA, code('PS'), { units: 9 });
    await progress(firmA, code('BX'), {
      units: 14,
      done: 2,
      waiting: 1,
      gapUnits: 4,
      earned: 24000,
    });
    const s = await list(w.cred);
    const ps = s.find((x) => x.code === code('PS'))!;
    expect(ps).toMatchObject({
      headline: 'Special support ₹1,000 / unit',
      status: 'active',
      brand: 'B1',
      category: 'CE',
      daysLeft: 20,
    });
    expect(ps.progress.fraction).toBeNull();
    expect(ps.progress.rewardText).toBeNull();
    const bx = s.find((x) => x.code === code('BX'))!;
    expect(bx.progress).toMatchObject({
      units: 14,
      blocksDone: 2,
      blocksWaitingChoice: 1,
      gapText: 'Add 4 more for 1 free',
      nextGapUnits: 4,
      rewardChoice: null,
      rewardText: 'Reward: to be confirmed by GroNext team',
      earnedAmount: 24000,
    });
    expect(bx.progress.fraction).toBeCloseTo(2 / 6);
    await progress(firmA, code('BX'), { units: 14, done: 2, choice: 'cn', gapUnits: 4 });
    const again = (await list(w.cred)).find((x) => x.code === code('BX'))!;
    expect(again.progress.rewardText).toBe('Reward: Credit note');
    expect(JSON.stringify(s)).not.toMatch(/nlc/i);
  });

  it('active and ended tabs; a paused scheme is shown as paused with no gap; an upcoming one is hidden', async () => {
    const w = await who();
    await scheme({ code: code('ACT') });
    await scheme({ code: code('PAU'), status: 'paused' });
    await scheme({ code: code('END1'), from: day(-40), to: day(-5) });
    await scheme({ code: code('END2'), from: day(-60), to: day(-20) });
    await scheme({ code: code('UP'), from: day(3), to: day(30) });
    for (const c of ['ACT', 'PAU', 'END1', 'END2', 'UP'])
      await progress(firmA, code(c), { units: 2 });
    const active = await list(w.cred);
    expect(active.map((s) => [s.code, s.status])).toEqual([
      [code('ACT'), 'active'],
      [code('PAU'), 'paused'],
    ]);
    expect(active[1]?.progress.gapText).toBeNull();
    const ended = await list(w.cred, '?tab=ended');
    expect(ended.map((s) => [s.code, s.status, s.daysLeft])).toEqual([
      [code('END1'), 'ended', null],
      [code('END2'), 'ended', null],
    ]);
    expect((await call('GET', '/v1/schemes?tab=bogus', w.cred)).statusCode).toBe(400);
    // an upcoming scheme is not there even by its code
    expect((await call('GET', `/v1/schemes/${code('UP')}`, w.cred)).statusCode).toBe(404);
  });

  it('closest to the next reward first; open before paused', async () => {
    const w = await who();
    await scheme({ code: code('FAR') });
    await scheme({ code: code('NEAR') });
    await scheme({ code: code('PAUSED'), status: 'paused' });
    await progress(firmA, code('FAR'), { units: 1, gapUnits: 5 });
    await progress(firmA, code('NEAR'), { units: 5, gapUnits: 1 });
    await progress(firmA, code('PAUSED'), { units: 5, gapUnits: 1 });
    expect((await list(w.cred)).map((s) => s.code)).toEqual([
      code('NEAR'),
      code('FAR'),
      code('PAUSED'),
    ]);
  });

  it('a scheme still to chase comes before one at its top slab or a flat support (Home shows the first three)', async () => {
    const w = await who();
    const ladder = [
      { fromQty: 5, rewardText: '₹1,000 credit note' },
      { fromQty: 10, rewardText: '₹3,000 credit note' },
    ];
    await scheme({ code: code('TOP'), kind: 'target_slab', slabs: ladder, to: day(15) });
    await scheme({ code: code('FLAT'), kind: 'price_support', to: day(10) });
    await scheme({ code: code('CHASE'), kind: 'target_slab', slabs: ladder, to: day(0) });
    await scheme({ code: code('FAR'), to: day(20) });
    await progress(firmA, code('TOP'), { units: 14, slab: 2 });
    await progress(firmA, code('FLAT'), { units: 3 });
    await progress(firmA, code('CHASE'), { units: 7, slab: 1, gapUnits: 3 });
    await progress(firmA, code('FAR'), { units: 1, gapUnits: 5 });
    expect((await list(w.cred)).map((s) => s.code)).toEqual([
      code('CHASE'),
      code('FAR'),
      code('FLAT'),
      code('TOP'),
    ]);
  });

  it('off: no schemes run (or one over 24 hours old) means empty lists, 404, no pop-up, no hints', async () => {
    const w = await who();
    await scheme({ code: code('X') });
    await progress(firmA, code('X'), { units: 2 });
    await synced(new Date(clock - 25 * 3_600_000));
    expect(await list(w.cred)).toEqual([]);
    expect((await call('GET', `/v1/schemes/${code('X')}`, w.cred)).statusCode).toBe(404);
    expect(await popup(w.cred)).toBeNull();
    expect(await hints(w.cred, [{ itemCode: 'LAP-1', units: 2 }])).toEqual([]);
    const chips = await call('GET', '/v1/schemes/for-item/LAP-1', w.cred);
    expect(SchemesForItemResponse.parse(chips.json()).data.schemes).toEqual([]);
    await seed.sync.query('DELETE FROM catalogue.scheme_sync_state');
    expect(await list(w.cred)).toEqual([]);
    expect((await call('GET', `/v1/schemes/${code('X')}`, w.cred)).statusCode).toBe(404);
    await synced(new Date(clock - 23 * 3_600_000));
    expect(await list(w.cred)).toHaveLength(1);
  });
});

describe('GET /v1/schemes/:code', () => {
  it('role: only owner and purchaser read a scheme detail', async () => {
    await scheme({ code: code('RD') });
    await progress(firmA, code('RD'));
    for (const role of ROLES) {
      const w = await who(role);
      expect((await call('GET', `/v1/schemes/${code('RD')}`, w.cred)).statusCode, role).toBe(
        PRICE.includes(role) ? 200 : 403,
      );
    }
    expect((await call('GET', `/v1/schemes/${code('RD')}`, null)).statusCode).toBe(401);
  });

  it('two-dealer leak: a scheme detail never shows another firm ledger or progress', async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('D') });
    await progress(firmA, code('D'), {
      units: 14,
      lines: [{ date: day(-2), doc: 'IN 11111', units: 4, effect: 'counted' }],
    });
    await progress(firmB, code('D'), {
      units: 2,
      lines: [{ date: day(-1), doc: 'IN 22222', units: 2, effect: 'counted' }],
    });
    const da = SchemeResponse.parse(
      (await call('GET', `/v1/schemes/${code('D')}`, a.cred)).json(),
    ).data;
    const db = SchemeResponse.parse(
      (await call('GET', `/v1/schemes/${code('D')}`, b.cred)).json(),
    ).data;
    expect(da.lines.map((l) => l.doc)).toEqual(['IN 11111']);
    expect(db.lines.map((l) => l.doc)).toEqual(['IN 22222']);
    expect(da.progress.units).toBe(14);
    expect(db.progress.units).toBe(2);
  });

  it('gives terms, slabs, the tracking ledger (newest first, with returns and adjustments) and a page of items', async () => {
    const w = await who();
    await scheme({
      code: code('FULL'),
      kind: 'target_slab',
      terms: ['Counts by order date', 'Returns in the period are taken off'],
      limit: { scope: 'per_partner', qty: 3 },
      slabs: [
        { fromValue: 500000, rewardText: '₹10,000 credit note', cn: 10000 },
        { fromValue: 1000000, rewardText: '₹25,000 credit note', cn: 25000 },
      ],
      items: ['LAP-1', 'LAP-2', 'LAP-3', 'NOT-IN-CATALOGUE'],
    });
    await progress(firmA, code('FULL'), {
      units: 7,
      value: 612000,
      slab: 1,
      gapValue: 388000,
      earned: 10000,
      adjusted: -4000,
      lines: [
        { date: day(-9), doc: 'IN 20001', units: 4, effect: 'counted' },
        { date: day(-2), doc: 'GR 3012', units: -1, effect: 'returned' },
        { date: day(-2), doc: 'CN 77', units: 0, effect: 'adjusted', amount: -4000 },
        { date: day(-1), doc: 'IN 20088', units: 3, effect: 'counted' },
      ],
    });
    const r = await call('GET', `/v1/schemes/${code('FULL')}?pageSize=2`, w.cred);
    expect(r.statusCode, r.body).toBe(200);
    const d = SchemeResponse.parse(r.json()).data;
    expect(d.terms).toEqual(['Counts by order date', 'Returns in the period are taken off']);
    expect(d.limit).toEqual({ scope: 'per_partner', units: 3, counts: 'units' });
    expect(d.slabs.map((s) => [s.label, s.reached])).toEqual([
      ['₹5,00,000 and above: ₹10,000 credit note', true],
      ['₹10,00,000 and above: ₹25,000 credit note', false],
    ]);
    expect(d.progress.gapText).toBe('₹3,88,000 more to the next slab: ₹25,000 credit note');
    expect(d.lines.map((l) => [l.doc, l.effect, l.effectLabel, l.amount])).toEqual([
      ['IN 20088', 'counted', 'Counted', null],
      ['GR 3012', 'returned', 'Returned', null],
      ['CN 77', 'adjusted', 'Adjusted for return', -4000],
      ['IN 20001', 'counted', 'Counted', null],
    ]);
    // only products in the catalogue; the model "-" is no model; paged
    expect(d.items).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(d.items.items.map((i) => i.name)).toEqual(['Synth TV 1', 'Synth TV 2']);
    expect(d.items.items[0]).toMatchObject({
      productId: items.get('LAP-1'),
      code: 'LAP-1',
      brand: 'Synthobrand',
      model: 'M-1',
      // the product's own photo, as the catalogue's cards give it; none: null
      photo: { id: lap1Photo },
    });
    expect(d.items.items[1]!.photo).toBeNull();
    const p2 = SchemeResponse.parse(
      (await call('GET', `/v1/schemes/${code('FULL')}?page=2&pageSize=2`, w.cred)).json(),
    ).data;
    expect(p2.items.items.map((i) => [i.name, i.model])).toEqual([['Synth TV 3', null]]);
    expect((await call('GET', `/v1/schemes/${code('FULL')}?pageSize=500`, w.cred)).statusCode).toBe(
      400,
    );
    expect((await call('GET', '/v1/schemes/bad%20code', w.cred)).statusCode).toBe(404);
    expect((await call('GET', '/v1/schemes/NOPE', w.cred)).statusCode).toBe(404);
  });

  it('an ended scheme still opens (the Ended tab) with its settled figures', async () => {
    const w = await who();
    await scheme({ code: code('OLD'), from: day(-40), to: day(-5) });
    await progress(firmA, code('OLD'), { units: 8, done: 2, choice: 'cn', earned: 36000 });
    const d = SchemeResponse.parse(
      (await call('GET', `/v1/schemes/${code('OLD')}`, w.cred)).json(),
    ).data;
    expect(d.status).toBe('ended');
    expect(d.daysLeft).toBeNull();
    expect(d.progress.gapText).toBeNull();
    expect(d.progress.rewardText).toBe('Reward: Credit note');
  });
});

describe('GET /v1/schemes/for-item/:code', () => {
  it('role: only owner and purchaser read the product chip', async () => {
    for (const role of ROLES) {
      const w = await who(role);
      expect((await call('GET', '/v1/schemes/for-item/LAP-1', w.cred)).statusCode, role).toBe(
        PRICE.includes(role) ? 200 : 403,
      );
    }
    expect((await call('GET', '/v1/schemes/for-item/LAP-1', null)).statusCode).toBe(401);
  });

  it('the product page asks by the product id: a uuid is read as the product, an unknown one gives nothing', async () => {
    const w = await who('owner', firmA);
    await scheme({ code: code('ID') });
    await progress(firmA, code('ID'), { units: 8, gapUnits: 4 });
    const item = await seed.admin.query<{ id: string }>(
      `SELECT id::text AS id FROM catalogue.item WHERE code = 'LAP-1'`,
    );
    const byId = await call('GET', `/v1/schemes/for-item/${item.rows[0]!.id}`, w.cred);
    const byCode = await call('GET', '/v1/schemes/for-item/LAP-1', w.cred);
    expect(byId.statusCode).toBe(200);
    expect(SchemesForItemResponse.parse(byId.json()).data.schemes).toEqual(
      SchemesForItemResponse.parse(byCode.json()).data.schemes,
    );
    expect(SchemesForItemResponse.parse(byId.json()).data.schemes.length).toBeGreaterThan(0);
    const gone = await call(
      'GET',
      '/v1/schemes/for-item/00000000-0000-4000-8000-000000000000',
      w.cred,
    );
    expect(SchemesForItemResponse.parse(gone.json()).data.schemes).toEqual([]);
  });

  it("two-dealer leak: the product chip lists only the session firm's live schemes for the product", async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('C1') });
    await scheme({ code: code('C2'), kind: 'price_support' });
    await scheme({ code: code('PAUSED'), status: 'paused' });
    await scheme({ code: code('OTHER'), items: ['LAP-3'] });
    await progress(firmA, code('C1'), { units: 8, gapUnits: 4 });
    await progress(firmA, code('C2'), { units: 1 });
    await progress(firmA, code('PAUSED'));
    await progress(firmA, code('OTHER'));
    await progress(firmB, code('C2'));
    const chips = async (cred: string, item: string) =>
      SchemesForItemResponse.parse((await call('GET', `/v1/schemes/for-item/${item}`, cred)).json())
        .data.schemes;
    const ca = await chips(a.cred, 'LAP-1');
    // biggest reward first (ruling 07-12-2026): ₹1,000 support before a free piece of no stated value
    expect(ca.map((c) => [c.code, c.chipText])).toEqual([
      [code('C2'), 'Special support ₹1,000 / unit'],
      [code('C1'), 'Add 4 more for 1 free'],
    ]);
    expect((await chips(b.cred, 'LAP-1')).map((c) => c.code)).toEqual([code('C2')]);
    expect((await chips(a.cred, 'LAP-3')).map((c) => c.code)).toEqual([code('OTHER')]);
    expect(await chips(a.cred, 'UNKNOWN-ITEM')).toEqual([]);
  });
});

describe('GET /v1/schemes/for-item/:code: the biggest reward first (ruling 07-12-2026)', () => {
  it('orders the chips by reward value, not by progress: support per unit, CN per block, top slab CN', async () => {
    const a = await who('owner', firmA);
    await scheme({ code: code('SUP400'), kind: 'price_support', slabs: [{ support: 400 }] });
    await scheme({ code: code('SUP1500'), kind: 'price_support', slabs: [{ support: 1500 }] });
    await scheme({
      code: code('FOC'),
      slabs: [{ block: 10, free: 1, freeName: '170L', cn: 10000 }],
    });
    await scheme({
      code: code('TARGET'),
      kind: 'target_slab',
      slabs: [
        { fromQty: 10, cn: 5000, rewardText: '₹5,000 credit note' },
        { fromQty: 40, cn: 30000, rewardText: '₹30,000 credit note' },
      ],
    });
    await progress(firmA, code('SUP400'), { units: 6 });
    await progress(firmA, code('SUP1500'), { units: 2 });
    await progress(firmA, code('FOC'), { units: 9, gapUnits: 1 });
    await progress(firmA, code('TARGET'));
    const r = SchemesForItemResponse.parse(
      (await call('GET', '/v1/schemes/for-item/LAP-1', a.cred)).json(),
    ).data.schemes;
    expect(r.map((c) => c.code)).toEqual([
      code('TARGET'),
      code('FOC'),
      code('SUP1500'),
      code('SUP400'),
    ]);
  });
});

describe('the achieved cycle on the card (ruling 07-12-2026)', () => {
  it('a block just completed reads as earned with the next block, not "Add 6 more for 1 free"', async () => {
    const w = await who();
    await scheme({ code: code('DONE') });
    await progress(firmA, code('DONE'), {
      units: 6,
      done: 1,
      gapUnits: 6,
      choice: 'cn',
      earned: 1,
    });
    const c = (await list(w.cred)).find((x) => x.code === code('DONE'))!;
    expect(c.progress.gapText).toBe('1 reward earned. Add 6 more for the next 1 free');
    expect(c.progress.fraction).toBe(1);
    expect(c.progress.rewardText).toBe('Reward: Credit note');
  });
});

describe('POST /v1/schemes/cart-hint', () => {
  it('two-dealer leak: the hint counts the session firm progress and the session person cart only', async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('H') });
    await progress(firmA, code('H'), { units: 14, done: 2, gapUnits: 4 });
    await progress(firmB, code('H'), { units: 0 });
    const lines = [{ itemCode: 'LAP-1', units: 2 }];
    expect((await hints(a.cred, lines))[0]).toMatchObject({
      schemeCode: code('H'),
      text: 'Add 2 more for 1 free',
      cartUnits: 2,
      gapUnits: 2,
    });
    expect((await hints(b.cred, lines))[0]).toMatchObject({
      text: 'Add 4 more for 1 free'.replace('4', '4'),
      cartUnits: 2,
    });
    // b stands at 0 of 6: two in the cart leave 4
    expect((await hints(b.cred, lines))[0]?.gapUnits).toBe(4);
  });

  it('role: every price role gets the hint; the cart can be given as lines or read from the stored cart', async () => {
    for (const role of PRICE) {
      const w = await who(role);
      await scheme({ code: code(`R${role}`) });
      await progress(firmA, code(`R${role}`), { units: 14, done: 2, gapUnits: 4 });
      const h = await hints(w.cred, [{ itemCode: 'LAP-2', units: 4 }]);
      expect(h.find((x) => x.schemeCode === code(`R${role}`))?.earnsNow).toBe(
        'Your cart earns 1 free 32" TV',
      );
    }
    const w = await who();
    await seed.admin.query('DELETE FROM catalogue.scheme');
    await scheme({ code: code('S') });
    await progress(firmA, code('S'), { units: 8, done: 1, gapUnits: 4 });
    expect(await hints(w.cred)).toEqual([]); // nothing in the cart
    const cart = await seed.admin.query<{ id: string }>(
      'INSERT INTO dealer.cart (firm_id, person_id) VALUES ($1, $2) RETURNING id',
      [firmA, w.id],
    );
    await seed.admin.query(
      `INSERT INTO dealer.cart_line (cart_id, firm_id, item_code, units) VALUES ($1, $2, 'LAP-1', 3), ($1, $2, 'LAP-2', 2), ($1, $2, 'LAP-3', 4)`,
      [cart.rows[0]!.id, firmA],
    );
    const h = await hints(w.cred);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({
      cartUnits: 5,
      earnsNow: 'Your cart earns 1 free 32" TV',
      gapUnits: 5,
    });
    expect(h[0]?.text).toBe(
      'Your cart earns 1 free 32" TV (5 in cart + 2 already counted). Add 5 more for the next 1 free',
    );
    expect(h[0]?.shortText).toBe('1 free earned \u00b7 add 5 more for the next');
    expect(h[0]?.note).toBe('7 counted (2 from earlier bills)');
  });

  it('value targets count the cart at catalogue prices; unknown products count for nothing', async () => {
    const w = await who();
    await scheme({
      code: code('V'),
      kind: 'target_slab',
      slabs: [
        { fromValue: 500000, rewardText: '₹10,000 credit note' },
        { fromValue: 1000000, rewardText: '₹25,000 credit note' },
      ],
    });
    await progress(firmA, code('V'), { units: 7, value: 612000, slab: 1, gapValue: 388000 });
    // 2 x 50,000 = 100,000 on top of 612,000
    const v = (
      await hints(w.cred, [
        { itemCode: 'LAP-1', units: 2 },
        { itemCode: 'GHOST', units: 9 },
      ])
    ).find((x) => x.schemeCode === code('V'))!;
    expect(v).toMatchObject({
      cartUnits: 2,
      gapValue: 288000,
      text: '₹2,88,000 more to the next slab: ₹25,000 credit note',
    });
    const only = await hints(w.cred, [{ itemCode: 'GHOST', units: 3 }]);
    expect(only).toEqual([]);
  });

  it('price support says what the cart earns; a bad body is 400', async () => {
    const w = await who();
    await scheme({ code: code('PS'), kind: 'price_support' });
    await progress(firmA, code('PS'));
    const h = (await hints(w.cred, [{ itemCode: 'LAP-1', units: 3 }]))[0]!;
    expect(h.text).toBe('Special support ₹1,000 / unit on 3 in your cart');
    expect(h.fraction).toBeNull();
    for (const bad of [{ lines: [{ itemCode: 'LAP-1', units: 0 }] }, { lines: 'x' }, { extra: 1 }])
      expect((await call('POST', '/v1/schemes/cart-hint', w.cred, bad)).statusCode).toBe(400);
  });
});

describe('GET /v1/schemes/popups', () => {
  it('two-dealer leak: pop-ups come from the session firm schemes only and each person has their own record', async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('P') });
    await scheme({ code: code('ONLYA') });
    await progress(firmA, code('P'));
    await progress(firmB, code('P'));
    await progress(firmA, code('ONLYA'));
    expect((await markSeen(b.cred, `${code('ONLYA')}~intro`)).statusCode).toBe(404);
    expect((await markSeen(a.cred, `${code('P')}~intro`)).statusCode).toBe(204);
    // firm B's person still has the intro for the same scheme; so does another person of firm A
    expect((await popup(b.cred))?.id).toBe(`${code('P')}~intro`);
    const a2 = await who('purchaser', firmA);
    expect((await popup(a2.cred))?.id).toBeTruthy();
    const rows = await seed.admin.query('SELECT firm_id, person_id FROM dealer.scheme_seen');
    expect(rows.rows).toEqual([{ firm_id: firmA, person_id: a.id }]);
  });

  it('a new scheme shows its intro once per person; seen, it never returns; another person still gets it', async () => {
    const w = await who();
    const w2 = await who('purchaser');
    await scheme({ code: code('N'), title: 'LED TV: buy 6, get 1 free' });
    await progress(firmA, code('N'));
    const p = (await popup(w.cred))!;
    expect(p).toMatchObject({
      id: `${code('N')}~intro`,
      kind: 'intro',
      title: 'New scheme for you',
      schemeTitle: 'LED TV: buy 6, get 1 free',
      link: { page: 'scheme', code: code('N') },
    });
    expect(p.body).toContain('Valid till');
    expect((await popup(w.cred))?.id).toBe(p.id); // until dismissed it is still pending
    expect((await markSeen(w.cred, p.id)).statusCode).toBe(204);
    expect((await markSeen(w.cred, p.id)).statusCode).toBe(204); // idempotent
    expect(await popup(w.cred)).toBeNull();
    clock += 5 * DAY;
    await synced();
    expect(await popup(await relogin(w))).toBeNull();
    expect((await popup(await relogin(w2)))?.id).toBe(p.id);
  });

  it('never more than one pop-up per call, in the order milestone, ending soon, intro; each shown pop-up is then gone', async () => {
    const w = await who();
    await scheme({ code: code('INTRO'), from: day(-1) });
    await scheme({ code: code('END'), to: day(2) });
    await scheme({ code: code('MILE') });
    await progress(firmA, code('INTRO'));
    await progress(firmA, code('END'), { units: 4, gapUnits: 2 });
    await progress(firmA, code('MILE'), { units: 6, done: 1, waiting: 1, gapUnits: 6 });
    const order: string[] = [];
    for (let i = 0; i < 8; i++) {
      const p = await popup(w.cred);
      if (p === null) break;
      order.push(`${p.kind}:${p.schemeCode.slice(tag.length + 1)}`);
      expect((await markSeen(w.cred, p.id)).statusCode).toBe(204);
    }
    // the two intros are the remaining ones: END and MILE also have not shown their intro yet
    expect(order.slice(0, 2)).toEqual(['milestone:MILE', 'ending_soon:END']);

    expect(order.slice(2).every((x) => x.startsWith('intro:'))).toBe(true);
    expect(order).toHaveLength(5);
    expect(new Set(order).size).toBe(5);
  });

  it('"Scheme ends today" comes before a milestone (ruling 07-12-2026); 1-3 days left still after it', async () => {
    const w = await who();
    await scheme({ code: code('TODAY'), to: day(0) });
    await scheme({ code: code('SOON'), to: day(2) });
    await scheme({ code: code('MILE') });
    await progress(firmA, code('TODAY'), { units: 4, gapUnits: 2 });
    await progress(firmA, code('SOON'), { units: 4, gapUnits: 2 });
    await progress(firmA, code('MILE'), { units: 6, done: 1, waiting: 1, gapUnits: 6 });
    const order: string[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await popup(w.cred);
      if (p === null) break;
      order.push(`${p.kind}:${p.schemeCode.slice(tag.length + 1)}:${p.title}`);
      expect((await markSeen(w.cred, p.id)).statusCode).toBe(204);
    }
    expect(order).toEqual([
      'ending_soon:TODAY:Scheme ends today',
      'milestone:MILE:Reward reached',
      'ending_soon:SOON:Scheme ends in 2 days',
    ]);
  });

  it('a milestone (block done, slab reached) shows once; the next one shows when reached; a seen milestone covers lower ones', async () => {
    const w = await who();
    await scheme({ code: code('M') });
    await progress(firmA, code('M'), { units: 6, done: 1, waiting: 1 });
    await markSeen(w.cred, `${code('M')}~intro`);
    const m1 = (await popup(w.cred))!;
    expect(m1).toMatchObject({ id: `${code('M')}~m1`, kind: 'milestone', title: 'Reward reached' });
    expect(m1.body).toBe(`Scheme ${code('M')}. Reward: to be confirmed by GroNext team.`);
    await markSeen(w.cred, m1.id);
    expect(await popup(w.cred)).toBeNull();
    await progress(firmA, code('M'), { units: 18, done: 3, waiting: 2 });
    expect((await popup(w.cred))?.id).toBe(`${code('M')}~m3`);
    await markSeen(w.cred, `${code('M')}~m3`);
    // m2 was skipped over and never shows
    expect(await popup(w.cred)).toBeNull();
    // returns lower the count and it comes back: not shown twice
    await progress(firmA, code('M'), { units: 6, done: 1 });
    expect(await popup(w.cred)).toBeNull();
    await progress(firmA, code('M'), { units: 18, done: 3 });
    expect(await popup(w.cred)).toBeNull();
    // a slab scheme: reaching slab 1 is a milestone
    await scheme({ code: code('T'), kind: 'target_slab' });
    await progress(firmA, code('T'), { units: 7, value: 612000, slab: 1, gapValue: 388000 });
    await markSeen(w.cred, `${code('T')}~intro`);
    expect(await popup(w.cred)).toMatchObject({ id: `${code('T')}~m1`, title: 'Slab reached' });
  });

  it('ending soon: 3 days or fewer with a gap, at most once a day; none without a gap, when paused or far off', async () => {
    const w = await who();
    await scheme({ code: code('E'), to: day(3) });
    await progress(firmA, code('E'), { units: 4, gapUnits: 2 });
    await markSeen(w.cred, `${code('E')}~intro`);
    const e = (await popup(w.cred))!;
    expect(e).toMatchObject({
      kind: 'ending_soon',
      title: 'Scheme ends in 3 days',
      id: `${code('E')}~e20261203`,
    });
    expect(e.body).toBe(`Scheme ${code('E')}. Add 2 more for 1 free.`);
    await markSeen(w.cred, e.id);
    expect(await popup(w.cred)).toBeNull();
    // next day: once more, with the new count of days
    clock += DAY;
    await synced();
    w.cred = await relogin(w);
    const next = (await popup(w.cred))!;
    expect(next).toMatchObject({
      kind: 'ending_soon',
      title: 'Scheme ends in 2 days',
      id: `${code('E')}~e20261204`,
    });
    await markSeen(w.cred, next.id);
    expect(await popup(w.cred)).toBeNull();
    // the last day, then over
    clock += 2 * DAY;
    await synced();
    w.cred = await relogin(w);
    expect((await popup(w.cred))?.title).toBe('Scheme ends today');
    clock += DAY;
    await synced();
    w.cred = await relogin(w);
    expect(await popup(w.cred)).toBeNull();
  });

  it('no ending pop-up without a gap, for a paused or a far-off scheme; paused and ended schemes give no pop-up at all', async () => {
    const w = await who();
    await scheme({ code: code('NOGAP'), to: day(2), kind: 'price_support' });
    await scheme({ code: code('PAUSED'), to: day(2), status: 'paused' });
    await scheme({ code: code('FAR'), to: day(10) });
    await scheme({ code: code('GONE'), from: day(-30), to: day(-1) });
    for (const c of ['NOGAP', 'PAUSED', 'FAR', 'GONE'])
      await progress(firmA, code(c), { units: 6, gapUnits: 3 });
    for (const c of ['NOGAP', 'FAR']) await markSeen(w.cred, `${code(c)}~intro`);
    expect(await popup(w.cred)).toBeNull();
  });

  it('role: only owner and purchaser get pop-ups', async () => {
    const v = await who('viewer');
    const a = await who('accounts');
    for (const x of [v, a])
      expect((await call('GET', '/v1/schemes/popups', x.cred)).statusCode, x.role).toBe(403);
    expect((await call('GET', '/v1/schemes/popups', null)).statusCode).toBe(401);
    expect((await popup((await who('purchaser')).cred)) === null).toBe(true);
  });

  it('the same person in two firms has a separate record per firm', async () => {
    const w = await who('owner', firmA);
    await seed.membership(w.id, firmB, 'owner');
    const credB = await loginAs(app, {
      personId: w.id,
      firmId: firmB,
      role: 'owner',
      kind: 'pc',
      deviceId: randomUUID(),
    });
    await scheme({ code: code('TWO') });
    await progress(firmA, code('TWO'));
    await progress(firmB, code('TWO'));
    await markSeen(w.cred, `${code('TWO')}~intro`);
    expect(await popup(w.cred)).toBeNull();
    expect((await popup(credB))?.id).toBe(`${code('TWO')}~intro`);
  });
});

describe('POST /v1/schemes/popups/:id/seen', () => {
  it("two-dealer leak: another firm's scheme cannot be marked seen and a record is the caller's own", async () => {
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    await scheme({ code: code('SA') });
    await progress(firmA, code('SA'));
    expect((await markSeen(b.cred, `${code('SA')}~intro`)).statusCode).toBe(404);
    expect((await markSeen(a.cred, `${code('SA')}~intro`)).statusCode).toBe(204);
    const rows = await seed.admin.query(
      'SELECT firm_id, person_id FROM dealer.scheme_seen WHERE scheme_code = $1',
      [code('SA')],
    );
    expect(rows.rows).toEqual([{ firm_id: firmA, person_id: a.id }]);
  });

  it('role: only owner and purchaser mark a pop-up seen; a bad or unknown pop-up id is 404', async () => {
    const w = await who();
    await scheme({ code: code('ID') });
    await progress(firmA, code('ID'));
    for (const bad of [
      'nonsense',
      `${code('ID')}~x`,
      `${code('ID')}~m`,
      `${code('GHOST')}~intro`,
      `${code('ID')}~e1`,
    ])
      expect((await markSeen(w.cred, bad)).statusCode, bad).toBe(404);
    const v = await who('viewer');
    expect((await markSeen(v.cred, `${code('ID')}~intro`)).statusCode).toBe(403);
    expect(
      (await call('POST', `/v1/schemes/popups/${code('ID')}~intro/seen`, null, {})).statusCode,
    ).toBe(401);
    expect((await markSeen((await who('purchaser')).cred, `${code('ID')}~intro`)).statusCode).toBe(
      204,
    );
  });

  it('review 09-12 L10: only a milestone reached and a current ending-soon day can be marked seen', async () => {
    const w = await who();
    await scheme({ code: code('K') });
    await progress(firmA, code('K'), { units: 12, done: 2 });
    const seenAs = async (k: string) => (await markSeen(w.cred, `${code('K')}~${k}`)).statusCode;
    // made-up kinds: a milestone not reached yet (it would mute the real one), m0, an old or
    // future day
    for (const k of ['m3', 'm9999', 'm0', 'e20200101', `e${day(1).replaceAll('-', '')}`])
      expect(await seenAs(k), k).toBe(404);
    for (const k of [
      'm1',
      'm2',
      `e${day(0).replaceAll('-', '')}`,
      `e${day(-1).replaceAll('-', '')}`,
    ])
      expect(await seenAs(k), k).toBe(204);
    const rows = await seed.admin.query(
      'SELECT kind FROM dealer.scheme_seen WHERE scheme_code = $1 ORDER BY kind',
      [code('K')],
    );
    expect(rows.rowCount).toBe(4);
  });
});

describe('the notification centre', () => {
  it('a scheme notice is listed with a link to the scheme while the scheme is live, and leaves with it', async () => {
    const w = await who();
    const other = await who('viewer');
    await scheme({ code: code('NOTE'), title: 'LED TV: buy 6, get 1 free' });
    await progress(firmA, code('NOTE'));
    await seed.sync.query(
      `INSERT INTO dealer.notification (firm_id, kind, event_key, ref, name, scheme_event, created_at)
       VALUES ($1, 'scheme', $2, $3, 'LED TV: buy 6, get 1 free', 'reward', $4)`,
      [firmA, `scheme:${code('NOTE')}:reward:1`, code('NOTE'), new Date(clock)],
    );
    const get = (cred: string) => call('GET', '/v1/notifications', cred);
    const n = (await get(w.cred))
      .json()
      .data.items.filter((i: { kind: string }) => i.kind === 'scheme');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      title: 'Reward reached',
      body: 'LED TV: buy 6, get 1 free',
      link: { page: 'scheme', code: code('NOTE') },
    });
    // a viewer (no price access) does not see it; another firm's person does not either
    expect(
      (await get(other.cred))
        .json()
        .data.items.filter((i: { kind: string }) => i.kind === 'scheme'),
    ).toEqual([]);
    const b = await who('owner', firmB);
    expect(
      (await get(b.cred)).json().data.items.filter((i: { kind: string }) => i.kind === 'scheme'),
    ).toEqual([]);
    expect(
      (await call('GET', '/v1/notifications/count', w.cred)).json().data.unread,
    ).toBeGreaterThanOrEqual(1);
    // stale schemes, or the scheme gone: the notice is hidden
    await synced(new Date(clock - 26 * 3_600_000));
    expect(
      (await get(w.cred)).json().data.items.filter((i: { kind: string }) => i.kind === 'scheme'),
    ).toEqual([]);
    await synced();
    await seed.sync.query('DELETE FROM catalogue.scheme');
    expect(
      (await get(w.cred)).json().data.items.filter((i: { kind: string }) => i.kind === 'scheme'),
    ).toEqual([]);
    await seed.sync.query(`DELETE FROM dealer.notification WHERE kind = 'scheme'`);
  });
});

describe('GET /v1/schemes/photos/:id', () => {
  const bytesOf = (tag: string) => Buffer.from(`RIFF0000WEBP${tag}`);
  async function photo(schemeCode: string, ord: number, caption: string | null, tagText: string) {
    const r = await seed.sync.query<{ id: string }>(
      `INSERT INTO catalogue.scheme_photo (scheme_id, ord, sha256, caption, width, height, full_webp, thumb_webp)
       SELECT s.id, $2, $3, $4, 1200, 800, $5, $6 FROM catalogue.scheme s WHERE s.code = $1 RETURNING id`,
      [
        schemeCode,
        ord,
        Buffer.from(`${schemeCode}${ord}${tagText}`).toString('hex').padEnd(64, '0').slice(0, 64),
        caption,
        bytesOf(`full-${tagText}`),
        bytesOf(`thumb-${tagText}`),
      ],
    );
    return r.rows[0]!.id;
  }

  it('the list, the detail and the pop-up carry the photos in order (id, caption, w, h); no photo gives []', async () => {
    await scheme({ code: code('PH1') });
    await scheme({ code: code('PH0') });
    await progress(firmA, code('PH1'));
    await progress(firmA, code('PH0'));
    const second = await photo(code('PH1'), 2, null, 'b');
    const first = await photo(code('PH1'), 1, 'Winter poster', 'a');
    const w = await who();
    const cards = await list(w.cred);
    expect(cards.find((c) => c.code === code('PH1'))!.photos).toEqual([
      { id: first, caption: 'Winter poster', w: 1200, h: 800 },
      { id: second, caption: null, w: 1200, h: 800 },
    ]);
    expect(cards.find((c) => c.code === code('PH0'))!.photos).toEqual([]);
    const d = SchemeResponse.parse(
      (await call('GET', `/v1/schemes/${code('PH1')}`, w.cred)).json(),
    );
    expect(d.data.photos?.map((p) => p.id)).toEqual([first, second]);
    // the intro pop-up of a scheme with photos carries the first one
    await seed.sync.query(`DELETE FROM catalogue.scheme WHERE code = $1`, [code('PH0')]);
    expect((await popup(w.cred))?.photo).toEqual({
      id: first,
      caption: 'Winter poster',
      w: 1200,
      h: 800,
    });
  });

  it('serves the bytes (thumb by default, full on request) with a private immutable cache', async () => {
    await scheme({ code: code('PH2') });
    await progress(firmA, code('PH2'));
    const id = await photo(code('PH2'), 1, null, 'c');
    const w = await who();
    const t = await call('GET', `/v1/schemes/photos/${id}`, w.cred);
    expect(t.statusCode).toBe(200);
    expect(t.headers['content-type']).toBe('image/webp');
    expect(t.headers['cache-control']).toContain('immutable');
    expect(t.rawPayload.equals(bytesOf('thumb-c'))).toBe(true);
    const f = await call('GET', `/v1/schemes/photos/${id}?size=full`, w.cred);
    expect(f.rawPayload.equals(bytesOf('full-c'))).toBe(true);
    expect((await call('GET', `/v1/schemes/photos/${id}?size=huge`, w.cred)).statusCode).toBe(400);
    expect((await call('GET', `/v1/schemes/photos/not-a-uuid`, w.cred)).statusCode).toBe(404);
    expect((await call('GET', `/v1/schemes/photos/${randomUUID()}`, w.cred)).statusCode).toBe(404);
  });

  it('two-dealer leak: another firm gets 404 for the photo and never sees it listed', async () => {
    await scheme({ code: code('PH3') });
    await progress(firmA, code('PH3'));
    const id = await photo(code('PH3'), 1, 'Only for A', 'd');
    const a = await who('owner', firmA);
    const b = await who('owner', firmB);
    expect((await call('GET', `/v1/schemes/photos/${id}`, a.cred)).statusCode).toBe(200);
    expect((await call('GET', `/v1/schemes/photos/${id}`, b.cred)).statusCode).toBe(404);
    expect(await list(b.cred)).toEqual([]);
    expect((await call('GET', `/v1/schemes/${code('PH3')}`, b.cred)).statusCode).toBe(404);
    // the database itself refuses it to a session without the scheme
    const url = new URL(process.env['DATABASE_URL_API'] ?? '');
    url.pathname = `/${process.env['TEST_DB_PREFIX'] ?? 'mygronext_test_'}schemes_api`; // as useIsolatedDatabase
    const db = new pg.Client({ connectionString: url.toString() });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmB]);
      expect(
        (await db.query(`SELECT 1 FROM catalogue.scheme_photo WHERE id = $1`, [id])).rowCount,
      ).toBe(0);
      await db.query(`SELECT set_config('app.dealer_id', $1, true)`, [firmA]);
      expect(
        (await db.query(`SELECT 1 FROM catalogue.scheme_photo WHERE id = $1`, [id])).rowCount,
      ).toBe(1);
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('role: a viewer (no price access) and no session cannot read a photo; stale schemes hide it', async () => {
    await scheme({ code: code('PH4') });
    await progress(firmA, code('PH4'));
    const id = await photo(code('PH4'), 1, null, 'e');
    const v = await who('viewer');
    expect((await call('GET', `/v1/schemes/photos/${id}`, v.cred)).statusCode).toBe(403);
    expect((await call('GET', `/v1/schemes/photos/${id}`, null)).statusCode).toBe(401);
    const o = await who();
    await synced(new Date(clock - 26 * 3_600_000));
    expect((await call('GET', `/v1/schemes/photos/${id}`, o.cred)).statusCode).toBe(404);
  });
});
