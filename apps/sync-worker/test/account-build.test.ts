import { describe, expect, it } from 'vitest';
import {
  bucketOpenItems,
  DATA_START,
  OPENING_CHEQUES_LABEL,
  OPENING_OPEN_LABEL,
} from '@mygronext/shared';
import { buildFirmDataset, RefusedFirm, sapPaise, shipToNameOf } from '../src/account/build.js';
import type { SapAccountRows } from '../src/account/queries.js';
import {
  CARD,
  CLOSING,
  SECRET,
  TIED_TODAY,
  WINDOW_START,
  sapRows,
  sapRowsTied,
  sapRowsWithFreeText,
} from './fixtures/account-sap.js';

const opts = { cardCode: CARD, windowStart: WINDOW_START, today: TIED_TODAY };
const build = (rows: SapAccountRows = sapRows()) => buildFirmDataset(rows, opts);
const byNumber = (ds: ReturnType<typeof build>, n: string) =>
  ds.lines.filter((l) => l.number === n);

describe('sapPaise', () => {
  it('rounds SAP decimals half away from zero to paise', () => {
    expect(sapPaise('1234.500000')).toBe(123450n);
    expect(sapPaise('1234.505000')).toBe(123451n);
    expect(sapPaise('1234.504999')).toBe(123450n);
    expect(sapPaise('-12.345000')).toBe(-1235n);
    expect(sapPaise('-10.00')).toBe(-1000n);
    expect(sapPaise('0')).toBe(0n);
    expect(sapPaise('7')).toBe(700n);
    expect(() => sapPaise('1e3')).toThrow(TypeError);
    expect(() => sapPaise('')).toThrow(TypeError);
  });
});

