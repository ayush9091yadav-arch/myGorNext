/**
 * Ruling 98d: the rolled lines end to end. The worker's AccountSync (imported by relative path, test only: the API image never holds
 * worker code) publishes
 * synthetic SAP rows into the local database, and the API reads them back. The answer is also
 * the web test's fixture (apps/web/test/fixtures/rolled-outstanding.json), so the web renders
 * exactly what this pipeline produces.
 */
import { readFileSync } from 'node:fs';
import {
  bucketOpenItems,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  type Outstanding,
} from '@mygronext/shared';
import { buildFirmDataset } from '../../sync-worker/src/account/build.js';
import type { SapAccountRows, SapOpenItemRow } from '../../sync-worker/src/account/queries.js';
import { AccountSync } from '../../sync-worker/src/account/sync.js';
import { createLogger } from '../../sync-worker/src/logger.js';
import { sapRowsTied } from '../../sync-worker/test/fixtures/account-sap.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devEnv, makeApp } from './helpers.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// 2026-11-20 11:30 IST; the sync ran a quarter of an hour earlier.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const SYNCED = new Date(NOW - 15 * 60_000);
const TODAY = '2026-11-20';
const WEB_FIXTURE = new URL('../../web/test/fixtures/rolled-outstanding.json', import.meta.url);

/** An open-items row as the SAP query prints it. */
const openRow = (
  o: Partial<SapOpenItemRow> & Pick<SapOpenItemRow, 'BillNo' | 'OS'>,
): SapOpenItemRow => ({
  Tab: 1,
  DocType: 'A/R INVOICE',
  PostingDate: '2026-02-10',
  DueDate: '2026-03-12',
  DaysLeft: -250,
  OverdueDays: 250,
  BillTo: o.OS,
  Credit: '0.00',
  CheckNum: null,
  BankCode: null,
  CheckDate: null,
  CheckAmt: null,
  ...o,
});

/** A zero-sum pair dated before DATA_START: its roll line sums to nothing. */
const zeroPair = (): SapOpenItemRow[] => [
  openRow({ BillNo: '4901', OS: '320.00' }),
  openRow({
    BillNo: '4902',
    OS: '-320.00',
    DocType: 'A/R CREDIT MEMO',
    BillTo: '0.00',
    Credit: '320.00',
  }),
];

/** The tied fixture with 750.00 of it moved to an invoice from before DATA_START (still ties),
 *  a zero-sum pair before DATA_START, and a cheque received before DATA_START still in hand. */
function rolledRows(card: string): SapAccountRows {
  const rows = sapRowsTied();
  rows.party = rows.party.map((p) => ({ ...p, CardCode: card }));
  const inv = rows.openItems.find((o) => o.Tab === 1 && o.BillNo === '5002')!;
  inv.OS = '3870.50';
  rows.openItems.unshift(openRow({ BillNo: '4801', OS: '750.00' }), ...zeroPair());
  rows.openItems.push(
    openRow({
      Tab: 2,
      BillNo: '4801',
      PostingDate: '2026-03-01',
      OS: '400.00',
      CheckNum: 555001,
      BankCode: 'HDFC',
      CheckDate: '2026-03-25',
      CheckAmt: '400.000000',
    }),
  );
  return rows;
}

describe('rolled lines end to end (Ruling 98)', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let pool: pg.Pool;

  const outstanding = async (firmId: string) => {
    const p = await seed.person();
    await seed.membership(p, firmId, 'owner');
    const cred = await loginAs(app, { personId: p, firmId, role: 'owner', kind: 'pc' });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/account/outstanding',
      headers: { cookie: cred, 'user-agent': CHROME_UA },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { data: Outstanding; asOf: string };
  };

  const sync = async (firmId: string, rows: SapAccountRows) => {
    const s = new AccountSync({
      pool,
      source: { rows: () => Promise.resolve(structuredClone(rows)) },
      log: createLogger({ write: () => undefined }, 'silent'),
      now: () => SYNCED,
    });
    expect(await s.runFirm(firmId)).toBe('ok');
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    pool = new pg.Pool({ connectionString: devEnv()['DATABASE_URL_SYNC'], max: 2 });
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
    await seed.close();
  });

  it('rolled opening and cheque lines go from sync to the API', async () => {
    const firm = await seed.firm();
    const card = await seed.cardCode(firm);
    const rows = rolledRows(card);
    await sync(firm, rows);
    const body = await outstanding(firm);
    const d = body.data;
    expect(body.asOf).toBe(SYNCED.toISOString());

    const opening = d.items.filter((i) => i.number === OPENING_OPEN_LABEL);
    expect(opening).toEqual([
      expect.objectContaining({
        kind: 'document',
        code: null,
        postedOn: '2026-04-01',
        dueOn: null,
        overdueDays: null,
        amount: '750.00',
        open: '750.00',
        cheque: null,
      }),
    ]);
    const cheques = d.items.filter((i) => i.number === OPENING_CHEQUES_LABEL);
    expect(cheques).toHaveLength(1);
    expect(cheques[0]).toMatchObject({ kind: 'cheque', dueOn: null, postedOn: '2026-04-01' });
    // Nothing listed is dated before DATA_START; the zero-sum pair left no trace.
    expect(d.items.every((i) => i.postedOn >= '2026-04-01')).toBe(true);
    for (const n of ['4801', '4901', '4902'])
      expect(d.items.some((i) => i.number === n)).toBe(false);

    // The rolled line has no due date, so it counts as overdue (Ruling 87.3); the totals are the
    // builder's, unchanged by the roll.
    const ds = buildFirmDataset(rows, { cardCode: card, windowStart: '2026-04-01', today: TODAY });
    const b = bucketOpenItems(ds.openItems, TODAY);
    expect(d).toMatchObject({
      overdue: b.overdue,
      dueIn7: b.dueIn7,
      dueLater: b.dueLater,
      chequesInHand: b.chequesInHand,
      total: b.total,
    });
    const withoutRoll = bucketOpenItems(
      ds.openItems.filter((o) => o.number !== OPENING_OPEN_LABEL),
      TODAY,
    );
    expect(Number(b.overdue) - Number(withoutRoll.overdue)).toBeCloseTo(750, 2);
    // Moving 750.00 to before DATA_START kept the tie: the R15 line can show.
    expect(d).toMatchObject({ ledgerBalance: '4132.85', tiesToLedger: true });

    // The web test renders this very body (ids replaced by stable ones).
    const stable = JSON.parse(
      JSON.stringify(body).replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        (() => {
          const seen = new Map<string, string>();
          return (id: string) => {
            if (!seen.has(id))
              seen.set(id, `00000000-0000-4000-8000-${String(seen.size + 1).padStart(12, '0')}`);
            return seen.get(id)!;
          };
        })(),
      ),
    ) as unknown;
    expect(stable).toEqual(JSON.parse(readFileSync(WEB_FIXTURE, 'utf8')));
  });

  it('a zero-sum opening roll is not shown', async () => {
    const firm = await seed.firm();
    const card = await seed.cardCode(firm);
    const rows = sapRowsTied();
    rows.party = rows.party.map((p) => ({ ...p, CardCode: card }));
    rows.openItems.unshift(...zeroPair());
    await sync(firm, rows);
    const d = (await outstanding(firm)).data;
    expect(d.items.some((i) => i.number === OPENING_OPEN_LABEL)).toBe(false);
    expect(d.items.some((i) => i.number === OPENING_CHEQUES_LABEL)).toBe(false);
    expect(d.tiesToLedger).toBe(true);
  });
});
