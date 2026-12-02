import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bucketOpenItems,
  DATA_START,
  fromPaise,
  ledgerBalanceOf,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
  DeliveryFeedResponse,
  toPaise,
} from '@mygronext/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_FIRMS } from '../scripts/dev-firms.ts';
import {
  devAccountData,
  readCatalogueCodes,
  writeDevAccountData,
} from '../scripts/dev-account-fixtures.ts';
import { devCatalogue } from '../scripts/dev-catalogue-fixtures.ts';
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
      buildFirmDataset(rows, { cardCode: f.cardCode, windowStart: WINDOW_START, today: TODAY }),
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
      // Post-dated cheques; C-DEV-0003 also still holds one received before DATA_START.
      for (const c of cheques.filter((x) => x.postedOn >= DATA_START))
        expect(c.chequeDate! > TODAY).toBe(true);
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
      const d = buildFirmDataset(rows, {
        cardCode: f.cardCode,
        windowStart: DATA_START,
        today: TODAY,
      });
      expect(d.check.ok, f.cardCode).toBe(true);
      // The builder's own check (Ruling 99) agrees.
      expect(d.osCheck.ok, f.cardCode).toBe(true);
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

  it('plan 4 shapes: LR facts, the rolled cheque line, a zero opening roll not shown', async () => {
    const source = new FixtureAccountSource(join(dir, 'sap'), 'test');
    const stored = new Map<string, FirmDataset>();
    for (const f of DEV_FIRMS) {
      const rows = await source.rows(f.cardCode, DATA_START);
      stored.set(
        f.cardCode,
        buildFirmDataset(rows, { cardCode: f.cardCode, windowStart: DATA_START, today: TODAY }),
      );
      // Most live invoices are dispatched with an LR; credit notes never carry one.
      const docs = ds(f.cardCode).documents;
      const invoices = docs.filter((d) => d.sapType === 13 && !d.cancelled);
      const withLr = invoices.filter((d) => d.lrNumber !== null);
      expect(withLr.length / invoices.length, f.cardCode).toBeGreaterThan(0.7);
      expect(withLr.length, f.cardCode).toBeLessThan(invoices.length);
      for (const d of withLr) expect(d.lrDate! >= d.docDate).toBe(true);
      expect(docs.filter((d) => d.sapType === 14).every((d) => d.lrNumber === null)).toBe(true);
    }
    // Staff text in the LR field is dropped (somewhere in the dev data).
    const raw = await source.rows('C-DEV-0001', WINDOW_START);
    expect(raw.documents.some((d) => d.LrNo === 'call transporter')).toBe(true);

    const c3 = stored.get('C-DEV-0003')!;
    const rolled = c3.openItems.filter((o) => o.number === OPENING_CHEQUES_LABEL);
    expect(rolled).toHaveLength(1);
    expect(rolled[0]).toMatchObject({ kind: 'cheque', chequeNumber: null, chequeBank: null });
    // C-DEV-0002's open items from before DATA_START cancel out: no opening line.
    const rawTwo = await source.rows('C-DEV-0002', WINDOW_START);
    expect(rawTwo.openItems.filter((o) => o.Tab === 1 && o.PostingDate! < DATA_START).length).toBe(
      2,
    );
    expect(stored.get('C-DEV-0002')!.openItems.some((o) => o.number === OPENING_OPEN_LABEL)).toBe(
      false,
    );
    for (const d of stored.values()) expect(d.osCheck.ok).toBe(true);
  });
});

describe('dev account fixtures: bought items', () => {
  it('invoice item codes come from the dev catalogue; cancelled invoices do not count', () => {
    const listed = new Set(
      devCatalogue(TODAY)
        .feed.items.filter((i) => i.displayStatus === 'Enabled' && i.brand !== 'DORMANT')
        .filter((i) => i.group !== 'SERVICE-SPARES')
        .map((i) => i.code),
    );
    for (const { firm, rows, documents } of devAccountData(TODAY)) {
      expect(rows.invoiceItems.length, firm.cardCode).toBeGreaterThanOrEqual(3);
      for (const r of rows.invoiceItems) expect(listed.has(r.ItemCode), r.ItemCode).toBe(true);
      // exactly the items of live invoices (CANCELED = 'N'), each with its last invoice date
      const last = new Map<string, string>();
      for (const d of documents)
        if (d.objType === 13 && d.canceled === 'N')
          for (const it of d.items)
            if (it.code !== undefined && (last.get(it.code) ?? '') < d.date)
              last.set(it.code, d.date);
      expect(new Map(rows.invoiceItems.map((r) => [r.ItemCode, r.LastOn]))).toEqual(last);
      const cancelled = documents.filter((d) => d.objType === 13 && d.canceled !== 'N');
      expect(cancelled.length, firm.cardCode).toBeGreaterThan(0);
    }
  });

  it('a given catalogue is used, its groups matched to the partner where it can be', () => {
    const catalogue = [
      { code: 'TV-1', group: 'LED-TV' },
      { code: 'TV-2', group: 'LED-TV' },
      { code: 'SB-1', group: 'SOUNDBAR' },
      { code: 'LP-1', group: 'LAPTOP' },
    ];
    const [tvShop, appliances, digital] = devAccountData(TODAY, catalogue);
    expect(new Set(tvShop!.rows.invoiceItems.map((r) => r.ItemCode))).toEqual(
      new Set(['TV-1', 'TV-2', 'SB-1']),
    );
    // no fridge in this catalogue: any code will do
    for (const r of appliances!.rows.invoiceItems)
      expect(catalogue.map((c) => c.code)).toContain(r.ItemCode);
    expect(digital!.rows.invoiceItems.map((r) => r.ItemCode)).toEqual(['LP-1']);
    // the rest of the story does not change with the catalogue
    expect(digital!.rows.lines).toEqual(devAccountData(TODAY)[2]!.rows.lines);
  });

  it('reads the item codes of a feed.json when one is there', () => {
    const d = mkdtempSync(join(tmpdir(), 'dev-cat-codes-'));
    try {
      expect(readCatalogueCodes(d)).toBeUndefined();
      writeFileSync(join(d, 'feed.json'), JSON.stringify(devCatalogue(TODAY).feed));
      const codes = readCatalogueCodes(d)!;
      expect(codes).toHaveLength(240);
      expect(codes[0]).toEqual({ code: 'CAT-0001', group: 'LAPTOP' });
      writeFileSync(join(d, 'feed.json'), '{"v":1,"qty":1}');
      expect(() => readCatalogueCodes(d)).toThrow(/feed\.json/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('dev delivery fixtures (Ruling 94)', () => {
  it('every partner has an SC-3 answer of past facts for its own live, dispatched invoices', () => {
    for (const f of DEV_FIRMS) {
      const file = join(dir, 'deliveries', `${f.cardCode}.json`);
      const answer = DeliveryFeedResponse.parse(JSON.parse(readFileSync(file, 'utf8')));
      expect(answer.cardCode).toBe(f.cardCode);
      const live = new Map(
        ds(f.cardCode)
          .documents.filter((d) => d.sapType === 13 && !d.cancelled)
          .map((d) => [d.docEntry, d]),
      );
      expect(answer.deliveries.length).toBeGreaterThan(0);
      for (const r of answer.deliveries) {
        expect(live.has(r.invoiceDocEntry)).toBe(true);
        if (r.statusOn !== null) expect(r.statusOn <= TODAY).toBe(true);
        if (r.status === 'delivered') expect(r.statusOn).not.toBeNull();
      }
      const kinds = new Set(answer.deliveries.map((r) => r.status));
      expect(kinds.has('delivered')).toBe(true);
    }
  });
});