describe('buildFirmDataset', () => {
  it('running balance and closing match SAP order', () => {
    const ds = build();
    expect(ds.account).toEqual({
      cardName: 'Test Traders One',
      gstin: '24AAAAA0000A1Z5',
      windowStart: WINDOW_START,
      opening: '1000.00',
      sapBalance: CLOSING,
      ledgerToday: CLOSING,
    });
    expect(ds.lines.map((l) => l.seq)).toEqual(ds.lines.map((_, i) => i + 1));
    expect(ds.lines.map((l) => l.balance)).toEqual([
      '12800.00',
      '18700.50',
      '8700.50',
      '7520.50',
      '7020.50',
      '9020.50',
      '7020.50',
      '4020.50',
      '4270.50',
      '4020.50',
      '3020.50',
      '4020.50',
      '4320.50',
      '4120.50',
      '4132.85',
    ]);
    expect(ds.lines.at(-1)?.balance).toBe(ds.account.sapBalance);
    expect(ds.check).toEqual({ ok: true, expected: CLOSING, got: CLOSING });
    expect(ds.lines[0]).toEqual({
      seq: 1,
      postedOn: '2026-04-05',
      code: 'IN',
      number: '5001',
      narration: 'Sales invoice',
      debit: '11800.00',
      credit: '0.00',
      balance: '12800.00',
      cancelled: false,
    });
    expect(ds.lines.map((l) => l.code)).toEqual([
      'IN',
      'IN',
      'RCT',
      'GR',
      'CN',
      'IN',
      'IN',
      'RCT',
      'JE',
      'JE',
      'RCT',
      'RCT',
      'PS',
      'DT',
      null,
    ]);
    expect(ds.lines.slice(12).map((l) => l.narration)).toEqual([
      'Outgoing payment',
      'Down payment',
      'Adjustment',
    ]);
    expect(ds.lines[14]?.debit).toBe('12.35');
  });

  it('goods return is GR and names its invoice', () => {
    const [gr] = byNumber(build(), '6001');
    expect(gr).toMatchObject({
      code: 'GR',
      narration: 'Goods return · Against IN 5001',
      credit: '1180.00',
    });
    const doc = build().documents.find((d) => d.number === '6001');
    expect(doc).toMatchObject({ code: 'GR', sapType: 14, docEntry: 601, dueOn: null });
  });

  it('credit note against two invoices names both', () => {
    const [cn] = byNumber(build(), '6002');
    expect(cn).toMatchObject({ code: 'CN', narration: 'Credit note · Against IN 5001, 5002' });
    // No base invoice: the bare words, never Ref2.
    const rows = sapRows();
    rows.bases = [];
    expect(byNumber(build(rows), '6002')[0]?.narration).toBe('Credit note');
    expect(byNumber(build(rows), '6001')[0]?.narration).toBe('Goods return');
  });

  it('cancellation pair reads in standard terms', () => {
    const ds = build();
    expect(byNumber(ds, '5003')[0]).toMatchObject({
      narration: 'Sales invoice · Cancelled by IN 5004',
      cancelled: true,
    });
    expect(byNumber(ds, '5004')[0]).toMatchObject({
      narration: 'Cancellation of IN 5003',
      cancelled: true,
    });
    expect(byNumber(ds, '901')[0]).toMatchObject({
      code: 'JE',
      narration: 'Journal entry · Reversed by JE 902',
      cancelled: true,
    });
    expect(byNumber(ds, '902')[0]).toMatchObject({
      narration: 'Reversal of JE 901',
      cancelled: true,
    });
    const [rct, reversal] = byNumber(ds, '7003');
    expect(rct).toMatchObject({ narration: 'Receipt · Cash · Cancelled', cancelled: true });
    expect(reversal).toMatchObject({ narration: 'Cancellation of RCT 7003', cancelled: true });
    expect(byNumber(ds, '5001')[0]?.cancelled).toBe(false);
    // jeNumbers for a non-JE TransId never renumbers that line.
    expect(byNumber(ds, '7001')).toHaveLength(1);
  });

  it('applies JE reversal rows only to journal entry lines', () => {
    const rows = sapRows();
    // A receipt cancellation's transaction also has StornoToTr; it must not read as a JE reversal.
    rows.jeReversals.push({ TransId: 21, StornoToTr: 20, OrigNumber: 777 });
    const ds = build(rows);
    const [rct, reversal] = byNumber(ds, '7003');
    expect(rct?.narration).toBe('Receipt · Cash · Cancelled');
    expect(reversal?.narration).toBe('Cancellation of RCT 7003');
  });

  it('receipt narration uses only structured fields', () => {
    const ds = build();
    expect(byNumber(ds, '7001')[0]?.narration).toBe('Receipt · Cheque 123456 · HDFC · 15-04-2026');
    expect(byNumber(ds, '7002')[0]?.narration).toBe(
      'Receipt · Cheque 4321 · HDFC · Bank transfer · UTR12345678',
    );

    const rows = sapRows();
    const cheque = rows.cheques.find((c) => c.DocNum === 702);
    if (!cheque) throw new Error('fixture');
    (cheque as { CheckNum: unknown }).CheckNum = '12A';
    cheque.BankCode = 'NOTABANK';
    const receipt = rows.receipts.find((r) => r.DocEntry === 702);
    if (!receipt) throw new Error('fixture');
    receipt.TrsfrRef = 'paid by ram';
    expect(byNumber(build(rows), '7002')[0]?.narration).toBe('Receipt · Cheque · Bank transfer');

    receipt.TrsfrRef = null;
    receipt.CashSum = '50.000000';
    cheque.CheckNum = null;
    expect(byNumber(build(rows), '7002')[0]?.narration).toBe(
      'Receipt · Cheque · Bank transfer · Cash',
    );
  });

  it('no SAP free text reaches the dataset', () => {
    const ds = build(sapRowsWithFreeText());
    expect(JSON.stringify(ds)).not.toContain(SECRET);
    expect(ds.check.ok).toBe(true);
  });

  it('reconciliation check fails on a missing line', () => {
    const rows = sapRows();
    rows.lines.splice(3, 1);
    const ds = build(rows);
    expect(ds.check).toEqual({ ok: false, expected: CLOSING, got: '5312.85' });
  });

  it('refuses group 109 and 110 and non-customers', () => {
    const refused = (mutate: (r: SapAccountRows) => void) => {
      const rows = sapRows();
      mutate(rows);
      return () => build(rows);
    };
    const reasonOf = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(RefusedFirm);
        // The message never carries the partner's name.
        expect((e as Error).message).not.toContain('Test Traders');
        return (e as RefusedFirm).reason;
      }
      throw new Error('expected a refusal');
    };
    expect(
      reasonOf(
        refused((r) => {
          r.party = [];
        }),
      ),
    ).toBe('missing');
    expect(
      reasonOf(
        refused((r) => {
          r.party[0]!.CardType = 'S';
        }),
      ),
    ).toBe('not_customer');
    expect(
      reasonOf(
        refused((r) => {
          r.party[0]!.CardType = 'L';
        }),
      ),
    ).toBe('not_customer');
    expect(
      reasonOf(
        refused((r) => {
          r.party[0]!.GroupCode = 109;
        }),
      ),
    ).toBe('internal_group');
    expect(
      reasonOf(
        refused((r) => {
          r.party[0]!.GroupCode = 110;
        }),
      ),
    ).toBe('internal_group');
    expect(
      reasonOf(
        refused((r) => {
          r.party[0]!.CardCode = 'C-TEST-B';
        }),
      ),
    ).toBe('card_mismatch');
  });

  it('open goods return is coded GR', () => {
    const rows = sapRows();
    rows.openItems.unshift({
      Tab: 1,
      DocType: 'A/R CREDIT MEMO',
      BillNo: '6001',
      PostingDate: '2026-04-20',
      DueDate: '2026-04-20',
      DaysLeft: -50,
      OverdueDays: 50,
      BillTo: '0.00',
      Credit: '1180.00',
      OS: '-1180.00',
      CheckNum: null,
      BankCode: null,
      CheckDate: null,
      CheckAmt: null,
    });
    const docs = build(rows).openItems.filter((o) => o.kind === 'document');
    expect(docs.map((o) => [o.number, o.code])).toEqual([
      ['6001', 'GR'],
      ['5002', 'IN'],
      ['6002', 'CN'],
      ['24', null],
    ]);
  });

  it('lists open documents with their codes', () => {
    const docs = build().openItems.filter((o) => o.kind === 'document');
    expect(docs).toEqual([
      {
        seq: 1,
        kind: 'document',
        code: 'IN',
        number: '5002',
        postedOn: '2026-04-10',
        dueOn: '2026-05-10',
        amount: '5900.50',
        open: '5900.50',
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      },
      {
        seq: 2,
        kind: 'document',
        code: 'CN',
        number: '6002',
        postedOn: '2026-04-22',
        dueOn: '2026-04-22',
        amount: '-500.00',
        open: '-500.00',
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      },
      {
        seq: 3,
        kind: 'document',
        code: null,
        number: '24',
        postedOn: '2026-06-15',
        dueOn: null,
        amount: '12.35',
        open: '12.35',
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      },
    ]);
  });

  it('cheques in hand listed once per cheque', () => {
    const cheques = build().openItems.filter((o) => o.kind === 'cheque');
    expect(cheques).toEqual([
      {
        seq: 4,
        kind: 'cheque',
        code: null,
        number: '223344',
        postedOn: '2026-04-05',
        dueOn: null,
        amount: '3000.00',
        open: '3000.00',
        chequeNumber: '223344',
        chequeBank: 'SBI',
        chequeDate: '2026-07-01',
      },
    ]);
    const rows = sapRows();
    for (const r of rows.openItems) if (r.Tab === 2) r.BankCode = 'NOTABANK';
    expect(build(rows).openItems.at(-1)?.chequeBank).toBeNull();
  });

  it('cancellation documents are not listed', () => {
    const docs = build().documents;
    expect(docs.map((d) => d.number)).toEqual(['5001', '5002', '6001', '6002', '5003']);
    expect(docs.find((d) => d.number === '5003')).toEqual({
      sapType: 13,
      docEntry: 503,
      code: 'IN',
      number: '5003',
      docDate: '2026-05-01',
      dueOn: '2026-05-31',
      total: '2000.00',
      cancelled: true,
      lrNumber: null,
      lrDate: null,
      transporter: null,
      ownVehicle: false,
      vehicleNumber: null,
      ewayBillNumber: null,
      ewayBillDate: null,
      totals: null,
      shipToName: null,
    });
    expect(docs.find((d) => d.number === '6002')).toMatchObject({
      code: 'CN',
      dueOn: null,
      cancelled: false,
    });
  });

  it('only a GSTIN-shaped value counts as a GSTIN (else null: never published)', () => {
    const gstinOf = (v: string | null) => {
      const rows = sapRows();
      rows.party[0]!.GSTRegnNo = v;
      return build(rows).account.gstin;
    };
    for (const junk of [
      'NA',
      'URP',
      '-',
      '0',
      'UNREGISTERED',
      '24AAAAA0000A1Z',
      '24AAAAA0000A1Y5',
      '',
      null,
    ])
      expect(gstinOf(junk), String(junk)).toBeNull();
    expect(gstinOf(' 24aaaaa0000a1z5 ')).toBe('24AAAAA0000A1Z5');
    expect(gstinOf('27ABCDE1234F2ZP')).toBe('27ABCDE1234F2ZP');
  });

  it('open documents from before the window roll into one opening line; total unchanged', () => {
    const rows = sapRows();
    const before = (BillNo: string, OS: string, DueDate: string) => ({
      Tab: 1 as const,
      DocType: 'A/R INVOICE',
      BillNo,
      PostingDate: '2026-02-10',
      DueDate,
      DaysLeft: -60,
      OverdueDays: 60,
      BillTo: OS,
      Credit: '0.00',
      OS,
      CheckNum: null,
      BankCode: null,
      CheckDate: null,
      CheckAmt: null,
    });
    const all = build(rows).openItems;
    rows.openItems.unshift(
      before('4901', '1500.25', '2026-03-12'),
      {
        ...before('4902', '-200.00', '2026-03-01'),
        DocType: 'A/R CREDIT MEMO',
        BillTo: '0.00',
        Credit: '200.00',
      },
      before('4903', '99.75', '2026-05-20'),
    );
    const items = build(rows).openItems;
    const total = (xs: typeof items) => bucketOpenItems(xs, '2026-06-01').total;
    expect(total(items)).toBe(
      bucketOpenItems([...all, { kind: 'document', open: '1400.00', dueOn: null }], '2026-06-01')
        .total,
    );
    expect(items[0]).toEqual({
      seq: 1,
      kind: 'document',
      code: null,
      number: OPENING_OPEN_LABEL,
      postedOn: WINDOW_START,
      dueOn: null,
      amount: '1400.00',
      open: '1400.00',
      chequeNumber: null,
      chequeBank: null,
      chequeDate: null,
    });
    expect(items.slice(1).map((o) => o.number)).toEqual(all.map((o) => o.number));
    expect(items.map((o) => o.seq)).toEqual(items.map((_, i) => i + 1));
    // nothing listed is dated before the window
    expect(items.every((o) => o.postedOn >= WINDOW_START)).toBe(true);
    expect(WINDOW_START).toBe(DATA_START);
    // no older open document: no opening line
    expect(all.some((o) => o.number === OPENING_OPEN_LABEL)).toBe(false);
  });

  it('zero-sum opening roll line is not emitted', () => {
    const rows = sapRows();
    const before = (BillNo: string, OS: string) => ({
      Tab: 1 as const,
      DocType: 'A/R INVOICE',
      BillNo,
      PostingDate: '2026-02-10',
      DueDate: '2026-03-12',
      DaysLeft: -60,
      OverdueDays: 60,
      BillTo: OS,
      Credit: '0.00',
      OS,
      CheckNum: null,
      BankCode: null,
      CheckDate: null,
      CheckAmt: null,
    });
    const all = build(rows).openItems;
    rows.openItems.unshift(before('4901', '750.00'), {
      ...before('4902', '-750.00'),
      DocType: 'A/R CREDIT MEMO',
      BillTo: '0.00',
      Credit: '750.00',
    });
    const items = build(rows).openItems;
    expect(items).toEqual(all);
    expect(items.some((o) => o.number === OPENING_OPEN_LABEL)).toBe(false);
    expect(bucketOpenItems(items, TIED_TODAY).total).toBe(bucketOpenItems(all, TIED_TODAY).total);
  });

  it('cheques before DATA_START roll into one line', () => {
    const rows = sapRows();
    const cheque = (CheckNum: number, PostingDate: string, OS: string) => ({
      Tab: 2 as const,
      DocType: 'A/R INVOICE',
      BillNo: '4801',
      PostingDate,
      DueDate: '2026-03-20',
      DaysLeft: -60,
      OverdueDays: 60,
      BillTo: '9000.00',
      Credit: '0.00',
      OS,
      CheckNum,
      BankCode: 'HDFC',
      CheckDate: '2026-03-25',
      CheckAmt: '9000.000000',
    });
    const all = build(rows).openItems;
    rows.openItems.push(
      cheque(555001, '2026-03-01', '400.00'),
      cheque(555002, '2026-02-01', '600.25'),
      // the same cheque applied twice: counted once per cheque, summed
      cheque(555002, '2026-02-01', '100.00'),
    );
    const items = build(rows).openItems;
    const rolled = items.filter((o) => o.number === OPENING_CHEQUES_LABEL);
    expect(rolled).toEqual([
      {
        seq: 4,
        kind: 'cheque',
        code: null,
        number: OPENING_CHEQUES_LABEL,
        postedOn: WINDOW_START,
        dueOn: null,
        amount: '1100.25',
        open: '1100.25',
        chequeNumber: null,
        chequeBank: null,
        chequeDate: null,
      },
    ]);
    // The cheque total is unchanged; the window's own cheque is still listed after it.
    const b = (xs: typeof items) => bucketOpenItems(xs, TIED_TODAY).chequesInHand;
    expect(b(items)).toBe('4100.25');
    expect(b(all)).toBe('3000.00');
    expect(items.filter((o) => o.kind === 'cheque').map((o) => o.number)).toEqual([
      OPENING_CHEQUES_LABEL,
      '223344',
    ]);
    expect(items.every((o) => o.postedOn >= WINDOW_START)).toBe(true);
    // A zero sum is not stored.
    const zero = sapRows();
    zero.openItems.push(cheque(555003, '2026-03-01', '0.00'));
    expect(build(zero).openItems.some((o) => o.number === OPENING_CHEQUES_LABEL)).toBe(false);
  });

  it('outstanding less cheques ties to the ledger up to today', () => {
    const ds = build(sapRowsTied());
    expect(ds.osCheck).toEqual({ ok: true, outstandingLessCheques: CLOSING, ledgerToday: CLOSING });
    expect(ds.account.ledgerToday).toBe(CLOSING);
    // The base fixture's open items do not add up to its ledger: a gap, reported only.
    const gap = build();
    expect(gap.osCheck).toEqual({
      ok: false,
      outstandingLessCheques: '5412.85',
      ledgerToday: CLOSING,
    });
    expect(gap.check.ok).toBe(true);
  });

  it('a post-dated receipt breaks the tie', () => {
    const rows = sapRowsTied();
    // A receipt dated after today: SAP already reconciled it against IN 5002, the ledger up to
    // today does not have it yet.
    rows.lines.push({
      RefDate: '2026-07-10',
      TransId: 25,
      Line_ID: 0,
      TransType: 24,
      BaseRef: '7004',
      CreatedBy: 704,
      StornoToTr: null,
      Debit: '0.000000',
      Credit: '1000.000000',
    });
    rows.balance = [{ bal: '3132.845000' }];
    const inv = rows.openItems.find((o) => o.BillNo === '5002')!;
    inv.OS = '3620.50';
    const ds = build(rows);
    expect(ds.check.ok).toBe(true);
    expect(ds.account.ledgerToday).toBe(CLOSING);
    expect(ds.osCheck).toEqual({
      ok: false,
      outstandingLessCheques: '3132.85',
      ledgerToday: CLOSING,
    });
    // On the receipt's own date it ties again.
    expect(buildFirmDataset(rows, { ...opts, today: '2026-07-10' }).osCheck.ok).toBe(true);
  });

  it('LR number keeps only allow-listed text', () => {
    const lrOf = (LrNo: string | null | undefined, LrDate: string | null = '2026-04-06') => {
      const rows = sapRows();
      const d = rows.documents[0]!;
      if (LrNo === undefined) delete d.LrNo;
      else d.LrNo = LrNo;
      d.LrDate = LrDate;
      const doc = build(rows).documents.find((x) => x.number === '5001')!;
      return [doc.lrNumber, doc.lrDate];
    };
    expect(lrOf(' LR/123-A ')).toEqual(['LR/123-A', '2026-04-06']);
    expect(lrOf('GJ01-778899')).toEqual(['GJ01-778899', '2026-04-06']);
    for (const junk of ['call 9876543210', 'LR 123', 'x'.repeat(31), '', 'LR#1', 'नमस्ते'])
      expect(lrOf(junk)[0], junk).toBeNull();
    // Fixture rows from plan 3 carry no LR fields at all.
    expect(lrOf(undefined, null)).toEqual([null, null]);
    // A date without a number still reads as dispatched; one before the invoice is dropped.
    expect(lrOf(null)).toEqual([null, '2026-04-06']);
    expect(lrOf('LR1', '2026-04-04')).toEqual(['LR1', null]);
    expect(lrOf('LR1', '2026-04-05')).toEqual(['LR1', '2026-04-05']);
  });

  it('credit notes carry no LR', () => {
    const rows = sapRows();
    for (const d of rows.documents) Object.assign(d, { LrNo: 'LR9', LrDate: '2026-06-01' });
    const docs = build(rows).documents;
    for (const d of docs.filter((x) => x.sapType === 14))
      expect([d.lrNumber, d.lrDate]).toEqual([null, null]);
    expect(docs.filter((x) => x.sapType === 13).every((d) => d.lrNumber === 'LR9')).toBe(true);
  });
});

