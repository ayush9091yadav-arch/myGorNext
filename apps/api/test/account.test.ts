import { ApiErrorBody, bucketOpenItems, type Role, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionData } from '../src/auth/session.store.js';
import { DealerDb } from '../src/scope/dealer-db.service.js';
import { makeApp, ORIGIN } from './helpers.js';
import { CHROME_UA, loginAs, Seeder, type SeedOpenItem } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Every fixture below is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF_A = '2026-11-20T05:45:00.000Z';
const ASOF_B = '2026-11-20T04:00:00.000Z';
const ROLES: Role[] = ['owner', 'accounts', 'purchaser', 'viewer'];
const SUMMARY = '/v1/account/summary';
const OUTSTANDING = '/v1/account/outstanding';
const LEDGER = '/v1/ledger?from=2026-04-01&to=2026-11-20';

const rawBody = (res: { json: () => unknown }): Record<string, unknown> =>
  res.json() as Record<string, unknown>;

// Firm A: overdue, due today, due in 3, due in 20, a negative CN, a cheque in hand.
const ITEMS_A: SeedOpenItem[] = [
  { code: 'IN', number: 'IN-9001', postedOn: '2026-09-01', dueOn: '2026-10-01', open: '1000.00' },
  {
    code: 'IN',
    number: 'IN-9002',
    postedOn: '2026-11-01',
    dueOn: '2026-11-23',
    amount: '800.00',
    open: '500.50',
  },
  { code: 'CN', number: 'CN-9003', postedOn: '2026-11-05', dueOn: '2026-11-05', open: '-300.25' },
  { code: 'IN', number: 'IN-9004', postedOn: '2026-11-10', dueOn: '2026-12-10', open: '2000.00' },
  {
    kind: 'cheque',
    code: null,
    number: 'CHQ-1',
    postedOn: '2026-11-18',
    open: '-400.00',
    cheque: { number: '000123', bank: 'Synthetic Bank', date: '2026-11-25' },
  },
  { code: 'IN', number: 'IN-9005', postedOn: '2026-10-20', dueOn: '2026-11-20', open: '10.00' },
];
const ITEMS_B: SeedOpenItem[] = [
  { code: 'IN', number: 'IN-8001', postedOn: '2026-08-01', dueOn: '2026-09-01', open: '77777.77' },
];

