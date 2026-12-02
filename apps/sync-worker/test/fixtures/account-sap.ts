/**
 * Synthetic SAP rows for one partner card (C-TEST-A), shaped exactly like ACCOUNT_QUERIES
 * output: dates 'YYYY-MM-DD', money as SQL Server decimal strings, ids as numbers.
 * Nothing here is real data.
 *
 * Ledger (window start 2026-04-01, opening 1000.00), with the running balance:
 *   1  IN 5001                      +11800.00   12800.00
 *   2  IN 5002                       +5900.50   18700.50
 *   3  RCT 7001 cheque, other date  -10000.00    8700.50
 *   4  GR 6001 against IN 5001       -1180.00    7520.50
 *   5  CN 6002 against IN 5001, 5002  -500.00    7020.50
 *   6  IN 5003 (cancelled by 5004)   +2000.00    9020.50
 *   7  IN 5004 (cancels 5003)        -2000.00    7020.50
 *   8  RCT 7002 cheque + transfer    -3000.00    4020.50
 *   9  JE 901 (reversed by 902)       +250.00    4270.50
 *  10  JE 902 (reverses 901)          -250.00    4020.50
 *  11  RCT 7003 (cancelled), cash    -1000.00    3020.50
 *  12  RCT 7003 cancellation         +1000.00    4020.50
 *  13  PS 801                         +300.00    4320.50
 *  14  DT 851                         -200.00    4120.50
 *  15  other (321)                    +12.345 -> +12.35   4132.85
 * All-time SAP balance '4132.845000' -> 4132.85.
 */
import type { SapAccountRows, SapLineRow } from '../../src/account/queries.js';

export const CARD = 'C-TEST-A';
export const WINDOW_START = '2026-04-01';
export const CLOSING = '4132.85';
export const SECRET = 'SECRET NOTE';
/** A day after every ledger line: the ledger up to this day is the closing balance. */
export const TIED_TODAY = '2026-07-01';

function line(
  n: Partial<SapLineRow> & Pick<SapLineRow, 'RefDate' | 'TransId' | 'TransType'>,
): SapLineRow {
  return {
    Line_ID: 0,
    BaseRef: null,
    CreatedBy: null,
    StornoToTr: null,
    Debit: '0.000000',
    Credit: '0.000000',
    ...n,
  };
}