describe('bought items (decision 109)', () => {
  it('distinct invoiced item codes with their last invoice date, newest first', () => {
    expect(build().boughtItems).toEqual([
      { itemCode: 'CAT-0001', lastOn: '2026-04-10' },
      { itemCode: 'CAT-0007', lastOn: '2026-04-05' },
    ]);
  });

  it('merges repeats, drops blank or oversized codes and rows before the window', () => {
    const rows = sapRows();
    rows.invoiceItems = [
      { ItemCode: 'CAT-0001', LastOn: '2026-04-10' },
      { ItemCode: ' CAT-0001 ', LastOn: '2026-05-01' },
      { ItemCode: '   ', LastOn: '2026-05-01' },
      { ItemCode: 'X'.repeat(65), LastOn: '2026-05-01' },
      { ItemCode: 'OLD-1', LastOn: '2026-03-31' },
      { ItemCode: 'B-2', LastOn: '2026-05-01' },
    ];
    expect(build(rows).boughtItems).toEqual([
      { itemCode: 'B-2', lastOn: '2026-05-01' },
      { itemCode: 'CAT-0001', lastOn: '2026-05-01' },
    ]);
  });

  it('a malformed date is an unexpected value (the firm fails, nothing is written)', () => {
    const rows = sapRows();
    rows.invoiceItems = [{ ItemCode: 'CAT-0001', LastOn: '10-04-2026' }];
    expect(() => build(rows)).toThrow(/invoiceItems/);
  });
});