describe('account data', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  let codeA: string;
  let codeB: string;
  let idsA: string[];
  let idsB: string[];

  const get = (cred: string, url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: cred, 'user-agent': CHROME_UA } });

  const owner = async (firmId: string, role: Role = 'owner'): Promise<string> => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return loginAs(app, { personId: p, firmId, role, kind: 'pc' });
  };

  const summaryA = () => ({
    data: {
      outstanding: '2810.25',
      overdue: '709.75',
      dueIn7: '500.50',
      firm: { name: 'Partner A Synthetic', cardCode: codeA },
    },
    asOf: ASOF_A,
  });
  const summaryB = () => ({
    data: {
      outstanding: '77777.77',
      overdue: '77777.77',
      dueIn7: '0.00',
      firm: { name: 'Partner B Synthetic', cardCode: codeB },
    },
    asOf: ASOF_B,
  });

  const outstandingB = () => ({
    overdue: '77777.77',
    dueIn7: '0.00',
    dueLater: '0.00',
    chequesInHand: '0.00',
    total: '77777.77',
    ledgerBalance: '77777.77',
    tiesToLedger: true,
    items: [
      {
        id: idsB[0],
        kind: 'document',
        code: 'IN',
        number: 'IN-8001',
        postedOn: '2026-08-01',
        dueOn: '2026-09-01',
        overdueDays: 80,
        amount: '77777.77',
        open: '77777.77',
        cheque: null,
      },
    ],
  });

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    codeA = await seed.cardCode(firmA);
    codeB = await seed.cardCode(firmB);
    await seed.account(firmA, { cardName: 'Partner A Synthetic', syncedAt: ASOF_A });
    await seed.account(firmB, {
      cardName: 'Partner B Synthetic',
      syncedAt: ASOF_B,
      ledgerToday: '77777.77',
      osTies: true,
    });
    idsA = await seed.openItems(firmA, ITEMS_A);
    idsB = await seed.openItems(firmB, ITEMS_B);
    await seed.ledgerLines(firmA, [
      { postedOn: '2026-10-01', code: 'IN', number: 'IN-9001', debit: '1000.00' },
    ]);
    await seed.ledgerLines(firmB, [
      { postedOn: '2026-08-01', code: 'IN', number: 'IN-8001', debit: '77777.77' },
    ]);
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  describe('GET /v1/account/summary', () => {
    it('two-dealer leak: summary and outstanding never show firm B', async () => {
      const a = await owner(firmA);
      const b = await owner(firmB);
      // Raw bodies: a zod parse could strip an extra (leaked) key.
      const sa = await get(a, SUMMARY);
      expect(sa.statusCode).toBe(200);
      expect(rawBody(sa)).toEqual(summaryA());
      expect(rawBody(await get(b, SUMMARY))).toEqual(summaryB());

      const oa = rawBody(await get(a, OUTSTANDING));
      expect(Object.keys(oa).sort()).toEqual(['asOf', 'data']);
      expect(oa['asOf']).toBe(ASOF_A);
      const itemsA = (oa['data'] as { items: { id: string; number: string }[] }).items;
      expect(itemsA.map((i) => i.id).sort()).toEqual([...idsA].sort());
      const textA = JSON.stringify(oa);
      for (const leak of [firmB, codeB, 'IN-8001', '77777.77', ...idsB])
        expect(textA).not.toContain(leak);

      const ob = rawBody(await get(b, OUTSTANDING));
      expect(ob).toEqual({ data: outstandingB(), asOf: ASOF_B });
      const textB = JSON.stringify(ob);
      for (const leak of [firmA, codeA, 'IN-9001', ...idsA]) expect(textB).not.toContain(leak);
    });

    it('role: every role can read summary and outstanding', async () => {
      for (const role of ROLES) {
        const s = await owner(firmA, role);
        const sum = await get(s, SUMMARY);
        expect(sum.statusCode, role).toBe(200);
        expect(rawBody(sum), role).toEqual(summaryA());
        expect((await get(s, OUTSTANDING)).statusCode, role).toBe(200);
      }
    });

    it('summary keys are exactly outstanding, overdue, dueIn7, firm', async () => {
      const body = rawBody(await get(await owner(firmA, 'viewer'), SUMMARY));
      expect(Object.keys(body).sort()).toEqual(['asOf', 'data']);
      const data = body['data'] as Record<string, unknown>;
      expect(Object.keys(data).sort()).toEqual(['dueIn7', 'firm', 'outstanding', 'overdue']);
      expect(Object.keys(data['firm'] as object).sort()).toEqual(['cardCode', 'name']);
    });

    it('two-firm user: account data follows the switched firm', async () => {
      const p = await seed.person();
      await seed.membership(p, firmA, 'accounts');
      await seed.membership(p, firmB, 'viewer');
      const s = await loginAs(app, { personId: p, firmId: firmA, role: 'accounts', kind: 'pc' });
      expect(rawBody(await get(s, SUMMARY))).toEqual(summaryA());
      const sw = await app.inject({
        method: 'POST',
        url: '/v1/me/firm',
        headers: { cookie: s, 'user-agent': CHROME_UA, origin: ORIGIN, 'x-portal-csrf': '1' },
        payload: { firmId: firmB },
      });
      expect(sw.statusCode).toBe(200);
      const sid = /__Host-sid=([^;]+)/.exec(String(sw.headers['set-cookie']))?.[1] ?? '';
      const next = `${SESSION_COOKIE}=${sid}`;
      expect(rawBody(await get(next, SUMMARY))).toEqual(summaryB());
      const ob = rawBody(await get(next, OUTSTANDING));
      expect((ob['data'] as { total: string }).total).toBe('77777.77');
      // viewer in firm B: no ledger there
      expect((await get(next, LEDGER)).statusCode).toBe(403);
      expect((await get(s, SUMMARY)).statusCode).toBe(401);
    });

    it('stale data is hidden after 24 hours', async () => {
      const exact = await seed.firm();
      const stale = await seed.firm();
      const atLimit = new Date(NOW - 24 * 3_600_000).toISOString();
      const old = new Date(NOW - 24 * 3_600_000 - 60_000).toISOString();
      await seed.account(exact, { syncedAt: atLimit });
      await seed.account(stale, { syncedAt: old });
      await seed.openItems(stale, ITEMS_B);
      await seed.ledgerLines(stale, [
        { postedOn: '2026-08-01', code: 'IN', number: 'IN-8001', debit: '77777.77' },
      ]);
      const e = await owner(exact);
      expect((await get(e, SUMMARY)).statusCode).toBe(200);
      const s = await owner(stale);
      for (const url of [SUMMARY, OUTSTANDING, LEDGER]) {
        const res = await get(s, url);
        expect(res.statusCode, url).toBe(503);
        const err = ApiErrorBody.parse(res.json()).error;
        expect(err.code, url).toBe('data_stale');
        expect(err.details, url).toEqual({ asOf: old });
        // never figures, only the error
        expect(res.body, url).not.toContain('77777');
        expect(res.headers['cache-control'], url).toBe('no-store');
      }
    });

    it('never-synced firm is 404 not_synced', async () => {
      const firmC = await seed.firm();
      const c = await owner(firmC);
      for (const url of [SUMMARY, OUTSTANDING, LEDGER]) {
        const res = await get(c, url);
        expect(res.statusCode, url).toBe(404);
        expect(ApiErrorBody.parse(res.json()).error.code, url).toBe('not_synced');
      }
    });

    it('client-supplied firmId is ignored', async () => {
      const a = await owner(firmA);
      const base = {
        [SUMMARY]: rawBody(await get(a, SUMMARY)),
        [OUTSTANDING]: rawBody(await get(a, OUTSTANDING)),
        [LEDGER]: rawBody(await get(a, LEDGER)),
      };
      expect(JSON.stringify(base)).not.toContain('77777');
      for (const [url, body] of Object.entries(base)) {
        const sep = url.includes('?') ? '&' : '?';
        for (const q of [`firmId=${firmB}`, `dealer_id=${firmB}`, `firm=${firmB}`]) {
          const res = await get(a, `${url}${sep}${q}`);
          expect(res.statusCode, `${url} ${q}`).toBe(200);
          expect(rawBody(res), `${url} ${q}`).toEqual(body);
        }
      }
    });

    it('DealerDb.run snapshot option runs REPEATABLE READ READ ONLY; default unchanged', async () => {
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
      const levels = (tx: Parameters<Parameters<DealerDb['run']>[1]>[0]) =>
        tx
          .query<{ iso: string; ro: string }>(
            `SELECT current_setting('transaction_isolation') AS iso,
                      current_setting('transaction_read_only') AS ro`,
          )
          .then((r) => r.rows[0]);
      expect(await db.run(s, levels, { snapshot: true })).toEqual({
        iso: 'repeatable read',
        ro: 'on',
      });
      expect(await db.run(s, levels)).toEqual({ iso: 'read committed', ro: 'off' });
      // a write the role may make (portal_api has USAGE on this sequence) is refused read-only
      await expect(
        db.run(s, (tx) => tx.query(`SELECT nextval('audit.alert_id_seq')`), { snapshot: true }),
      ).rejects.toThrow(/read-only transaction/);
    });
  });

  describe('GET /v1/account/outstanding', () => {
    it('two-dealer leak: outstanding never shows firm B', async () => {
      const a = await owner(firmA);
      const b = await owner(firmB);
      // Raw bodies: a zod parse could strip an extra (leaked) key.
      const oa = rawBody(await get(a, OUTSTANDING));
      expect(Object.keys(oa).sort()).toEqual(['asOf', 'data']);
      expect(oa['asOf']).toBe(ASOF_A);
      const itemsA = (oa['data'] as { items: { id: string }[] }).items;
      expect(itemsA.map((i) => i.id).sort()).toEqual([...idsA].sort());
      const textA = JSON.stringify(oa);
      for (const leak of [firmB, codeB, 'IN-8001', '77777.77', ...idsB])
        expect(textA).not.toContain(leak);
      const ob = rawBody(await get(b, OUTSTANDING));
      expect(ob).toEqual({ data: outstandingB(), asOf: ASOF_B });
      const textB = JSON.stringify(ob);
      for (const leak of [firmA, codeA, 'IN-9001', ...idsA]) expect(textB).not.toContain(leak);
    });

    it('role: every role can read outstanding', async () => {
      for (const role of ROLES) {
        const res = await get(await owner(firmB, role), OUTSTANDING);
        expect(res.statusCode, role).toBe(200);
        expect(rawBody(res), role).toEqual({ data: outstandingB(), asOf: ASOF_B });
      }
    });

    it('outstanding ties only when the ledger agrees', async () => {
      // Firm B: the sync found a tie and the ledger up to today (0 + 77777.77) equals
      // Outstanding less cheques in hand: the R15 line can show the real ledger figure.
      const b = rawBody(await get(await owner(firmB), OUTSTANDING))['data'];
      expect(b).toMatchObject({ ledgerBalance: '77777.77', tiesToLedger: true });
      // Firm A: no sync tie recorded (a plan 3 row), and 1000.00 is not 2810.25 + 400.00.
      const a = rawBody(await get(await owner(firmA), OUTSTANDING))['data'];
      expect(a).toMatchObject({ ledgerBalance: '1000.00', tiesToLedger: false });
      // A firm whose stored tie says true but whose ledger up to today (100 + 150; the receipt
      // dated tomorrow left out) is not Outstanding less cheques: the API's own check wins.
      const c = await seed.firm();
      await seed.account(c, { syncedAt: ASOF_A, opening: '100.00', osTies: true });
      await seed.openItems(c, [
        {
          code: 'IN',
          number: 'IN-7001',
          postedOn: '2026-11-01',
          dueOn: '2026-12-01',
          open: '150.00',
        },
      ]);
      await seed.ledgerLines(c, [
        { postedOn: '2026-11-01', code: 'IN', number: 'IN-7001', debit: '150.00' },
        // dated after today: not in the ledger up to today
        { postedOn: '2026-11-21', code: 'RCT', number: 'RCT-1', credit: '100.00' },
      ]);
      const oc = rawBody(await get(await owner(c), OUTSTANDING))['data'];
      expect(oc).toMatchObject({ total: '150.00', ledgerBalance: '250.00', tiesToLedger: false });
    });

    it('outstanding buckets match the Sales Connect rule', async () => {
      const body = rawBody(await get(await owner(firmA), OUTSTANDING));
      const data = body['data'] as Record<string, unknown>;
      // overdue = 1000.00 + 10.00 (due today) - 300.25 (CN); due in 3 -> 7-day; due in 20 -> later
      expect(data).toMatchObject({
        overdue: '709.75',
        dueIn7: '500.50',
        dueLater: '2000.00',
        chequesInHand: '-400.00',
        total: '2810.25',
      });
      // the shared port is the single source of the rule
      const shared = bucketOpenItems(
        ITEMS_A.map((i) => ({ kind: i.kind ?? 'document', open: i.open, dueOn: i.dueOn ?? null })),
        '2026-11-20',
      );
      expect(data).toMatchObject({ ...shared });
      // ordered by posted_on, then seq; overdueDays only for past-due (or due today) documents
      expect(data['items']).toEqual([
        {
          id: idsA[0],
          kind: 'document',
          code: 'IN',
          number: 'IN-9001',
          postedOn: '2026-09-01',
          dueOn: '2026-10-01',
          overdueDays: 50,
          amount: '1000.00',
          open: '1000.00',
          cheque: null,
        },
        {
          id: idsA[5],
          kind: 'document',
          code: 'IN',
          number: 'IN-9005',
          postedOn: '2026-10-20',
          dueOn: '2026-11-20',
          overdueDays: 0,
          amount: '10.00',
          open: '10.00',
          cheque: null,
        },
        {
          id: idsA[1],
          kind: 'document',
          code: 'IN',
          number: 'IN-9002',
          postedOn: '2026-11-01',
          dueOn: '2026-11-23',
          overdueDays: null,
          amount: '800.00',
          open: '500.50',
          cheque: null,
        },
        {
          id: idsA[2],
          kind: 'document',
          code: 'CN',
          number: 'CN-9003',
          postedOn: '2026-11-05',
          dueOn: '2026-11-05',
          overdueDays: 15,
          amount: '-300.25',
          open: '-300.25',
          cheque: null,
        },
        {
          id: idsA[3],
          kind: 'document',
          code: 'IN',
          number: 'IN-9004',
          postedOn: '2026-11-10',
          dueOn: '2026-12-10',
          overdueDays: null,
          amount: '2000.00',
          open: '2000.00',
          cheque: null,
        },
        {
          id: idsA[4],
          kind: 'cheque',
          code: null,
          number: 'CHQ-1',
          postedOn: '2026-11-18',
          dueOn: null,
          overdueDays: null,
          amount: '-400.00',
          open: '-400.00',
          cheque: { number: '000123', bank: 'Synthetic Bank', date: '2026-11-25' },
        },
      ]);
    });
  });
});