export function sapRows(): SapAccountRows {
  return {
    party: [
      {
        CardCode: CARD,
        CardName: 'Test Traders One',
        CardType: 'C',
        GroupCode: 100,
        GSTRegnNo: '24AAAAA0000A1Z5',
      },
    ],
    opening: [{ bal: '1000.000000' }],
    balance: [{ bal: '4132.845000' }],
    lines: [
      line({
        RefDate: '2026-04-05',
        TransId: 10,
        TransType: 13,
        BaseRef: '5001',
        CreatedBy: 501,
        Debit: '11800.000000',
      }),
      line({
        RefDate: '2026-04-10',
        TransId: 11,
        TransType: 13,
        BaseRef: '5002',
        CreatedBy: 502,
        Debit: '5900.500000',
      }),
      line({
        RefDate: '2026-04-12',
        TransId: 12,
        TransType: 24,
        BaseRef: '7001',
        CreatedBy: 701,
        Credit: '10000.000000',
      }),
      line({
        RefDate: '2026-04-20',
        TransId: 13,
        TransType: 14,
        BaseRef: '6001',
        CreatedBy: 601,
        Credit: '1180.000000',
      }),
      line({
        RefDate: '2026-04-22',
        TransId: 14,
        TransType: 14,
        BaseRef: '6002',
        CreatedBy: 602,
        Credit: '500.000000',
      }),
      line({
        RefDate: '2026-05-01',
        TransId: 15,
        TransType: 13,
        BaseRef: '5003',
        CreatedBy: 503,
        Debit: '2000.000000',
      }),
      line({
        RefDate: '2026-05-02',
        TransId: 16,
        TransType: 13,
        BaseRef: '5004',
        CreatedBy: 504,
        Credit: '2000.000000',
      }),
      line({
        RefDate: '2026-05-05',
        TransId: 17,
        TransType: 24,
        BaseRef: '7002',
        CreatedBy: 702,
        Credit: '3000.000000',
      }),
      line({
        RefDate: '2026-05-10',
        TransId: 18,
        TransType: 30,
        BaseRef: '18',
        CreatedBy: 18,
        Debit: '250.000000',
      }),
      line({
        RefDate: '2026-05-11',
        TransId: 19,
        TransType: 30,
        BaseRef: '19',
        CreatedBy: 19,
        StornoToTr: 18,
        Credit: '250.000000',
      }),
      line({
        RefDate: '2026-06-01',
        TransId: 20,
        TransType: 24,
        BaseRef: '7003',
        CreatedBy: 703,
        Credit: '1000.000000',
      }),
      line({
        RefDate: '2026-06-02',
        TransId: 21,
        TransType: 24,
        BaseRef: '7003',
        CreatedBy: 703,
        StornoToTr: 20,
        Debit: '1000.000000',
      }),
      line({
        RefDate: '2026-06-10',
        TransId: 22,
        TransType: 46,
        BaseRef: '801',
        CreatedBy: 801,
        Debit: '300.000000',
      }),
      line({
        RefDate: '2026-06-12',
        TransId: 23,
        TransType: 203,
        BaseRef: '851',
        CreatedBy: 851,
        Credit: '200.000000',
      }),
      line({
        RefDate: '2026-06-15',
        TransId: 24,
        TransType: 321,
        BaseRef: '24',
        CreatedBy: 24,
        Debit: '12.345000',
      }),
    ],
    returns: [{ TransId: 13 }],
    cancelOf: [{ DocEntry: 504, DocNum: 5003, ObjType: 13 }],
    cancelledBy: [{ DocEntry: 503, DocNum: 5004, ObjType: 13 }],
    jeReversals: [{ TransId: 19, StornoToTr: 18, OrigNumber: 901 }],
    // 12 is a receipt's TransId: never used for a non-JE line.
    jeNumbers: [
      { TransId: 18, Number: 901 },
      { TransId: 19, Number: 902 },
      { TransId: 12, Number: 999 },
    ],
    bases: [
      { DocEntry: 601, DocNum: 5001 },
      { DocEntry: 602, DocNum: 5002 },
      { DocEntry: 602, DocNum: 5001 },
    ],
    receipts: [
      {
        DocEntry: 701,
        DocNum: 7001,
        CashSum: '0.000000',
        CheckSum: '10000.000000',
        TrsfrSum: '0.000000',
        TrsfrRef: null,
        Canceled: 'N',
      },
      {
        DocEntry: 702,
        DocNum: 7002,
        CashSum: '0.000000',
        CheckSum: '2500.000000',
        TrsfrSum: '500.000000',
        TrsfrRef: 'UTR12345678',
        Canceled: 'N',
      },
      {
        DocEntry: 703,
        DocNum: 7003,
        CashSum: '1000.000000',
        CheckSum: '0.000000',
        TrsfrSum: '0.000000',
        TrsfrRef: null,
        Canceled: 'Y',
      },
    ],
    cheques: [
      { DocNum: 701, CheckNum: 123456, BankCode: 'HDFC', DueDate: '2026-04-15' },
      { DocNum: 702, CheckNum: 4321, BankCode: 'HDFC', DueDate: '2026-05-05' },
    ],
    banks: [{ BankCode: 'HDFC' }, { BankCode: 'SBI' }],
    openItems: [
      {
        Tab: 1,
        DocType: 'A/R INVOICE',
        BillNo: '5002',
        PostingDate: '2026-04-10',
        DueDate: '2026-05-10',
        DaysLeft: -30,
        OverdueDays: 30,
        BillTo: '5900.50',
        Credit: '0.00',
        OS: '5900.50',
        CheckNum: null,
        BankCode: null,
        CheckDate: null,
        CheckAmt: null,
      },
      {
        Tab: 1,
        DocType: 'A/R CREDIT MEMO',
        BillNo: '6002',
        PostingDate: '2026-04-22',
        DueDate: '2026-04-22',
        DaysLeft: -48,
        OverdueDays: 48,
        BillTo: '0.00',
        Credit: '500.00',
        OS: '-500.00',
        CheckNum: null,
        BankCode: null,
        CheckDate: null,
        CheckAmt: null,
      },
      {
        Tab: 1,
        DocType: 'INTERNAL RECONCILIATION',
        BillNo: '24',
        PostingDate: '2026-06-15',
        DueDate: null,
        DaysLeft: null,
        OverdueDays: null,
        BillTo: '12.35',
        Credit: '0.00',
        OS: '12.35',
        CheckNum: null,
        BankCode: null,
        CheckDate: null,
        CheckAmt: null,
      },
      {
        Tab: 2,
        DocType: 'A/R INVOICE',
        BillNo: '5001',
        PostingDate: '2026-04-05',
        DueDate: '2026-05-05',
        DaysLeft: -40,
        OverdueDays: 40,
        BillTo: '11800.00',
        Credit: '0.00',
        OS: '1800.00',
        CheckNum: 223344,
        BankCode: 'SBI',
        CheckDate: '2026-07-01',
        CheckAmt: '3000.000000',
      },
      {
        Tab: 2,
        DocType: 'A/R INVOICE',
        BillNo: '5002',
        PostingDate: '2026-04-10',
        DueDate: '2026-05-10',
        DaysLeft: -35,
        OverdueDays: 35,
        BillTo: '5900.50',
        Credit: '0.00',
        OS: '1200.00',
        CheckNum: 223344,
        BankCode: 'SBI',
        CheckDate: '2026-07-01',
        CheckAmt: '3000.000000',
      },
    ],
    documents: [
      {
        ObjType: 13,
        DocEntry: 501,
        DocNum: 5001,
        DocDate: '2026-04-05',
        DocDueDate: '2026-05-05',
        DocTotal: '11800.000000',
        CANCELED: 'N',
        TransId: 10,
        // Ruling 345: dispatch details as SAP holds them (a VT transporter card, spaced plate).
        LrNo: 'LR-77',
        LrDate: '2026-04-06',
        Trnsport: 'VT00012',
        TrnsportName: 'Mark Express  Pvt Ltd',
        Vehicle: 'gj05 cu-1767',
        EWayBillNo: '602223636020',
        EWayBillDate: '2026-04-05',
        // Ruling 346: header totals.
        DiscSum: '0.000000',
        TotalExpns: '0.000000',
        RoundDif: '0.000000',
      },
      {
        ObjType: 13,
        DocEntry: 502,
        DocNum: 5002,
        DocDate: '2026-04-10',
        DocDueDate: '2026-05-10',
        DocTotal: '5900.500000',
        CANCELED: 'N',
        TransId: 11,
      },
      {
        ObjType: 14,
        DocEntry: 601,
        DocNum: 6001,
        DocDate: '2026-04-20',
        DocDueDate: '2026-04-20',
        DocTotal: '1180.000000',
        CANCELED: 'N',
        TransId: 13,
        DiscSum: '0.000000',
        TotalExpns: '0.000000',
        RoundDif: '0.000000',
      },
      {
        ObjType: 14,
        DocEntry: 602,
        DocNum: 6002,
        DocDate: '2026-04-22',
        DocDueDate: '2026-04-22',
        DocTotal: '500.000000',
        CANCELED: 'N',
        TransId: 14,
      },
      {
        ObjType: 13,
        DocEntry: 503,
        DocNum: 5003,
        DocDate: '2026-05-01',
        DocDueDate: '2026-05-31',
        DocTotal: '2000.000000',
        CANCELED: 'Y',
        TransId: 15,
      },
      {
        ObjType: 13,
        DocEntry: 504,
        DocNum: 5004,
        DocDate: '2026-05-02',
        DocDueDate: '2026-05-02',
        DocTotal: '2000.000000',
        CANCELED: 'C',
        TransId: 16,
      },
    ],
    // Live invoices 5001 and 5002 (5003 is cancelled, so its item is not here).
    invoiceItems: [
      { ItemCode: 'CAT-0001', LastOn: '2026-04-10' },
      { ItemCode: 'CAT-0007', LastOn: '2026-04-05' },
    ],
    // Ruling 346: product lines of invoice 5001 (two items, one discounted) and CN 6001 (IGST).
    documentLines: [
      {
        ObjType: 13,
        DocEntry: 501,
        LineNum: 0,
        ItemCode: 'CAT-0001',
        ItemName: 'Test  LED TV 43\u0007',
        Quantity: '2.000',
        Rate: '4000.00',
        DiscPct: '0.00',
        Taxable: '8000.00',
        GstPct: '18.00',
        GstAmount: '1440.00',
      },
      {
        ObjType: 13,
        DocEntry: 501,
        LineNum: 1,
        ItemCode: 'CAT-0007',
        ItemName: 'Test Soundbar',
        Quantity: '1.000',
        Rate: '2500.00',
        DiscPct: '20.00',
        Taxable: '2000.00',
        GstPct: '18.00',
        GstAmount: '360.00',
      },
      {
        ObjType: 14,
        DocEntry: 601,
        LineNum: 0,
        ItemCode: 'CAT-0001',
        ItemName: null,
        Quantity: '0.500',
        Rate: '2000.00',
        DiscPct: '0.00',
        Taxable: '1000.00',
        GstPct: '18.00',
        GstAmount: '180.00',
      },
      // A line of the cancellation document 5004: never stored.
      {
        ObjType: 13,
        DocEntry: 504,
        LineNum: 0,
        ItemCode: 'CAT-0009',
        ItemName: 'Never Shown',
        Quantity: '1.000',
        Rate: '1.00',
        DiscPct: '0.00',
        Taxable: '1.00',
        GstPct: '0.00',
        GstAmount: '0.00',
      },
    ],
    documentTaxes: [
      { ObjType: 13, DocEntry: 501, StaType: -100, TaxSum: '900.00' },
      { ObjType: 13, DocEntry: 501, StaType: -110, TaxSum: '900.00' },
      { ObjType: 14, DocEntry: 601, StaType: -120, TaxSum: '180.00' },
    ],
    // Plan 13: two ship-to addresses (synthetic), the second SAP's default. As GroNext's SAP holds
    // them (Ruling 341): the main lines in Address2/Address3, trailing commas and all.
    shipTo: [
      {
        Address: 'Godown',
        Address2: 'Unit 4, Test Estate,',
        Address3: 'Behind Test Bank,',
        Building: '',
        Street: 'Ring Road,',
        Block: null,
        City: 'Ahmedabad',
        ZipCode: '380001',
        State: 'GJ',
        IsDefault: 'N',
      },
      {
        Address: 'Shop',
        Address2: null,
        Address3: null,
        Building: null,
        Street: '12 Market Lane',
        Block: 'Near Test Circle',
        City: 'Ahmedabad',
        ZipCode: '380009',
        State: 'GJ',
        IsDefault: 'Y',
      },
    ],
  };
}

