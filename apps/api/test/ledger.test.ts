import { ApiErrorBody, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Window start = DATA_START 2026-04-01. Every fixture is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF_A = '2026-11-20T05:45:00.000Z';
const ASOF_B = '2026-11-20T04:00:00.000Z';

const rawBody = (res: { json: () => unknown }): Record<string, unknown> =>
  res.json() as Record<string, unknown>;

const line = (
  date: string,
  code: string,
  number: string,
  debit: string,
  credit: string,
  balance: string,
  cancelled = false,
) => ({ date, code, number, narration: `Synthetic ${number}`, debit, credit, balance, cancelled });

/** Firm A over its whole window: opening 1000.00. */
const LINES_A = [
  line('2026-04-02', 'IN', 'IN-101', '500.00', '0.00', '1500.00'),
  line('2026-04-15', 'RCT', 'RCT-7', '0.00', '300.00', '1200.00'),
  line('2026-10-01', 'IN', 'IN-102', '1200.50', '0.00', '2400.50'),
  line('2026-11-05', 'CN', 'CN-9', '0.00', '200.25', '2200.25'),
  line('2026-11-06', 'IN', 'IN-103', '99.00', '0.00', '2299.25', true),
  line('2026-11-06', 'IN', 'IN-103', '0.00', '99.00', '2200.25', true),
];

describe('GET /v1/ledger', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;

  const get = (cred: string, q: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/ledger${q}`,
      headers: { cookie: cred, 'user-agent': CHROME_UA },
    });
  const session = async (firmId: string, role: Role = 'owner'): Promise<string> => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    await seed.account(firmA, { opening: '1000.00', syncedAt: ASOF_A });
    await seed.account(firmB, { opening: '-50.00', syncedAt: ASOF_B });
    await seed.ledgerLines(
      firmA,
      LINES_A.map((l) => ({
        postedOn: l.date,
        code: l.code as 'IN',
        number: l.number,
        debit: l.debit,
        credit: l.credit,
        balance: l.balance,
        cancelled: l.cancelled,
      })),
    );
    await seed.ledgerLines(firmB, [
      { postedOn: '2026-06-01', code: 'IN', number: 'IN-B77', debit: '77777.77' },
    ]);
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  it('two-dealer leak: ledger never shows firm B', async () => {
    const a = await session(firmA);
    const b = await session(firmB);
    const ra = await get(a, '?from=2026-04-01&to=2026-11-20');
    expect(ra.statusCode).toBe(200);
    // Raw body: a zod parse could strip an extra (leaked) key.
    expect(rawBody(ra)).toEqual({
      data: {
        from: '2026-04-01',
        to: '2026-11-19',
        windowStart: '2026-04-01',
        opening: '1000.00',
        debit: '1799.50',
        credit: '599.25',
        closing: '2200.25',
        lines: LINES_A,
      },
      asOf: ASOF_A,
    });
    expect(ra.body).not.toContain('IN-B77');
    expect(ra.body).not.toContain(firmB);
    const rb = await get(b, '?from=2026-04-01&to=2026-11-20');
    expect(rawBody(rb)).toEqual({
      data: {
        from: '2026-04-01',
        to: '2026-11-19',
        windowStart: '2026-04-01',
        opening: '-50.00',
        debit: '77777.77',
        credit: '0.00',
        closing: '77727.77',
        lines: [line('2026-06-01', 'IN', 'IN-B77', '77777.77', '0.00', '77727.77')],
      },
      asOf: ASOF_B,
    });
    for (const n of LINES_A.map((l) => l.number)) expect(rb.body).not.toContain(n);
  });

  it('role: purchaser and viewer cannot read the ledger', async () => {
    for (const role of ['purchaser', 'viewer'] as const) {
      const res = await get(await session(firmA, role), '?from=2026-04-01&to=2026-11-20');
      expect(res.statusCode, role).toBe(403);
      expect(ApiErrorBody.parse(res.json()).error.code, role).toBe('forbidden');
      expect(res.body, role).not.toContain('IN-101');
    }
    for (const role of ['owner', 'accounts'] as const) {
      const res = await get(await session(firmA, role), '?from=2026-04-01&to=2026-11-20');
      expect(res.statusCode, role).toBe(200);
    }
  });

  it('ledger range is clamped to yesterday; a range before DATA_START is 400 bad_range', async () => {
    // owner decision 21-11-2026: the ledger runs up to yesterday (IST) only
    const res = await get(await session(firmA), '?from=2026-04-01&to=2030-12-31');
    expect(res.statusCode).toBe(200);
    const data = rawBody(res)['data'] as Record<string, unknown>;
    expect(data).toMatchObject({
      from: '2026-04-01',
      to: '2026-11-19',
      windowStart: '2026-04-01',
      opening: '1000.00',
      closing: '2200.25',
    });
    // owner decision 20-11-2026: nothing before 01-04-2026 is ever asked for or shown
    for (const q of [
      '?from=2020-01-01&to=2030-12-31',
      '?from=2026-03-31&to=2026-11-20',
      '?from=2020-01-01&to=2020-12-31',
    ]) {
      const r = await get(await session(firmA), q);
      expect(r.statusCode, q).toBe(400);
      expect(ApiErrorBody.parse(r.json()).error.code, q).toBe('bad_range');
    }
    const after = rawBody(await get(await session(firmA), '?from=2027-01-01&to=2027-02-01'));
    expect(after['data']).toMatchObject({
      from: '2026-11-19',
      to: '2026-11-19',
      opening: '2200.25',
      closing: '2200.25',
      lines: [],
    });
  });

  it('opening as on DATA_START carries the older SAP balance; opening + lines = SAP balance', async () => {
    const f = await seed.firm();
    // SAP all-time balance 5000.00: 4200.00 before 01-04-2026 (the opening), 800.00 after
    await seed.account(f, { opening: '4200.00', sapBalance: '5000.00', syncedAt: ASOF_A });
    await seed.ledgerLines(f, [
      { postedOn: '2026-04-01', code: 'IN', number: 'IN-1', debit: '1000.00' },
      { postedOn: '2026-07-01', code: 'RCT', number: 'RCT-1', credit: '200.00' },
    ]);
    const d = rawBody(await get(await session(f), '?from=2026-04-01&to=2026-11-20'))[
      'data'
    ] as Record<string, unknown>;
    expect(d).toMatchObject({ from: '2026-04-01', opening: '4200.00', closing: '5000.00' });
    expect((d['lines'] as { date: string }[]).every((l) => l.date >= '2026-04-01')).toBe(true);
  });

  it("today's entries are never shown: the statement ends yesterday (owner, 21-11-2026)", async () => {
    const f = await seed.firm();
    await seed.account(f, { opening: '100.00', syncedAt: ASOF_A });
    await seed.ledgerLines(f, [
      { postedOn: '2026-11-19', code: 'IN', number: 'IN-Y', debit: '40.00' },
      { postedOn: '2026-11-20', code: 'IN', number: 'IN-T', debit: '900.00' },
    ]);
    const s = await session(f);
    const d = rawBody(await get(s, '?from=2026-11-01&to=2026-11-20'))['data'] as {
      to: string;
      closing: string;
      lines: { number: string }[];
    };
    expect(d.to).toBe('2026-11-19');
    expect(d.closing).toBe('140.00');
    expect(d.lines.map((l) => l.number)).toEqual(['IN-Y']);
    // asking for today alone gives yesterday, never today's line
    const t = rawBody(await get(s, '?from=2026-11-20&to=2026-11-20'))['data'] as {
      from: string;
      lines: { number: string }[];
    };
    expect(t.from).toBe('2026-11-19');
    expect(t.lines.map((l) => l.number)).toEqual(['IN-Y']);
  });

  it('ledger opening equals the previous closing', async () => {
    const s = await session(firmA, 'accounts');
    const first = rawBody(await get(s, '?from=2026-04-01&to=2026-10-31'))['data'] as Record<
      string,
      unknown
    >;
    const second = rawBody(await get(s, '?from=2026-11-01&to=2026-11-20'))['data'] as Record<
      string,
      unknown
    >;
    expect(first).toMatchObject({
      opening: '1000.00',
      debit: '1700.50',
      credit: '300.00',
      closing: '2400.50',
    });
    expect(second['opening']).toBe(first['closing']);
    expect(second).toMatchObject({ debit: '99.00', credit: '299.25', closing: '2200.25' });
    expect(second['lines']).toEqual(LINES_A.slice(3));
    // running balances continue from the range's opening
    const mid = rawBody(await get(s, '?from=2026-04-15&to=2026-10-01'))['data'] as Record<
      string,
      unknown
    >;
    expect(mid).toMatchObject({ opening: '1500.00', closing: '2400.50' });
    expect(mid['lines']).toEqual(LINES_A.slice(1, 3));
  });

  it('ledger with no lines has opening = closing', async () => {
    const res = await get(await session(firmA), '?from=2026-11-07&to=2026-11-20');
    expect(rawBody(res)['data']).toEqual({
      from: '2026-11-07',
      to: '2026-11-19',
      windowStart: '2026-04-01',
      opening: '2200.25',
      debit: '0.00',
      credit: '0.00',
      closing: '2200.25',
      lines: [],
    });
    // a synced firm with no lines at all
    const empty = await seed.firm();
    await seed.account(empty, { opening: '12.30', syncedAt: ASOF_A });
    const e = rawBody(await get(await session(empty), '?from=2026-04-01&to=2026-11-20'));
    expect(e['data']).toMatchObject({ opening: '12.30', closing: '12.30', lines: [] });
  });

  it('bad_range for from after to', async () => {
    const s = await session(firmA);
    for (const q of [
      '?from=2026-11-10&to=2026-11-01',
      '?from=2026-13-01&to=2026-11-20',
      '?from=yesterday&to=2026-11-20',
      '?from=2026-11-01',
      '',
      '?from=2026-11-01&to=2026-11-20&to=2026-11-21',
    ]) {
      const res = await get(s, q);
      expect(res.statusCode, q).toBe(400);
      expect(ApiErrorBody.parse(res.json()).error.code, q).toBe('bad_range');
    }
  });
});
