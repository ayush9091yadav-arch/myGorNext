import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bucketOpenItems,
  DATA_START,
  fromPaise,
  ledgerBalanceOf,
  toPaise,
} from '@mygronext/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_FIRMS } from '../scripts/dev-firms.ts';
import { writeDevAccountData } from '../scripts/dev-account-fixtures.ts';
import { buildFirmDataset, type FirmDataset } from '../src/account/build.js';
import { pdfMatches } from '../src/account/pdf-check.js';
import { financialYear, FsPdfSource } from '../src/account/pdf-source.js';
import { FixtureAccountSource } from '../src/account/sap-source.js';

const TODAY = '2026-11-20';
const WINDOW_START = '2025-04-01';
let dir: string;
const built = new Map<string, FirmDataset>();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dev-fixtures-'));
  await writeDevAccountData(dir, TODAY);
  const source = new FixtureAccountSource(join(dir, 'sap'), 'test');
  for (const f of DEV_FIRMS) {
    const rows = await source.rows(f.cardCode, WINDOW_START);
    built.set(
      f.cardCode,
      buildFirmDataset(rows, { cardCode: f.cardCode, windowStart: WINDOW_START }),
    );
  }
}, 120_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ds = (card: string): FirmDataset => {
  const d = built.get(card);
  if (d === undefined) throw new Error(`no dataset for ${card}`);
  return d;
};

