import { ApiErrorBody, type Role } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsController } from '../src/account/documents.controller.js';
import { LedgerController } from '../src/account/ledger.controller.js';
import { LEDGER_PDF_LAYOUT, renderLedgerPdf } from '../src/account/ledger-pdf.js';
import { PERMISSION_KEY } from '../src/scope/permission.decorator.js';
import { UsageEvents } from '../src/usage/usage-events.service.js';
import { makeApp } from './helpers.js';
import { readPdf } from './helpers/pdf.js';
import { CHROME_UA, loginAs, Seeder } from './helpers/session.js';

// Fixed clock: 2026-11-20 11:30 IST. Every fixture is synthetic.
const NOW = Date.parse('2026-11-20T06:00:00.000Z');
const ASOF = '2026-11-20T05:45:00.000Z';
const RANGE = '?from=2026-04-01&to=2026-11-20';
const A4 = { width: 595.28, height: 841.89 };

const NAME_A = 'Synthetic Traders Alpha';
const NAME_B = 'Synthetic Retail Beta';
const GSTIN_A = '24ABCDE1234F1Z5';

/** Each text item of page 1 with its drawn width (points). */
async function textItems(bytes: Buffer): Promise<{ str: string; width: number; x: number }[]> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const page = await (await task.promise).getPage(1);
    const c = await page.getTextContent();
    return c.items.flatMap((i) =>
      'str' in i ? [{ str: i.str, width: i.width, x: i.transform[4] as number }] : [],
    );
  } finally {
    await task.destroy();
  }
}

const line = (narration: string, i: number) => ({
  date: '2026-06-01',
  code: 'RCT' as const,
  number: `RCT-${700 + i}`,
  narration,
  debit: '0.00',
  credit: '1.00',
  balance: `${-(i + 1)}.00`,
  cancelled: false,
});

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
      { postedOn: '2026-04-02', code: 'IN', number: 'IN-101', debit: '123456.00' },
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
      `attachment; filename="ledger-${codeA}-2026-04-01-2026-11-19.pdf"`,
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
      '?from=2026-04-10&to=2026-11-20',
    );
    expect(res.statusCode).toBe(200);
    const { text } = await readPdf(res.rawPayload);
    expect(text).toContain('Ledger statement');
    expect(text).toContain(NAME_A);
    expect(text).toContain('Period 10-04-2026 to 19-11-2026');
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
    expect(r.rows[0]?.detail).toMatchObject({ from: '2026-11-01', to: '2026-11-19' });
    // Ruling 398: one usage event, with no range and no figure
    await app.get(UsageEvents).flush();
    const u = await seed.admin.query(
      `SELECT firm_id, kind, subject_type, props FROM analytics.event WHERE person_id = $1`,
      [personId],
    );
    expect(u.rows).toEqual([
      { firm_id: firmA, kind: 'ledger_download', subject_type: null, props: {} },
    ]);
    const bad = await get(cred, '?from=2026-11-10&to=2026-11-01');
    expect(bad.statusCode).toBe(400);
    expect(ApiErrorBody.parse(bad.json()).error.code).toBe('bad_range');
    // nothing before DATA_START (owner decision 20-11-2026)
    const early = await get(cred, '?from=2025-04-01&to=2026-11-20');
    expect(early.statusCode).toBe(400);
    expect(ApiErrorBody.parse(early.json()).error.code).toBe('bad_range');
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

  it('ledger PDF prints long particulars in full, wrapped, never cut', async () => {
    const narrations = [
      'Credit note · Against IN 2530012, IN 2530019',
      'Receipt · Cheque 957823 · HDFC · 05-11-2026',
      'Goods return · Against IN 2612345',
      'Receipt · Bank transfer · UTR0000AB12345678',
      'Sales invoice · Cancelled by IN 2612399 (cancelled)',
    ];
    const statement = {
      from: '2026-04-01',
      to: '2026-11-20',
      windowStart: '2025-04-01',
      opening: '0.00',
      debit: '0.00',
      credit: `${narrations.length}.00`,
      closing: `-${narrations.length}.00`,
      lines: narrations.map(line),
    };
    const pdf = await renderLedgerPdf(statement, {
      firmName: NAME_A,
      cardCode: 'C-TEST',
      gstin: null,
      asOf: new Date(ASOF),
    });
    const { text } = await readPdf(pdf);
    for (const n of narrations) expect(text).toContain(n);
    expect(text).not.toContain('…');
  });

  it('ledger PDF draws digit-heavy particulars inside the Particulars column', async () => {
    const narrations = [
      'Receipt · Cheque 111111 · HDFC · 11-11-2026',
      'Credit note · Against IN 2511111, IN 2511119',
      'Receipt · Bank transfer · UTR0000111111111111',
      // Fills wrapped lines close to the column width: tabular digits would overflow it.
      'Credit note · Against IN 2511111, IN 2511119, IN 2511118, IN 2511117, IN 2511116',
      '11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11 11',
      // Words of every length near the column width: one of them sits just under it.
      ...Array.from({ length: 14 }, (_, k) => `Ref A${'1'.repeat(20 + k)}`),
    ];
    const statement = {
      from: '2026-04-01',
      to: '2026-11-20',
      windowStart: '2026-04-01',
      opening: '0.00',
      debit: '0.00',
      credit: `${narrations.length}.00`,
      closing: `-${narrations.length}.00`,
      lines: narrations.map(line),
    };
    const items = await textItems(
      await renderLedgerPdf(statement, {
        firmName: NAME_A,
        cardCode: 'C-TEST',
        gstin: null,
        asOf: new Date(ASOF),
      }),
    );
    const part = items.find((i) => i.str === 'Particulars');
    expect(part).toBeDefined();
    const left = part?.x ?? 0;
    const right = left + LEDGER_PDF_LAYOUT.particularsWidth;
    const inPart = items.filter((i) => i.str.trim() !== '' && i.x >= left - 0.5 && i.x < right);
    expect(inPart.length).toBeGreaterThan(narrations.length);
    for (const i of inPart) expect(i.x + i.width).toBeLessThanOrEqual(right + 0.5);
  });

  it('ledger PDF amounts use tabular figures (equal widths for equal digit counts)', async () => {
    const statement = {
      from: '2026-04-01',
      to: '2026-11-20',
      windowStart: '2025-04-01',
      opening: '0.00',
      debit: '999999.98',
      credit: '0.00',
      closing: '999999.98',
      lines: [
        { ...line('Sales invoice', 0), debit: '111111.11', credit: '0.00', balance: '111111.11' },
        { ...line('Sales invoice', 1), debit: '888888.87', credit: '0.00', balance: '999999.98' },
      ],
    };
    const items = await textItems(
      await renderLedgerPdf(statement, {
        firmName: NAME_A,
        cardCode: 'C-TEST',
        gstin: null,
        asOf: new Date(ASOF),
      }),
    );
    const w = (s: string) => items.find((i) => i.str === s)?.width;
    expect(w('1,11,111.11')).toBeDefined();
    expect(w('1,11,111.11')).toBeCloseTo(w('8,88,888.87') ?? 0, 2);
  });

  // Ruling 172: the 3 s budget is wall-clock time, so a busy machine can miss it once (the
  // render takes about 1.1 s alone). Up to three tries: a real slowdown fails all three.
  it(
    'a 2,000-line ledger PDF with long narrations renders in under 3 s',
    { timeout: 20_000, retry: 2 },
    async () => {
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
      // a pathological narration is wrapped to three lines, the last one ending in an ellipsis
      expect(text).toContain('…');
    },
  );
});