describe('ship-to addresses (plan 13, Ruling 247)', () => {
  it('each SAP name once with its address lines, City and PIN on one line, sorted', () => {
    expect(build().shipTo).toEqual([
      {
        sapAddress: 'Godown',
        lines: [
          'Unit 4, Test Estate',
          'Behind Test Bank',
          'Ring Road',
          'Ahmedabad – 380001',
          'Gujarat',
        ],
        isDefault: false,
      },
      {
        sapAddress: 'Shop',
        lines: ['12 Market Lane', 'Near Test Circle', 'Ahmedabad – 380009', 'Gujarat'],
        isDefault: true,
      },
    ]);
  });

  it("Address2 and Address3 come first, as GroNext's SAP holds the address (Ruling 341)", () => {
    const rows = sapRows();
    // C00899's "Ship To-VIP Road," as SAP holds it (read-only, 23-11-2026).
    rows.shipTo = [
      {
        Address: 'Ship To-VIP Road,',
        Address2: 'G-4,5, Western Shoppers,',
        Address3: 'Opp. Shyambaba Mandir, Althan,',
        Building: '',
        Street: 'VIP Road',
        Block: null,
        City: 'SURAT',
        ZipCode: '395007',
        State: 'GJ',
        IsDefault: 'N',
      },
      {
        Address: 'Ship To',
        Address2: 'G-4 Shivalik Western,',
        Address3: 'Besides Bank of Baroda,',
        Building: null,
        Street: 'Riverdale Circle,L.P.Savani Road,Adajan,Surat',
        Block: 'Adajan',
        City: 'SURAT',
        ZipCode: '395009',
        State: 'ZZ',
        IsDefault: 'Y',
      },
    ];
    const out = build(rows).shipTo;
    // The name is kept exactly: an order sends it back to SAP as ShipToCode.
    expect(out.map((a) => a.sapAddress)).toEqual(['Ship To', 'Ship To-VIP Road,']);
    expect(out[1]!.lines).toEqual([
      'G-4,5, Western Shoppers',
      'Opp. Shyambaba Mandir, Althan',
      'VIP Road',
      'SURAT – 395007',
      'Gujarat',
    ]);
    // A space after a comma that runs into a letter; a part repeated (any case) is dropped
    // only when equal to an earlier one; an unknown state code stays as SAP holds it.
    expect(out[0]!.lines).toEqual([
      'G-4 Shivalik Western',
      'Besides Bank of Baroda',
      'Riverdale Circle, L.P.Savani Road, Adajan, Surat',
      'Adajan',
      'SURAT – 395009',
      'ZZ',
    ]);
  });

  it('a part equal to an earlier one is dropped; only City or only PIN stands alone', () => {
    const rows = sapRows();
    const base = rows.shipTo[0]!;
    rows.shipTo = [
      { ...base, Address: 'A', Address2: 'Ring Road', Street: 'RING ROAD,', ZipCode: null },
      {
        ...base,
        Address: 'C',
        Address2: 'Shop No.75 , Fortune Landmark,',
        Address3: ', Near Croma,',
      },
      { ...base, Address: 'B', Address2: null, Address3: null, City: ' ', State: null },
    ];
    const [a, b, c] = build(rows).shipTo;
    expect(c!.lines.slice(0, 2)).toEqual(['Shop No.75, Fortune Landmark', 'Near Croma']);
    expect(a!.lines).toEqual(['Ring Road', 'Behind Test Bank', 'Ahmedabad', 'Gujarat']);
    expect(b!.lines).toEqual(['Ring Road', '380001']);
  });

  it('drops empty or over-long names and repeats, caps lines, keeps one default', () => {
    const rows = sapRows();
    const base = rows.shipTo[0]!;
    rows.shipTo = [
      { ...base, Address: '  ', IsDefault: 'Y' },
      { ...base, Address: 'X'.repeat(51) },
      { ...base, Address: 'A', Address2: 'b'.repeat(150), IsDefault: 'Y' },
      { ...base, Address: 'A', Street: 'again' },
      { ...base, Address: 'B', Street: 'tab\there\nnew', IsDefault: 'Y' },
    ];
    const out = build(rows).shipTo;
    expect(out.map((a) => [a.sapAddress, a.isDefault])).toEqual([
      ['A', true],
      ['B', false],
    ]);
    expect(out[0]!.lines[0]).toHaveLength(100);
    expect(out[1]!.lines[2]).toBe('tab here new');
    for (const a of out) expect(a.lines.length).toBeLessThanOrEqual(7);
  });
});