describe('dev account fixtures', () => {
  it('three synthetic firms; C-DEV-0001 and C-DEV-0002 share a group (two-firm person)', () => {
    expect(DEV_FIRMS.map((f) => [f.cardCode, f.name, f.groupKey])).toEqual([
      ['C-DEV-0001', 'Sample Electronics', 'dev'],
      ['C-DEV-0002', 'Sample Appliances', 'dev'],
      ['C-DEV-0003', 'Sample Digital', 'dev3'],
    ]);
  });

  it('dev fixtures reconcile and build', () => {
    for (const f of DEV_FIRMS) {
      const d = ds(f.cardCode);
      expect(d.check.ok, f.cardCode).toBe(true);
      expect(d.account.cardName).toBe(f.name);
      expect(d.account.gstin).toBe(f.gstin);
      expect(d.lines.length, f.cardCode).toBeGreaterThanOrEqual(120);

      const dates = d.lines.map((l) => l.postedOn);
      expect(dates[0]! >= WINDOW_START).toBe(true);
      expect(dates.at(-1)! <= TODAY).toBe(true);
      expect([...dates].sort()).toEqual(dates);
      // Activity in both financial years and recently.
      expect(dates.some((x) => x < '2026-04-01')).toBe(true);
      expect(dates.filter((x) => x >= '2026-10-01').length).toBeGreaterThanOrEqual(8);

      const codes = new Set(d.lines.map((l) => l.code));
      for (const c of ['IN', 'CN', 'GR', 'RCT', 'JE'] as const)
        expect(codes.has(c), `${f.cardCode} ${c}`).toBe(true);
      expect(d.lines.some((l) => l.narration.startsWith('Cancellation of IN '))).toBe(true);
      expect(d.lines.some((l) => /Cancelled by IN \d+$/.test(l.narration))).toBe(true);
      expect(d.lines.some((l) => l.code === 'RCT' && l.narration.includes('Cheque '))).toBe(true);
      expect(d.lines.some((l) => l.code === 'RCT' && l.narration.includes('Bank transfer'))).toBe(
        true,
      );
      expect(d.lines.some((l) => l.code === 'CN' && l.narration.includes('Against IN '))).toBe(
        true,
      );

      // Invoices are an electronics distributor's: ₹20k to ₹4 lakh, with paise.
      const invoices = d.lines.filter((l) => l.code === 'IN' && !l.cancelled);
      for (const l of invoices) {
        expect(toPaise(l.debit)).toBeGreaterThanOrEqual(2_000_000n);
        expect(toPaise(l.debit)).toBeLessThanOrEqual(40_000_000n);
      }
      expect(invoices.some((l) => !l.debit.endsWith('.00'))).toBe(true);
    }
  });

  it('C-DEV-0001 has a cheque returned unpaid within a week of its receipt', () => {
    const lines = ds('C-DEV-0001').lines;
    const reversal = lines.find((l) => l.narration.startsWith('Cancellation of RCT '));
    expect(reversal).toBeDefined();
    const orig = lines.find(
      (l) => l.code === 'RCT' && l.number === reversal!.number && l !== reversal,
    );
    expect(orig?.narration).toMatch(/^Receipt · Cheque \d+ .*· Cancelled$/);
    expect(orig!.credit).toBe(reversal!.debit);
    const gap = (Date.parse(reversal!.postedOn) - Date.parse(orig!.postedOn)) / 86_400_000;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(7);
  });

  it('open items fill every bucket and add up to the closing balance', () => {
    for (const f of DEV_FIRMS) {
      const d = ds(f.cardCode);
      const b = bucketOpenItems(d.openItems, TODAY);
      expect(toPaise(b.overdue), f.cardCode).toBeGreaterThan(0n);
      expect(toPaise(b.dueIn7), f.cardCode).toBeGreaterThan(0n);
      expect(toPaise(b.dueLater), f.cardCode).toBeGreaterThan(0n);
      expect(toPaise(b.chequesInHand), f.cardCode).toBeGreaterThan(0n);
      const cheques = d.openItems.filter((o) => o.kind === 'cheque');
      expect(cheques.length).toBeGreaterThanOrEqual(1);
      expect(cheques.length).toBeLessThanOrEqual(2);
      for (const c of cheques) expect(c.chequeDate! > TODAY).toBe(true);
      const ledgerOpen = d.openItems
        .filter((o) => o.kind === 'document')
        .reduce((s, o) => s + toPaise(o.open), 0n);
      expect(ledgerOpen).toBe(toPaise(d.account.sapBalance));
    }
  });

  it('every IN, CN and GR in the ledger is a document; most have a checked PDF', async () => {
    const pdf = new FsPdfSource(join(dir, 'pdf'), 'test');
    for (const f of DEV_FIRMS) {
      const d = ds(f.cardCode);
      const docs = new Map(d.documents.map((x) => [`${x.code}:${x.number}`, x]));
      for (const l of d.lines) {
        if (l.code !== 'IN' && l.code !== 'CN' && l.code !== 'GR') continue;
        if (l.narration.startsWith('Cancellation of')) continue;
        expect(docs.has(`${l.code}:${l.number}`), `${f.cardCode} ${l.code} ${l.number}`).toBe(true);
      }

      const keys = new Map<string, string>();
      let missing = 0;
      for (const doc of d.documents) {
        const rows = await pdf.manifest(financialYear(doc.docDate));
        const row = rows.find(
          (r) => r.type === (doc.sapType === 13 ? 'INV' : 'CN') && r.docEntry === doc.docEntry,
        );
        if (row?.status === 'uploaded' && row.s3Key !== null) {
          expect(row.cardCode).toBe(f.cardCode);
          expect(row.docNum).toBe(Number(doc.number));
          expect(existsSync(join(dir, 'pdf', row.s3Key))).toBe(true);
          keys.set(`${doc.code}:${doc.number}`, row.s3Key);
        } else missing++;
      }
      expect(missing).toBeGreaterThanOrEqual(2);
      expect(keys.size).toBeGreaterThanOrEqual(d.documents.length * 0.9);

      // A sample of the files passes the publisher's in-file check.
      for (const code of ['IN', 'CN', 'GR'] as const) {
        const doc = d.documents.find((x) => x.code === code && keys.has(`${code}:${x.number}`));
        const bytes = await pdf.get(keys.get(`${code}:${doc!.number}`)!);
        expect(await pdfMatches(bytes!, { number: doc!.number, gstin: f.gstin })).toBe(true);
        // The number is printed once as the document's own, never only inside another number.
        expect(await pdfMatches(bytes!, { number: doc!.number, gstin: '24AAAAA0000A0Z0' })).toBe(
          false,
        );
      }
    }
  }, 60_000);

  it('ledger closing today equals outstanding total less cheques in hand (Ruling R16)', async () => {
    // As the sync stores it: the DATA_START window, older open documents rolled into one line.
    const source = new FixtureAccountSource(join(dir, 'sap'), 'test');
    for (const f of DEV_FIRMS) {
      const rows = await source.rows(f.cardCode, DATA_START);
      const d = buildFirmDataset(rows, { cardCode: f.cardCode, windowStart: DATA_START });
      expect(d.check.ok, f.cardCode).toBe(true);
      expect(
        d.lines.every((l) => l.postedOn >= DATA_START),
        f.cardCode,
      ).toBe(true);
      expect(
        d.openItems.every((o) => o.postedOn >= DATA_START),
        f.cardCode,
      ).toBe(true);
      const closing =
        toPaise(d.account.opening) +
        d.lines
          .filter((l) => l.postedOn <= TODAY)
          .reduce((a, l) => a + toPaise(l.debit) - toPaise(l.credit), 0n);
      const b = bucketOpenItems(d.openItems, TODAY);
      expect(ledgerBalanceOf(b), f.cardCode).toBe(fromPaise(closing));
      // the roll-up keeps the total of the full two-year listing
      expect(b.total, f.cardCode).toBe(bucketOpenItems(ds(f.cardCode).openItems, TODAY).total);
    }
  });
});
