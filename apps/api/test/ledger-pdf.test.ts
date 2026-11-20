import { ApiErrorBody, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsController } from '../src/account/documents.controller.js';
import { LedgerController } from '../src/account/ledger.controller.js';
import { renderLedgerPdf } from '../src/account/ledger-pdf.js';
import { PERMISSION_KEY } from '../src/scope/permission.decorator.js';
import { makeApp } from './helpers.js';
import { readPdf } from './helpers/pdf.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Every fixture is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF = '2026-11-20T05:45:00.000Z';
const RANGE = '?from=2025-04-01&to=2026-11-20';
const A4 = { width: 595.28, height: 841.89 };

const NAME_A = 'Synthetic Traders Alpha';
const NAME_B = 'Synthetic Retail Beta';
const GSTIN_A = '24ABCDE1234F1Z5';

describe('GET /v1/ledger/pdf', () => {
  let app: NestFastifyApplication;
  let seed: Seeder;
  let firmA: string;
  let firmB: string;
  let codeA: string;

  const get = (cred: string, q: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/ledger/pdf${q}`,
      headers: { cookie: cred, 'user-agent': CHROME_UA },
    });
  const session = async (firmId: string, role: Role = 'owner') => {
    const p = await seed.person();
    await seed.membership(p, firmId, role);
    return { personId: p, cred: await loginAs(app, { personId: p, firmId, role, kind: 'pc' }) };
  };

  beforeAll(async () => {
    seed = await Seeder.open();
    app = await makeApp({}, undefined, { clock: { now: () => NOW } });
    firmA = await seed.firm();
    firmB = await seed.firm();
    codeA = await seed.cardCode(firmA);
    await seed.account(firmA, {
      syncedAt: ASOF,
      cardName: NAME_A,
      gstin: GSTIN_A,
      opening: '1000.00',
    });
    await seed.account(firmB, { syncedAt: ASOF, cardName: NAME_B, opening: '-50.00' });
    await seed.ledgerLines(firmA, [
      { postedOn: '2025-05-10', code: 'IN', number: 'IN-101', debit: '123456.00' },
      { postedOn: '2026-04-15', code: 'RCT', number: 'RCT-7', credit: '300.00' },
      { postedOn: '2026-11-05', code: 'CN', number: 'CN-9', credit: '200.25' },
    ]);
    await seed.ledgerLines(firmB, [
      { postedOn: '2026-06-01', code: 'IN', number: 'IN-B77', debit: '77777.77' },
    ]);
  });
  afterAll(async () => {
    await app.close();
    await seed.close();
  });

  it('two-dealer leak: ledger PDF shows only firm A', async () => {
    const { cred } = await session(firmA);
    const res = await get(cred, `${RANGE}&firmId=${firmB}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="ledger-${codeA}-2025-04-01-2026-11-20.pdf"`,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const { text } = await readPdf(res.rawPayload);
    expect(text).toContain(NAME_A);
    expect(text).toContain(codeA);
    expect(text).toContain(GSTIN_A);
    expect(text).toContain('IN-101');
    expect(text).not.toContain(NAME_B);
    expect(text).not.toContain('IN-B77');
    expect(text).not.toContain('77,777.77');
    // firm B's own PDF has none of firm A's
    const b = await readPdf((await get((await session(firmB)).cred, RANGE)).rawPayload);
    expect(b.text).toContain(NAME_B);
    expect(b.text).toContain('IN-B77');
    expect(b.text).not.toContain(NAME_A);
    expect(b.text).not.toContain('IN-101');
  });

  it('role: purchaser and viewer cannot download the ledger PDF', async () => {
    for (const role of ['purchaser', 'viewer'] as const) {
      const res = await get((await session(firmA, role)).cred, RANGE);
      expect(res.statusCode, role).toBe(403);
      expect(ApiErrorBody.parse(res.json()).error.code, role).toBe('forbidden');
    }
    for (const role of ['owner', 'accounts'] as const) {
      const res = await get((await session(firmA, role)).cred, RANGE);
      expect(res.statusCode, role).toBe(200);
      expect(res.rawPayload.subarray(0, 5).toString(), role).toBe('%PDF-');
    }
  });

  it('ledger PDF has opening, lines, closing and no ageing', async () => {
    const res = await get(
      (await session(firmA, 'accounts')).cred,
      '?from=2026-04-01&to=2026-11-20',
    );
    expect(res.statusCode).toBe(200);
    const { text } = await readPdf(res.rawPayload);
    expect(text).toContain('Ledger statement');
    expect(text).toContain(NAME_A);
    expect(text).toContain('Period 01-04-2026 to 20-11-2026');
    expect(text).toContain('Opening balance');
    expect(text).toContain('Closing balance');
    expect(text).toContain('RCT-7');
    expect(text).toContain('CN-9');
    // opening 1000.00 + 123456.00; closing after the receipt and the credit note
    expect(text).toContain('₹1,24,456.00 Dr');
    expect(text).toContain('₹1,23,955.75 Dr');
    expect(text).toContain('₹');
    expect(text).toContain('As of 20-11-2026 11:15 IST');
    // IN-101 is before the range: only in the opening balance
    expect(text).not.toContain('IN-101');
    expect(text).not.toMatch(/overdue|\bdue\b|ageing|aging/i);
    expect(text).not.toContain('Due');
  });

  it('ledger PDF is A4 with page numbers', async () => {
    const statement = {
      from: '2026-04-01',
      to: '2026-11-20',
      windowStart: '2025-04-01',
      opening: '0.00',
      debit: '150.00',
      credit: '0.00',
      closing: '150.00',
      lines: Array.from({ length: 150 }, (_, i) => ({
        date: '2026-06-01',
        code: 'IN' as const,
        number: `IN-${5000 + i}`,
        narration: `Synthetic line ${i} with a long narration that has to be cut to one line in the table`,
        debit: '1.00',
        credit: '0.00',
        balance: `${i + 1}.00`,
        cancelled: i === 3,
      })),
    };
    const pdf = await renderLedgerPdf(statement, {
      firmName: NAME_A,
      cardCode: 'C-TEST',
      gstin: null,
      asOf: new Date(ASOF),
    });
    const { pages } = await readPdf(pdf);
    expect(pages.length).toBeGreaterThan(2);
    pages.forEach((p, i) => {
      expect(p.width).toBeCloseTo(A4.width, 1);
      expect(p.height).toBeCloseTo(A4.height, 1);
      expect(p.text).toContain(`Page ${i + 1} of ${pages.length}`);
      // the table header repeats on every page
      expect(p.text).toContain('Particulars');
    });
    const all = pages.map((p) => p.text).join(' ');
    for (let i = 0; i < 150; i++) expect(all).toContain(`IN-${5000 + i}`);
    expect(all).toContain('Closing balance');
    // the closing row ends the table on the last page
    expect(pages.at(-1)?.text).toContain('Closing balance');
  });

  it('ledger PDF download is audited and limited', async () => {
    const { personId, cred } = await session(firmA, 'owner');
    expect((await get(cred, '?from=2026-11-01&to=2026-11-20')).statusCode).toBe(200);
    const r = await seed.admin.query<{ firm_id: string; detail: Record<string, unknown> }>(
      `SELECT firm_id, detail FROM audit.event WHERE actor_person_id = $1 AND action = 'ledger.pdf'`,
      [personId],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.firm_id).toBe(firmA);
    expect(r.rows[0]?.detail).toMatchObject({ from: '2026-11-01', to: '2026-11-20' });
    const bad = await get(cred, '?from=2026-11-10&to=2026-11-01');
    expect(bad.statusCode).toBe(400);
    expect(ApiErrorBody.parse(bad.json()).error.code).toBe('bad_range');
  });

  it('stale data refuses the ledger PDF', async () => {
    const stale = await seed.firm();
    await seed.account(stale, {
      syncedAt: new Date(NOW - 25 * 3_600_000).toISOString(),
      cardName: NAME_B,
    });
    const res = await get((await session(stale)).cred, RANGE);
    expect(res.statusCode).toBe(503);
    expect(ApiErrorBody.parse(res.json()).error.code).toBe('data_stale');
    const never = await seed.firm();
    const n = await get((await session(never)).cred, RANGE);
    expect(n.statusCode).toBe(404);
    expect(ApiErrorBody.parse(n.json()).error.code).toBe('not_synced');
  });

  it('each download route requires its own permission', () => {
    // ledger.pdf and ledger.view map to the same roles today: only the metadata tells them apart
    const perm = (handler: object) => Reflect.getMetadata(PERMISSION_KEY, handler) as unknown;
    expect(perm(LedgerController.prototype.pdf)).toBe('ledger.pdf');
    expect(perm(LedgerController.prototype.ledger)).toBe('ledger.view');
    expect(perm(DocumentsController.prototype.pdf)).toBe('documents.pdf');
    expect(perm(DocumentsController.prototype.list)).toBe('documents.list');
  });

  it('a 2,000-line ledger PDF with long narrations renders in under 3 s', async () => {
    const narration = `Synthetic receipt against invoices ${'and a long SAP narration '.repeat(8)}`;
    const statement = {
      from: '2025-04-01',
      to: '2026-11-20',
      windowStart: '2025-04-01',
      opening: '0.00',
      debit: '2000.00',
      credit: '0.00',
      closing: '2000.00',
      lines: Array.from({ length: 2000 }, (_, i) => ({
        date: '2026-06-01',
        code: 'IN' as const,
        number: `IN-${10000 + i}`,
        narration: `${narration}${i}`,
        debit: '1.00',
        credit: '0.00',
        balance: `${i + 1}.00`,
        cancelled: false,
      })),
    };
    const t0 = performance.now();
    const pdf = await renderLedgerPdf(statement, {
      firmName: NAME_A,
      cardCode: 'C-TEST',
      gstin: null,
      asOf: new Date(ASOF),
    });
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000);
    const { pages, text } = await readPdf(pdf);
    expect(pages.at(-1)?.text).toContain('Closing balance');
    expect(text).toContain('IN-11999');
    // cut to one line, ending in an ellipsis
    expect(text).toContain('…');
  }, 20_000);
});
