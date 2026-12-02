import { ApiErrorBody } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DealerDb } from '../src/scope/dealer-db.service.js';
import type { SessionData } from '../src/auth/session.store.js';
import { Infra } from '../src/infra.js';
import { makeApp } from './helpers.js';
import { ProbeModule } from './helpers/probe.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

/** Only these keys may reach a partner: never a credit limit or available credit. */
const CREDIT_KEYS = ['outstanding', 'overdue'];
const rawBody = (res: { json: () => unknown }): Record<string, unknown> =>
  res.json() as Record<string, unknown>;

describe('GET /v1/home/credit', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  const asOfA = '2026-11-18T06:30:00.000Z';
  const asOfB = '2026-11-17T22:15:45.000Z';
  // Fixed clock: both snapshots are under 24 hours old.
  const NOW = Date.parse('2026-11-18T12:00:00.000Z');

  const get = (cookie: string, url = '/v1/home/credit') =>
    app.inject({ method: 'GET', url, headers: { cookie, 'user-agent': CHROME_UA } });

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { imports: [ProbeModule], clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    await seed.snapshot(firmA, {
      outstanding: '123456.78',
      overdue: '0.50',
      syncedAt: asOfA,
    });
    await seed.snapshot(firmB, {
      outstanding: '765432.10',
      overdue: '99999.99',
      syncedAt: asOfB,
    });
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  it('two-dealer leak: firm A session never sees firm B', async () => {
    const pa = await seed.person();
    const pb = await seed.person();
    await seed.membership(pa, firmA, 'owner');
    await seed.membership(pb, firmB, 'owner');
    const a = await loginAs(app, { personId: pa, firmId: firmA, role: 'owner', kind: 'pc' });
    const b = await loginAs(app, { personId: pb, firmId: firmB, role: 'owner', kind: 'phone' });

    // Raw body, not zod-parsed: a parse could strip or hide an extra (leaked) key.
    const ra = await get(a);
    expect(ra.statusCode).toBe(200);
    const bodyA = rawBody(ra);
    expect(bodyA).toEqual({
      data: { outstanding: 123456.78, overdue: 0.5 },
      asOf: asOfA,
    });
    expect(Object.keys(bodyA).sort()).toEqual(['asOf', 'data']);
    expect(Object.keys(bodyA['data'] as object).sort()).toEqual(CREDIT_KEYS);
    const rb = await get(b);
    const bodyB = rawBody(rb);
    expect(bodyB).toEqual({
      data: { outstanding: 765432.1, overdue: 99999.99 },
      asOf: asOfB,
    });
    expect(Object.keys(bodyB).sort()).toEqual(['asOf', 'data']);
    expect(Object.keys(bodyB['data'] as object).sort()).toEqual(CREDIT_KEYS);
    // a client-supplied firm id is ignored
    for (const q of [`?firmId=${firmB}`, `?dealer_id=${firmB}`, `?firm=${firmB}`]) {
      const r = await get(a, `/v1/home/credit${q}`);
      expect(rawBody(r)).toEqual(bodyA);
    }
  });

  it('two-firm user: each session sees only its own firm', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'accounts');
    await seed.membership(p, firmB, 'viewer');
    const a = await loginAs(app, { personId: p, firmId: firmA, role: 'accounts', kind: 'pc' });
    const b = await loginAs(app, { personId: p, firmId: firmB, role: 'viewer', kind: 'pc' });
    expect(rawBody(await get(a))).toEqual({
      data: { outstanding: 123456.78, overdue: 0.5 },
      asOf: asOfA,
    });
    expect(rawBody(await get(b))).toEqual({
      data: { outstanding: 765432.1, overdue: 99999.99 },
      asOf: asOfB,
    });
  });

  it('viewer can read credit, purchaser cannot read a receipts.view-only probe route', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'viewer');
    const viewer = await loginAs(app, { personId: p, firmId: firmA, role: 'viewer', kind: 'pc' });
    expect((await get(viewer)).statusCode).toBe(200);

    const q = await seed.person();
    await seed.membership(q, firmA, 'purchaser');
    const purchaser = await loginAs(app, {
      personId: q,
      firmId: firmA,
      role: 'purchaser',
      kind: 'pc',
    });
    expect((await get(purchaser)).statusCode).toBe(200);
    const denied = await get(purchaser, '/v1/test-probe/receipts');
    expect(denied.statusCode).toBe(403);
    expect(ApiErrorBody.parse(denied.json()).error.code).toBe('forbidden');
    expect(denied.headers['cache-control']).toBe('no-store');

    const o = await seed.person();
    await seed.membership(o, firmA, 'accounts');
    const accounts = await loginAs(app, {
      personId: o,
      firmId: firmA,
      role: 'accounts',
      kind: 'pc',
    });
    expect((await get(accounts, '/v1/test-probe/receipts')).statusCode).toBe(200);
  });

  it('404 not_synced when the firm has no snapshot', async () => {
    const firmC = await seed.firm();
    const p = await seed.person();
    await seed.membership(p, firmC, 'owner');
    const c = await loginAs(app, { personId: p, firmId: firmC, role: 'owner', kind: 'pc' });
    const res = await get(c);
    expect(res.statusCode).toBe(404);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('not_synced');
  });

  it('503 data_stale when the snapshot is more than 24 hours old (same rule as the account routes)', async () => {
    const firmS = await seed.firm();
    const stale = new Date(NOW - 24 * 3_600_000 - 1000).toISOString();
    await seed.snapshot(firmS, { outstanding: '10.00', overdue: '0.00', syncedAt: stale });
    const p = await seed.person();
    await seed.membership(p, firmS, 'owner');
    const c = await loginAs(app, { personId: p, firmId: firmS, role: 'owner', kind: 'pc' });
    const res = await get(c);
    expect(res.statusCode).toBe(503);
    const err = ApiErrorBody.parse(res.json()).error;
    expect(err.code).toBe('data_stale');
    expect(err.details?.asOf).toBe(stale);
    // no figure anywhere in the data fields (the body also carries a random requestId)
    expect(res.json()).not.toHaveProperty('data');
    expect(err.details).toEqual({ asOf: stale });
    expect(err.message).not.toContain('10');
    // exactly 24 hours old is still served
    const firmT = await seed.firm();
    const edge = new Date(NOW - 24 * 3_600_000).toISOString();
    await seed.snapshot(firmT, { outstanding: '10.00', overdue: '0.00', syncedAt: edge });
    const q = await seed.person();
    await seed.membership(q, firmT, 'owner');
    const t = await loginAs(app, { personId: q, firmId: firmT, role: 'owner', kind: 'pc' });
    expect(rawBody(await get(t))).toEqual({ data: { outstanding: 10, overdue: 0 }, asOf: edge });
  });

  it('responses carry no-store and never Set-Cookie', async () => {
    const p = await seed.person();
    await seed.membership(p, firmA, 'viewer');
    const s = await loginAs(app, { personId: p, firmId: firmA, role: 'viewer', kind: 'pc' });
    for (const url of ['/v1/home/credit', '/v1/test-probe/receipts', '/v1/health']) {
      const res = await get(s, url);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('DealerDb.run destroys a client whose callback set the key session-level', async () => {
    const db = app.get(DealerDb);
    const s: SessionData = {
      personId: '00000000-0000-4000-8000-000000000000',
      firmId: firmA,
      role: 'viewer',
      personVersion: 1,
      kind: 'pc',
      deviceId: '00000000-0000-4000-8000-000000000001',
      uaFamily: 'chrome',
      country: 'IN',
      transport: 'cookie',
      createdAt: 0,
      lastSeenAt: 0,
    };
    for (const scope of ['set_config', 'SET'] as const) {
      await db.run(s, async (tx) => {
        if (scope === 'set_config')
          await tx.query(`SELECT set_config('app.dealer_id', $1, false)`, [firmA]);
        else await tx.query(`SET app.dealer_id = '${firmA}'`);
      });
      const { apiPool } = app.get(Infra);
      const clients = await Promise.all(Array.from({ length: 10 }, () => apiPool.connect()));
      try {
        for (const c of clients) {
          const r = await c.query<{ k: string | null; n: number }>(
            `SELECT current_setting('app.dealer_id', true) AS k,
                    (SELECT count(*)::int FROM dealer.credit_snapshot) AS n`,
          );
          expect(r.rows[0]?.n).toBe(0);
          expect(r.rows[0]?.k ?? '').toBe('');
        }
      } finally {
        for (const c of clients) c.release();
      }
    }
  });

  it('DealerDb.run scopes even an unfiltered query to the session firm, transaction-local', async () => {
    const db = app.get(DealerDb);
    const s: SessionData = {
      personId: '00000000-0000-4000-8000-000000000000',
      firmId: firmA,
      role: 'viewer',
      personVersion: 1,
      kind: 'pc',
      deviceId: '00000000-0000-4000-8000-000000000001',
      uaFamily: 'chrome',
      country: 'IN',
      transport: 'cookie',
      createdAt: 0,
      lastSeenAt: 0,
    };
    const rows = await db.run(s, async (tx) => {
      const r = await tx.query<{ firm_id: string }>('SELECT firm_id FROM dealer.credit_snapshot');
      return r.rows;
    });
    expect(rows).toEqual([{ firm_id: firmA }]);
    // after the transaction the key is gone: a bare pool query sees nothing
    const { apiPool } = app.get(Infra);
    const clients = await Promise.all(Array.from({ length: 10 }, () => apiPool.connect()));
    try {
      for (const c of clients) {
        const r = await c.query('SELECT count(*)::int AS n FROM dealer.credit_snapshot');
        expect(r.rows[0]).toEqual({ n: 0 });
      }
    } finally {
      for (const c of clients) c.release();
    }
    await expect(
      db.run(s, async (tx) => {
        await tx.query('SELECT 1');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});