describe('dispatch details (Ruling 345)', () => {
  it('keeps only checked references: the VT card name, the plate, the e-way bill', () => {
    const d = build().documents.find((x) => x.number === '5001');
    expect(d).toMatchObject({
      lrNumber: 'LR-77',
      lrDate: '2026-04-06',
      transporter: 'Mark Express Pvt Ltd',
      ownVehicle: false,
      vehicleNumber: 'GJ05CU1767',
      ewayBillNumber: '602223636020',
      ewayBillDate: '2026-04-05',
    });
  });

  it('SELF is our own vehicle; typed text, a non-VT code or a bad plate is dropped', () => {
    const rows = sapRows();
    const inv = rows.documents[0]!;
    Object.assign(inv, {
      Trnsport: 'SELF',
      TrnsportName: null,
      Vehicle: 'Mahendra Kaka',
      EWayBillNo: '12345',
      EWayBillDate: '2026-04-01',
    });
    expect(build(rows).documents[0]).toMatchObject({
      transporter: null,
      ownVehicle: true,
      vehicleNumber: null,
      ewayBillNumber: null,
      ewayBillDate: null,
    });
    Object.assign(inv, { Trnsport: 'Ravi', TrnsportName: 'Ravi Kumar' });
    expect(build(rows).documents[0]).toMatchObject({ transporter: null, ownVehicle: false });
  });

  it('a credit note carries no dispatch details', () => {
    const cn = build().documents.find((x) => x.number === '6001');
    expect(cn).toMatchObject({ transporter: null, vehicleNumber: null, ewayBillNumber: null });
  });
});