/** The same rows with SAP free-text columns attached, as a careless query would return them. */
export function sapRowsWithFreeText(): SapAccountRows {
  const rows = sapRows();
  const note = { Comments: SECRET, Memo: SECRET, LineMemo: SECRET, Remarks: SECRET, Ref1: SECRET };
  return {
    ...rows,
    party: rows.party.map((r) => ({ ...r, ...note })),
    lines: rows.lines.map((r) => ({ ...r, ...note, Ref2: SECRET })),
    receipts: rows.receipts.map((r) => ({
      ...r,
      ...note,
      TrsfrRef: r.TrsfrRef === null ? null : SECRET,
    })),
    cheques: rows.cheques.map((r) => ({ ...r, ...note })),
    openItems: rows.openItems.map((r) => ({ ...r, ...note })),
    documents: rows.documents.map((r) => ({ ...r, ...note })),
    documentLines: rows.documentLines.map((r) => ({
      ...r,
      ...note,
      Dscription: SECRET,
      FreeTxt: SECRET,
      WhsCode: SECRET,
      SerialNum: SECRET,
      StockPrice: '1.00',
      GrssProfit: '1.00',
    })),
  };
}

/**
 * The same rows with Outstanding tied to the ledger (Ruling 99): IN 5002 part-paid so that the
 * open documents add up to the closing balance (4620.50 − 500.00 + 12.35 = 4132.85).
 */
export function sapRowsTied(): SapAccountRows {
  const rows = sapRows();
  const inv = rows.openItems.find((o) => o.Tab === 1 && o.BillNo === '5002');
  if (!inv) throw new Error('fixture');
  inv.OS = '4620.50';
  return rows;
}
