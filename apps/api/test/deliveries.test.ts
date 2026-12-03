import { NO_PROMISE_KEYS, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDeliveriesQuery } from '../src/account/deliveries.controller.js';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Every fixture is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF = '2026-11-20T05:45:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const URL_ = '/v1/deliveries?from=2026-11-01&to=2026-11-20';
const ON = { PILOT_READ_ONLY: 'false', DELIVERIES_ENABLED: 'true' };

const rawBody = (res: { json: () => unknown }): Record<string, unknown> =>
  res.json() as Record<string, unknown>;

describe('deliveries', () => {
  let app: NestFastifyApplication;
  let off: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  const id = new Map<string, string>();

  const get = (a: NestFastifyApplication, cred: string, url: string) =>
    a.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });
  const session = async (
    firmId: string,
    role: Role = 'owner',
    a: NestFastifyApplication = app,
  ): Promise<string> => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return loginAs(a, { personId: p, firmId, role, kind: 'pc' });
  };

  /** Firm A, newest first, as the route must answer. */
  const expectedA = () => [
    {
      id: id.get('IN-3001'),
      number: 'IN-3001',
      date: '2026-11-18',
      state: 'delivered',
      lrNumber: 'GJ01-000301',
      lrDate: '2026-11-18',
      deliveredOn: '2026-11-19',
    },
    {
      id: id.get('IN-3002'),
      number: 'IN-3002',
      date: '2026-11-17',
      state: 'out_for_delivery',
      lrNumber: 'LR/77',
      lrDate: '2026-11-17',
      deliveredOn: null,
    },
    {
      id: id.get('IN-3003'),
      number: 'IN-3003',
      date: '2026-11-15',
      state: 'dispatched',
      lrNumber: 'LR-9',
      lrDate: null,
      deliveredOn: null,
    },
    {
      id: id.get('IN-3004'),
      number: 'IN-3004',
      date: '2026-11-12',
      state: 'invoiced',
      lrNumber: null,
      lrDate: null,
      deliveredOn: null,
    },
    // An LR date after today is not a fact yet: left out, so the invoice reads "Invoiced".
    {
      id: id.get('IN-3005'),
      number: 'IN-3005',
      date: '2026-11-10',
      state: 'invoiced',
      lrNumber: null,
      lrDate: null,
      deliveredOn: null,
    },
    // A "delivered" dated after today is not shown: the LR still makes it "Dispatched".
    {
      id: id.get('IN-3006'),
      number: 'IN-3006',
      date: '2026-11-09',
      state: 'dispatched',
      lrNumber: 'LR-10',
      lrDate: '2026-11-09',
      deliveredOn: null,
    },
  ];

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp(ON, undefined, { clock: { now: () => NOW } });
    off = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    await seed.account(firmA, { syncedAt: ASOF });
    await seed.account(firmB, { syncedAt: ASOF });
    const doc = async (
      firmId: string,
      number: string,
      date: string,
      o: { lrNumber?: string; lrDate?: string; code?: 'IN' | 'CN'; cancelled?: boolean } = {},
    ) => {
      const d = await seed.document(firmId, {
        code: o.code ?? 'IN',
        number,
        date,
        total: '1000.00',
        cancelled: o.cancelled ?? false,
        lrNumber: o.lrNumber ?? null,
        lrDate: o.lrDate ?? null,
      });
      id.set(number, d);
      return d;
    };
    const d1 = await doc(firmA, 'IN-3001', '2026-11-18', {
      lrNumber: 'GJ01-000301',
      lrDate: '2026-11-18',
    });
    await seed.deliveryState(d1, firmA, 'delivered', '2026-11-19');
    const d2 = await doc(firmA, 'IN-3002', '2026-11-17', {
      lrNumber: 'LR/77',
      lrDate: '2026-11-17',
    });
    await seed.deliveryState(d2, firmA, 'out_for_delivery', '2026-11-19');
    await doc(firmA, 'IN-3003', '2026-11-15', { lrNumber: 'LR-9' });
    await doc(firmA, 'IN-3004', '2026-11-12');
    await doc(firmA, 'IN-3005', '2026-11-10', { lrDate: '2026-11-25' });
    const d6 = await doc(firmA, 'IN-3006', '2026-11-09', {
      lrNumber: 'LR-10',
      lrDate: '2026-11-09',
    });
    await seed.deliveryState(d6, firmA, 'delivered', '2026-11-21');
    await doc(firmA, 'CN-3101', '2026-11-16', { code: 'CN' });
    await doc(firmA, 'IN-3007', '2026-11-14', { cancelled: true, lrNumber: 'LR-11' });
    await doc(firmA, 'IN-2950', '2026-10-30');
    const b = await doc(firmB, 'IN-B901', '2026-11-18', {
      lrNumber: 'LRB-1',
      lrDate: '2026-11-18',
    });
    await seed.deliveryState(b, firmB, 'delivered', '2026-11-19');
  });
  afterAll(async () => {
    await Promise.all([app.close(), off.close()]);
    await seed.close();
  });

  describe('GET /v1/deliveries', () => {
    it('deliveries route is 404 when the feature is off', async () => {
      const res = await get(off, await session(firmA, 'owner', off), URL_);
      expect(res.statusCode).toBe(404);
      expect(rawBody(res)).toMatchObject({ error: { code: 'not_found' } });
      // Before any read: a bad period, or a firm that was never synced, is still a plain 404.
      const never = await seed.firm();
      for (const url of ['/v1/deliveries', '/v1/deliveries?from=x&to=y', URL_]) {
        const r = await get(off, await session(never, 'viewer', off), url);
        expect(r.statusCode, url).toBe(404);
        expect(rawBody(r), url).toMatchObject({ error: { code: 'not_found' } });
      }
      // Signed out is still 401.
      expect((await off.inject({ method: 'GET', url: URL_ })).statusCode).toBe(401);
    });

    it('two-dealer leak: deliveries never show firm B', async () => {
      const res = await get(app, await session(firmA), URL_);
      expect(res.statusCode).toBe(200);
      // Raw body: a zod parse could strip an extra (leaked) key.
      expect(rawBody(res)).toEqual({ data: { items: expectedA() }, asOf: ASOF });
      const text = JSON.stringify(rawBody(res));
      for (const leak of [firmB, 'IN-B901', 'LRB-1', id.get('IN-B901')!])
        expect(text).not.toContain(leak);
      // A firm id in the query is ignored.
      const spoof = await get(app, await session(firmA), `${URL_}&firmId=${firmB}`);
      expect(rawBody(spoof)).toEqual({ data: { items: expectedA() }, asOf: ASOF });
      const fb = rawBody(await get(app, await session(firmB), URL_));
      expect((fb['data'] as { items: { number: string }[] }).items.map((i) => i.number)).toEqual([
        'IN-B901',
      ]);
    });

    it('Ruling 529: an invoice before 1 Oct 2026 with no state of its own is Delivered, no date', async () => {
      const firm = await seed.firm();
      await seed.account(firm, { syncedAt: ASOF });
      const inv = (number: string, date: string, code: 'IN' | 'CN' = 'IN') =>
        seed.document(firm, {
          code,
          number,
          date,
          total: '1.00',
          cancelled: false,
          lrNumber: null,
          lrDate: null,
        });
      await inv('IN-OLD1', '2026-09-30');
      const own = await inv('IN-OLD2', '2026-09-29');
      await seed.deliveryState(own, firm, 'out_for_delivery', '2026-10-02');
      await inv('IN-NEW1', '2026-10-01');
      const res = await get(
        app,
        await session(firm),
        '/v1/deliveries?from=2026-09-01&to=2026-11-20',
      );
      const items = (
        rawBody(res)['data'] as {
          items: { number: string; state: string; deliveredOn: string | null }[];
        }
      ).items;
      const by = new Map(items.map((i) => [i.number, i]));
      expect(by.get('IN-OLD1')).toMatchObject({ state: 'delivered', deliveredOn: null });
      // its own stored state wins; the cut-off day itself is not "before"
      expect(by.get('IN-OLD2')!.state).toBe('out_for_delivery');
      expect(by.get('IN-NEW1')!.state).toBe('invoiced');
    });

    it('role: every role can read deliveries', async () => {
      for (const role of ROLES) {
        const res = await get(app, await session(firmA, role), URL_);
        expect(res.statusCode, role).toBe(200);
        expect(rawBody(res), role).toEqual({ data: { items: expectedA() }, asOf: ASOF });
      }
      expect((await app.inject({ method: 'GET', url: URL_ })).statusCode).toBe(401);
    });

    it('deliveries carry facts only', async () => {
      const body = rawBody(await get(app, await session(firmA), URL_));
      expect(Object.keys(body).sort()).toEqual(['asOf', 'data']);
      const data = body['data'] as Record<string, unknown>;
      expect(Object.keys(data)).toEqual(['items']);
      const walk = (v: unknown): string[] =>
        v !== null && typeof v === 'object'
          ? Object.entries(v).flatMap(([k, x]) => [k, ...walk(x)])
          : [];
      for (const k of walk(body)) expect(k).not.toMatch(NO_PROMISE_KEYS);
      for (const item of data['items'] as Record<string, unknown>[])
        expect(Object.keys(item).sort()).toEqual(
          ['date', 'deliveredOn', 'id', 'lrDate', 'lrNumber', 'number', 'state'].sort(),
        );
      const text = JSON.stringify(body);
      for (const banned of ['doc_entry', 'docEntry', 'sapType', '2026-11-21', '2026-11-25'])
        expect(text).not.toContain(banned);
    });

    it('deliveries range edges', async () => {
      const cred = await session(firmA);
      const status = async (url: string) => {
        const r = await get(app, cred, url);
        return [r.statusCode, (rawBody(r) as { error?: { code?: string } }).error?.code];
      };
      expect(await status('/v1/deliveries')).toEqual([400, 'bad_query']);
      expect(await status('/v1/deliveries?from=2026-11-01')).toEqual([400, 'bad_query']);
      expect(await status('/v1/deliveries?from=01-11-2026&to=2026-11-20')).toEqual([
        400,
        'bad_query',
      ]);
      expect(await status('/v1/deliveries?from=2026-11-20&to=2026-11-01')).toEqual([
        400,
        'bad_range',
      ]);
      expect(await status('/v1/deliveries?from=2026-03-31&to=2026-11-20')).toEqual([
        400,
        'bad_range',
      ]);
      // From DATA_START to today is 234 days: fine; 366 days is the most.
      expect(
        (await get(app, cred, '/v1/deliveries?from=2026-04-01&to=2026-11-20')).statusCode,
      ).toBe(200);
      expect(await status('/v1/deliveries?from=2026-04-01&to=2027-04-01')).toEqual([
        200,
        undefined,
      ]);
      // `to` after today is clamped to today, so a future-only period is from > to.
      expect(await status('/v1/deliveries?from=2026-11-21&to=2026-12-31')).toEqual([
        400,
        'bad_range',
      ]);
      const one = rawBody(await get(app, cred, '/v1/deliveries?from=2026-11-18&to=2026-11-18'));
      expect((one['data'] as { items: { number: string }[] }).items.map((i) => i.number)).toEqual([
        'IN-3001',
      ]);
      // At most 366 days (reachable once today is more than a year after DATA_START).
      expect(parseDeliveriesQuery({ from: '2026-04-01', to: '2027-04-01' }, '2027-06-01')).toEqual({
        from: '2026-04-01',
        to: '2027-04-01',
      });
      expect(() =>
        parseDeliveriesQuery({ from: '2026-04-01', to: '2027-04-02' }, '2027-06-01'),
      ).toThrow(/at most one year/);
      // Same freshness rules as the other account pages.
      const never = await seed.firm();
      expect(
        await (async () => {
          const r = await get(app, await session(never), URL_);
          return [r.statusCode, (rawBody(r) as { error?: { code?: string } }).error?.code];
        })(),
      ).toEqual([404, 'not_synced']);
    });
  });
});