describe('document lines and totals (Ruling 346)', () => {
  it('lines of kept documents only, names tidied, line total = taxable + GST', () => {
    const lines = build().documentLines;
    expect(lines.map((l) => `${l.docEntry}:${l.lineNo}`)).toEqual(['501:0', '501:1', '601:0']);
    expect(lines[0]).toEqual({
      sapType: 13,
      docEntry: 501,
      lineNo: 0,
      itemCode: 'CAT-0001',
      itemName: 'Test LED TV 43',
      quantity: '2.000',
      rate: '4000.00',
      discountPct: '0.00',
      taxable: '8000.00',
      gstPct: '18.00',
      gstAmount: '1440.00',
      lineTotal: '9440.00',
    });
    expect(lines[1]).toMatchObject({ discountPct: '20.00', lineTotal: '2360.00' });
    // No item master name: the code stands in.
    expect(lines[2]).toMatchObject({ itemName: 'CAT-0001', quantity: '0.500' });
  });

  it('Ruling 537: a service line is one service at its billed amount, no discount', () => {
    const rows = sapRows();
    // As SAP holds a service-type bill line: no item, quantity 0, a stale list price, and a
    // "discount" derived from it.
    rows.documentLines[1] = {
      ...rows.documentLines[1]!,
      ItemCode: null,
      ItemName: null,
      Quantity: '0.000000',
      Rate: '6957.000000',
      DiscPct: '-11021.432000',
      Taxable: '2000.00',
    };
    const ds = build(rows);
    expect(ds.documentLines[1]).toMatchObject({
      itemCode: null,
      itemName: 'Service',
      quantity: '1.000',
      rate: '2000.00',
      discountPct: '0.00',
      taxable: '2000.00',
      lineTotal: '2360.00',
    });
    expect(ds.check.ok).toBe(true);
  });

  it('Ruling 537: an item line discount outside 0 to 100 shows 0.00, the store still syncs', () => {
    for (const [disc, shown] of [
      ['-11021.43', '0.00'],
      ['-5.00', '0.00'],
      ['150.00', '0.00'],
      ['100.00', '100.00'],
      ['12.50', '12.50'],
    ] as const) {
      const rows = sapRows();
      rows.documentLines[1] = { ...rows.documentLines[1]!, DiscPct: disc };
      const ds = build(rows);
      expect(ds.documentLines[1]).toMatchObject({ discountPct: shown, lineTotal: '2360.00' });
      expect(ds.check.ok).toBe(true);
    }
  });

  it('a discount that is not a number is still refused', () => {
    const rows = sapRows();
    rows.documentLines[1] = { ...rows.documentLines[1]!, DiscPct: 'abc' };
    expect(() => build(rows)).toThrow();
  });

  it('totals: Σ taxable, CGST / SGST / IGST from the tax rows, header charges and round-off', () => {
    const docs = build().documents;
    expect(docs.find((d) => d.number === '5001')?.totals).toEqual({
      taxable: '10000.00',
      discount: '0.00',
      otherCharges: '0.00',
      cgst: '900.00',
      sgst: '900.00',
      igst: '0.00',
      roundOff: '0.00',
    });
    expect(docs.find((d) => d.number === '6001')?.totals).toMatchObject({ igst: '180.00' });
    // A fixture written before 346 holds no totals.
    expect(docs.find((d) => d.number === '5002')?.totals).toBeNull();
  });

  it('ship-to name (Ruling 351): ShipToCode trimmed, kept at 1-50 characters, else null', () => {
    const rows = sapRows();
    const inv = rows.documents.find((x) => x.DocEntry === 501 && x.ObjType === 13);
    const cn = rows.documents.find((x) => x.ObjType === 14);
    if (!inv || !cn) throw new Error('fixture');
    inv.ShipToCode = '  Ship To  ';
    cn.ShipToCode = 'X'.repeat(51);
    const docs = build(rows).documents;
    expect(docs.find((d) => d.number === '5001')?.shipToName).toBe('Ship To');
    expect(docs.find((d) => d.sapType === 14 && d.docEntry === cn.DocEntry)?.shipToName).toBeNull();
    // A fixture written before 351 has no ShipToCode.
    expect(docs.find((d) => d.number === '5002')?.shipToName).toBeNull();
    expect(shipToNameOf('')).toBeNull();
    expect(shipToNameOf(null)).toBeNull();
    expect(shipToNameOf('B'.repeat(50))).toBe('B'.repeat(50));
  });

  it("totals: the round-off takes the paise SAP's per-line tax rounding leaves, so the rows add up", () => {
    const rows = sapRows();
    const d = rows.documents.find((x) => x.DocEntry === 501 && x.ObjType === 13);
    if (!d) throw new Error('fixture');
    d.DocTotal = '11800.010000';
    d.TotalExpns = '0.010000';
    d.RoundDif = '-0.020000';
    const t = build(rows).documents.find((x) => x.number === '5001')?.totals;
    expect(t).toMatchObject({ otherCharges: '0.01', roundOff: '0.00' });
    const sum = ['taxable', 'otherCharges', 'cgst', 'sgst', 'igst', 'roundOff'].reduce(
      (a, k) => a + Math.round(Number(t?.[k as keyof typeof t]) * 100),
      -Math.round(Number(t?.discount) * 100),
    );
    expect(sum).toBe(1_180_001);
  });

  it('free text, warehouse, serial and cost columns never reach a line', () => {
    const json = JSON.stringify(buildFirmDataset(sapRowsWithFreeText(), opts).documentLines);
    expect(json).not.toContain(SECRET);
    expect(json).not.toMatch(/WhsCode|Serial|StockPrice|GrssProfit|Dscription|FreeTxt/);
  });
});
