/**
 * The SAP Business One (SQL Server) queries behind a partner's account pages: ledger, open
 * items (Outstanding) and documents. Ported from Sales Connect's credit ledger (`ledger.py`)
 * and weekly O/S mail (`weekly_os.py`), for ONE card at a time.
 *
 * Rules:
 * - Run only through `SapReader.query(sql, params)`; every statement passes assertReadOnlySql.
 * - Named params only, never string-built SQL:
 *     @card  - the partner's SAP CardCode (string)
 *     @start - the window start, an ISO date string 'YYYY-MM-DD' (bound as NVarChar). Every
 *              query compares through `CAST(@start AS date)`, which parses that format the same
 *              way whatever the session language / DATEFORMAT; never pass a JS Date (it would
 *              be bound as UTC DateTime2 and shift the IST day).
 *     @end   - (`lines` only) the inclusive window end, ISO date string like @start.
 * - Columns are allow-listed: no free text (Comments, Memo, LineMemo, Remarks, Ref1), no
 *   credit limit, no e-mail, no contra account, no sales person, no stock.
 * - Every row is JSON-safe so fixtures can hold the same shape (`SapAccountRows`):
 *     dates  -> 'YYYY-MM-DD' strings (CONVERT style 23), or null
 *     money  -> decimal strings exactly as SQL Server prints them ('1234.500000', '-10.00');
 *               parse them to integer paise, never to a JS number
 *     ids    -> numbers (DocEntry, DocNum, TransId, Line_ID, Number, CreatedBy, StornoToTr)
 *     types  -> TransType / ObjType as numbers (13 IN, 14 CN, 24 RCT, 30 JE, 46 PS, 203 DT)
 *     flags  -> SAP's one-letter strings (CANCELED 'Y' | 'N' | 'C', Canceled 'Y' | 'N')
 */

/** A money amount as SQL Server prints a decimal: '1234.500000'. Never a JS number. */
export type SapMoney = string;
/** A calendar date 'YYYY-MM-DD'. */
export type SapDate = string;

export interface SapPartyRow {
  CardCode: string;
  CardName: string;
  /** 'C' customer, 'S' supplier, 'L' lead. */
  CardType: string;
  GroupCode: number;
  /** GSTIN of the default bill-to address; null when none. */
  GSTRegnNo: string | null;
}

export interface SapBalanceRow {
  bal: SapMoney;
}

export interface SapLineRow {
  RefDate: SapDate;
  TransId: number;
  Line_ID: number;
  TransType: number;
  /** The source document's number (DocNum / receipt number / JE number). */
  BaseRef: string | null;
  /** For a credit note, the base invoice's reference. */
  /** OJDT.CreatedBy: the source document's DocEntry (TransId for a manual JE). */
  CreatedBy: number | null;
  /** OJDT.StornoToTr: the TransId this JE reverses, or null. */
  StornoToTr: number | null;
  Debit: SapMoney;
  Credit: SapMoney;
}

export interface SapTransIdRow {
  TransId: number;
}

/** cancelOf: a cancellation document (CANCELED = 'C') and the DocNum it cancels.
 *  cancelledBy: a cancelled original's DocEntry and the cancellation's DocNum. */
export interface SapCancelRow {
  DocEntry: number;
  DocNum: number;
  ObjType: number;
}

export interface SapJeReversalRow {
  /** The reversing JE. */
  TransId: number;
  /** The reversed (original) JE's TransId. */
  StornoToTr: number;
  /** The reversed (original) JE's OJDT.Number. */
  OrigNumber: number;
}

export interface SapJeNumberRow {
  TransId: number;
  Number: number;
}

export interface SapBaseRow {
  /** Credit note DocEntry. */
  DocEntry: number;
  /** Base invoice DocNum. */
  DocNum: number;
}

export interface SapReceiptRow {
  DocEntry: number;
  DocNum: number;
  CashSum: SapMoney;
  CheckSum: SapMoney;
  TrsfrSum: SapMoney;
  TrsfrRef: string | null;
  Canceled: string;
}

export interface SapChequeRow {
  /** The receipt's DocEntry (RCT1.DocNum). */
  DocNum: number;
  CheckNum: number | null;
  BankCode: string | null;
  DueDate: SapDate | null;
}

export interface SapBankRow {
  BankCode: string;
}

export interface SapOpenItemRow {
  /** 1 = open ledger entry, 2 = undeposited cheque in hand. */
  Tab: number;
  /** 'A/R INVOICE' | 'A/R CREDIT MEMO' | 'JOURNAL ENTRY' | 'INCOMING PAYMENT' |
   *  'OUTGOING PAYMENT' | 'A/R DOWN PAYMENT' | 'INTERNAL RECONCILIATION' | 'OTHER' */
  DocType: string;
  BillNo: string | null;
  PostingDate: SapDate | null;
  DueDate: SapDate | null;
  DaysLeft: number | null;
  OverdueDays: number | null;
  BillTo: SapMoney | null;
  Credit: SapMoney | null;
  /** Open amount (tab 1) or amount applied from the cheque (tab 2). */
  OS: SapMoney | null;
  CheckNum: number | null;
  BankCode: string | null;
  CheckDate: SapDate | null;
  CheckAmt: SapMoney | null;
}

export interface SapDocumentRow {
  ObjType: number;
  DocEntry: number;
  DocNum: number;
  DocDate: SapDate;
  DocDueDate: SapDate | null;
  DocTotal: SapMoney;
  /** 'N' live, 'Y' cancelled original, 'C' the cancellation document. */
  CANCELED: string;
  TransId: number | null;
  /** OINV.U_LrNo, typed text (Ruling 93); null for credit notes. Optional: fixtures written
   *  before plan 4 have none. */
  LrNo?: string | null;
  /** OINV.U_LRDate; null for credit notes. */
  LrDate?: SapDate | null;
  /**
   * Ruling 345: the dispatch details on the invoice header (null for credit notes; optional:
   * fixtures written before 345 have none). Trnsport is U_Trnsport as SAP holds it (SELF, a VT
   * card code or typed text); TrnsportName is the CardName of the VT transporter card it points
   * at, else null. Vehicle is U_Vehicle, EWayBillNo U_EWayBillNo, EWayBillDate U_EWayBillDat.
   */
  Trnsport?: string | null;
  TrnsportName?: string | null;
  Vehicle?: string | null;
  EWayBillNo?: string | null;
  EWayBillDate?: SapDate | null;
  /**
   * Ruling 346: header totals (null for fixtures written before 346). DiscSum is the header
   * discount, TotalExpns the freight and other charges on the document, RoundDif the round-off.
   */
  DiscSum?: SapMoney | null;
  TotalExpns?: SapMoney | null;
  RoundDif?: SapMoney | null;
  /**
   * Ruling 351: OINV/ORIN.ShipToCode, the name of the card's CRD1 ship-to address the document
   * names (as `SapShipToRow.Address`). Optional: fixtures written before 351 have none.
   */
  ShipToCode?: string | null;
}

/**
 * One product line of an invoice (INV1, ObjType 13) or a CN / GR (RIN1, ObjType 14), Ruling 346.
 * The item's name is the item master's (OITM.ItemName), never the line's typed description.
 * No warehouse, serial, cost, gross profit or remark.
 */
export interface SapDocumentLineRow {
  ObjType: number;
  DocEntry: number;
  LineNum: number;
  ItemCode: string | null;
  ItemName: string | null;
  /** 3 decimals. */
  Quantity: SapMoney;
  /** Unit price before the line discount, excluding GST (PriceBefDi), 2 decimals. */
  Rate: SapMoney;
  DiscPct: SapMoney;
  /** Taxable value of the line (LineTotal), 2 decimals. */
  Taxable: SapMoney;
  GstPct: SapMoney;
  GstAmount: SapMoney;
}

/** A document's GST by kind (INV4 / RIN4 summed per staType: -100 CGST, -110 SGST, -120 IGST). */
export interface SapDocumentTaxRow {
  ObjType: number;
  DocEntry: number;
  StaType: number;
  TaxSum: SapMoney;
}

/** One item code from the card's live invoices in the window, with its last invoice date. */
export interface SapInvoiceItemRow {
  ItemCode: string;
  LastOn: SapDate;
}

/**
 * One ship-to address of the card (plan 13, Ruling 247): CRD1 with AdresType 'S', the address
 * lines only (no phone, e-mail, GSTIN or contact person). `IsDefault` is 'Y' for OCRD.ShipToDef.
 */
export interface SapShipToRow {
  /** CRD1.Address: the address's name in SAP, what an order names (ShipToCode). */
  Address: string;
  /** CRD1.Address2/Address3: GroNext keeps the first two address lines here (Ruling 341). */
  Address2: string | null;
  Address3: string | null;
  Building: string | null;
  Street: string | null;
  Block: string | null;
  City: string | null;
  ZipCode: string | null;
  State: string | null;
  IsDefault: string;
}

export interface SapAccountRowTypes {
  party: SapPartyRow;
  opening: SapBalanceRow;
  balance: SapBalanceRow;
  lines: SapLineRow;
  returns: SapTransIdRow;
  cancelOf: SapCancelRow;
  cancelledBy: SapCancelRow;
  jeReversals: SapJeReversalRow;
  jeNumbers: SapJeNumberRow;
  bases: SapBaseRow;
  receipts: SapReceiptRow;
  cheques: SapChequeRow;
  banks: SapBankRow;
  openItems: SapOpenItemRow;
  documents: SapDocumentRow;
  invoiceItems: SapInvoiceItemRow;
  shipTo: SapShipToRow;
  documentLines: SapDocumentLineRow;
  documentTaxes: SapDocumentTaxRow;
}

export type AccountQueryName = keyof SapAccountRowTypes;

/** Every query's rows for one card; what AccountSource returns and fixtures hold. */
export type SapAccountRows = { [K in AccountQueryName]: Array<SapAccountRowTypes[K]> };

const START = 'CAST(@start AS date)';
const END = 'CAST(@end AS date)';
const day = (col: string): string => `CONVERT(char(10), ${col}, 23)`;
const money = (expr: string): string => `CAST(${expr} AS varchar(40))`;

/** OS_SQL tab 1 + tab 2 for one card (see openItems below). */
const OPEN_ITEMS_SQL = `SELECT N.Tab, N.DocType, CAST(N.BillNo AS varchar(20)) AS BillNo,
  ${day('N.PostingDate')} AS PostingDate, ${day('N.DueDate')} AS DueDate,
  N.DaysLeft, N.OverdueDays,
  ${money('CONVERT(NUMERIC(15,2), SUM(N.DocAmount))')} AS BillTo,
  ${money('SUM(N.Credit)')} AS Credit,
  ${money('CONVERT(NUMERIC(15,2), SUM(N.OS))')} AS OS,
  N.CheckNum, N.BankCode, ${day('N.CheckDate')} AS CheckDate, ${money('N.CheckAmt')} AS CheckAmt
FROM (
  SELECT JDT1.RefDate AS [Date],
    NULL AS BankCode, NULL AS CheckNum, NULL AS CheckDate, NULL AS CheckAmt,
    OCRD.CardCode AS PartyCode, 1 AS Tab,
    CAST(JDT1.RefDate AS date) AS PostingDate, CAST(JDT1.DueDate AS date) AS DueDate,
    DATEDIFF(DAY, GETDATE(), JDT1.DueDate) AS DaysLeft,
    DATEDIFF(DD, JDT1.RefDate, GETDATE()) AS PostingDays,
    DATEDIFF(DD, JDT1.DueDate, GETDATE()) AS OverdueDays,
    CASE
      WHEN JDT1.TransType = 13 THEN 'A/R INVOICE' WHEN JDT1.TransType = 14 THEN 'A/R CREDIT MEMO'
      WHEN JDT1.TransType = 30 THEN 'JOURNAL ENTRY' WHEN JDT1.TransType = 24 THEN 'INCOMING PAYMENT'
      WHEN JDT1.TransType = 46 THEN 'OUTGOING PAYMENT' WHEN JDT1.TransType = 203 THEN 'A/R DOWN PAYMENT'
      WHEN JDT1.TransType = 321 THEN 'INTERNAL RECONCILIATION' ELSE 'OTHER' END AS DocType,
    JDT1.BaseRef AS BillNo,
    CONVERT(NUMERIC(15,2), SUM(JDT1.Debit)) AS DocAmount,
    CASE WHEN JDT1.TransType = 13 THEN CONVERT(NUMERIC(15,2), SUM(T6.PaidToDate))
      ELSE CONVERT(NUMERIC(15,2), SUM(JDT1.Credit)) END AS UpToReceipt,
    SUM(JDT1.Debit) AS Debit,
    CONVERT(NUMERIC(15,2), SUM(JDT1.Credit)) AS Credit,
    CONVERT(NUMERIC(15,2), SUM(JDT1.Debit - JDT1.Credit) - ISNULL(SUM(T5.ReconSum), 0)) AS OS
  FROM JDT1
  LEFT JOIN OCRD ON JDT1.ShortName = OCRD.CardCode
  LEFT JOIN OINV T6 ON JDT1.TransId = T6.TransId AND JDT1.ShortName = T6.CardCode AND T6.ObjType = '13'
  LEFT JOIN (
    SELECT T4.ShortName, T4.TransId,
      SUM(T4.ReconSum * CASE WHEN T4.IsCredit = 'D' THEN 1 ELSE -1 END) AS ReconSum
    FROM OITR T3
    INNER JOIN ITR1 T4 ON T3.ReconNum = T4.ReconNum
    WHERE T4.ShortName = @card
    GROUP BY T4.ShortName, T4.TransId
  ) T5 ON JDT1.TransId = T5.TransId AND JDT1.ShortName = T5.ShortName
  WHERE OCRD.CardType = 'C' AND OCRD.CardCode = @card AND JDT1.ShortName = @card
    AND (CASE WHEN JDT1.TransType = 24 AND JDT1.DueDate > GETDATE() THEN 1 ELSE 0 END) = 0
  GROUP BY OCRD.CardCode, JDT1.TransType, JDT1.BaseRef, JDT1.RefDate, JDT1.DueDate
  HAVING CONVERT(NUMERIC(15,2), SUM(JDT1.Debit - JDT1.Credit) - ISNULL(SUM(T5.ReconSum), 0)) <> 0
  UNION ALL
  SELECT OINV.DocDate AS [Date],
    OCHH.BankCode, OCHH.CheckNum, CAST(OCHH.CheckDate AS date) AS CheckDate, OCHH.CheckSum AS CheckAmt,
    OCRD.CardCode AS PartyCode, 2 AS Tab,
    CAST(OINV.DocDate AS date) AS PostingDate, CAST(OINV.DocDueDate AS date) AS DueDate,
    DATEDIFF(DAY, GETDATE(), OINV.DocDate) AS DaysLeft,
    DATEDIFF(DD, OINV.DocDate, GETDATE()) AS PostingDays,
    DATEDIFF(DD, OINV.DocDueDate, GETDATE()) AS OverdueDays,
    'A/R INVOICE' AS DocType,
    OINV.DocNum AS BillNo,
    SUM(JDT1.Debit) AS DocAmount, SUM(JDT1.Credit) AS UpToReceipt,
    SUM(JDT1.Debit) AS Debit, SUM(JDT1.Credit) AS Credit,
    ISNULL(SUM(RCT2.SumApplied), 0) AS OS
  FROM ORCT
  LEFT JOIN RCT1 ON ORCT.DocEntry = RCT1.DocNum AND ORCT.CheckAcct = RCT1.CheckAct
  LEFT JOIN RCT2 ON RCT2.DocNum = RCT1.DocNum
  LEFT JOIN OCHH ON RCT1.CheckAbs = OCHH.CheckKey
  LEFT JOIN OINV ON OINV.DocEntry = RCT2.DocEntry AND OINV.ObjType = RCT2.InvType
  LEFT JOIN JDT1 ON ORCT.CardCode = JDT1.ShortName AND ORCT.DocEntry = JDT1.Ref1
  LEFT JOIN OCRD ON ORCT.CardCode = OCRD.CardCode
  INNER JOIN OACT ON ORCT.CheckAcct = OACT.AcctCode
  WHERE ORCT.Canceled <> 'Y' AND OCHH.Deposited = 'N' AND OCRD.CardType = 'C'
    AND OACT.AcctCode = '12000002' AND OCRD.CardCode = @card AND ORCT.CardCode = @card
  GROUP BY JDT1.RefDate, OCRD.CardCode, OINV.DocNum, OACT.AcctCode, OINV.DocDate, OINV.DocDueDate,
    JDT1.DueDate, OCHH.BankCode, OCHH.CheckNum, OCHH.CheckDate, OCHH.CheckSum
) N
GROUP BY N.PartyCode, N.PostingDate, N.DueDate, N.DocType, N.BillNo, N.UpToReceipt, N.DaysLeft,
  N.OverdueDays, N.PostingDays, N.Tab, N.BankCode, N.CheckNum, N.CheckDate, N.CheckAmt, N.[Date]
ORDER BY N.Tab, N.[Date]`;

const QUERIES: Record<AccountQueryName, string> = {
  // PARTY_SQL without e-mail, group name, sales person and city.
  party: `SELECT C.CardCode, C.CardName, C.CardType, C.GroupCode, B.GSTRegnNo
FROM OCRD C
LEFT JOIN CRD1 B ON B.CardCode = C.CardCode AND B.Address = C.BillToDef AND B.AdresType = 'B'
WHERE C.CardCode = @card`,

  opening: `SELECT ${money('ISNULL(SUM(Debit - Credit), 0)')} AS bal
FROM JDT1 WHERE ShortName = @card AND RefDate < ${START}`,

  balance: `SELECT ${money('ISNULL(SUM(Debit - Credit), 0)')} AS bal
FROM JDT1 WHERE ShortName = @card`,

  // LINES_SQL without DueDate, Ref1, LineMemo, Memo and ContraAct.
  lines: `SELECT ${day('L.RefDate')} AS RefDate, L.TransId, L.Line_ID,
  CAST(L.TransType AS int) AS TransType, L.BaseRef, H.CreatedBy, H.StornoToTr,
  ${money('L.Debit')} AS Debit, ${money('L.Credit')} AS Credit
FROM JDT1 L
INNER JOIN OJDT H ON H.TransId = L.TransId
WHERE L.ShortName = @card AND L.RefDate BETWEEN ${START} AND ${END}
ORDER BY L.RefDate, L.TransId, L.Line_ID`,

  // RETURNS_SQL: JEs of the card (from the window start) with a line on a 'Sales Return' G/L account.
  returns: `SELECT DISTINCT L.TransId
FROM JDT1 L
JOIN OACT A ON A.AcctCode = L.Account
WHERE L.ShortName = L.Account AND A.AcctName LIKE 'Sales Return%'
  AND L.TransId IN (SELECT C.TransId FROM JDT1 C WHERE C.ShortName = @card AND C.RefDate >= ${START})`,

  // CANCEL_OF_SQL for OINV/INV1 (13) and ORIN/RIN1 (14).
  cancelOf: `SELECT DISTINCT H.DocEntry, B.DocNum, CAST(H.ObjType AS int) AS ObjType
FROM OINV H
JOIN INV1 R ON R.DocEntry = H.DocEntry
JOIN OINV B ON B.DocEntry = R.BaseEntry
WHERE H.CANCELED = 'C' AND R.BaseType = 13 AND H.CardCode = @card AND H.DocDate >= ${START}
UNION ALL
SELECT DISTINCT H.DocEntry, B.DocNum, CAST(H.ObjType AS int) AS ObjType
FROM ORIN H
JOIN RIN1 R ON R.DocEntry = H.DocEntry
JOIN ORIN B ON B.DocEntry = R.BaseEntry
WHERE H.CANCELED = 'C' AND R.BaseType = 14 AND H.CardCode = @card AND H.DocDate >= ${START}`,

  // CANCELLED_BY_SQL for OINV/INV1 (13) and ORIN/RIN1 (14); H = the cancellation document.
  cancelledBy: `SELECT DISTINCT R.BaseEntry AS DocEntry, H.DocNum, CAST(H.ObjType AS int) AS ObjType
FROM INV1 R
JOIN OINV H ON H.DocEntry = R.DocEntry
WHERE H.CANCELED = 'C' AND R.BaseType = 13 AND H.CardCode = @card AND H.DocDate >= ${START}
UNION ALL
SELECT DISTINCT R.BaseEntry AS DocEntry, H.DocNum, CAST(H.ObjType AS int) AS ObjType
FROM RIN1 R
JOIN ORIN H ON H.DocEntry = R.DocEntry
WHERE H.CANCELED = 'C' AND R.BaseType = 14 AND H.CardCode = @card AND H.DocDate >= ${START}`,

  // Reversal JEs among the card's lines, with the reversed JE's number.
  jeReversals: `SELECT DISTINCT H.TransId, H.StornoToTr, O.Number AS OrigNumber
FROM OJDT H
JOIN OJDT O ON O.TransId = H.StornoToTr
JOIN JDT1 L ON L.TransId = H.TransId
WHERE L.ShortName = @card AND L.RefDate >= ${START}`,

  // JE_NUMBERS_SQL: OJDT.Number of every JE the card has a line in.
  jeNumbers: `SELECT DISTINCT H.TransId, H.Number
FROM OJDT H
JOIN JDT1 L ON L.TransId = H.TransId
WHERE L.ShortName = @card AND L.RefDate >= ${START}`,

  // BASES_SQL: credit note -> base invoice number.
  bases: `SELECT DISTINCT R.DocEntry, I.DocNum
FROM RIN1 R
JOIN ORIN C ON C.DocEntry = R.DocEntry
JOIN OINV I ON I.DocEntry = R.BaseEntry
WHERE R.BaseType = 13 AND C.CardCode = @card AND C.DocDate >= ${START}`,

  // RECEIPTS_SQL without Comments, CreditSum, WtSum and TrsfrDate.
  receipts: `SELECT P.DocEntry, P.DocNum, ${money('P.CashSum')} AS CashSum,
  ${money('P.CheckSum')} AS CheckSum, ${money('P.TrsfrSum')} AS TrsfrSum, P.TrsfrRef, P.Canceled
FROM ORCT P
WHERE P.CardCode = @card AND P.DocDate >= ${START}`,

  // CHEQUES_SQL: the cheque lines of those receipts.
  cheques: `SELECT R.DocNum, R.CheckNum, R.BankCode, ${day('R.DueDate')} AS DueDate
FROM RCT1 R
JOIN ORCT P ON P.DocEntry = R.DocNum
WHERE P.CardCode = @card AND P.DocDate >= ${START}
ORDER BY R.DocNum, R.LineID`,

  // Known bank codes: a cheque's bank is shown only when SAP knows it.
  banks: `SELECT DISTINCT BankCode FROM ODSC`,

  /*
   * OS_SQL (weekly_os.py) tab 1 + tab 2 for one card. The O/S expression and the GROUP BY
   * keys are kept; dropped: CreditLine, e-mail (and the `Email is not Null` filter), OJDT
   * memo / Remarks, pay method, brand / item group, group / sales person (one row per card,
   * so the grouping does not change). The contra-account keys (OACT / A1 on JDT1's contra
   * column) are dropped too: lines of one document with different contra accounts now share
   * a row. Dates are grouped as `date` instead of 'dd-MM-yyyy' text (same grouping).
   */
  openItems: OPEN_ITEMS_SQL,

  // Ruling 93: dispatch facts (LR number and date) come from the invoice header; Ruling 345 adds
  // the transporter (only a registered VT transporter card's name), the vehicle and the e-way
  // bill. Never U_DelBoy, U_DelRmk, U_CustRmk, U_DeliveryMode (typed text) or a freight cost.
  documents: `SELECT CAST(H.ObjType AS int) AS ObjType, H.DocEntry, H.DocNum, ${day('H.DocDate')} AS DocDate,
  ${day('H.DocDueDate')} AS DocDueDate, ${money('H.DocTotal')} AS DocTotal, H.CANCELED, H.TransId,
  H.U_LrNo AS LrNo, ${day('H.U_LRDate')} AS LrDate,
  H.U_Trnsport AS Trnsport, T.CardName AS TrnsportName, H.U_Vehicle AS Vehicle,
  H.U_EWayBillNo AS EWayBillNo, ${day('H.U_EWayBillDat')} AS EWayBillDate,
  ${money('H.DiscSum')} AS DiscSum, ${money('H.TotalExpns')} AS TotalExpns, ${money('H.RoundDif')} AS RoundDif,
  H.ShipToCode
FROM OINV H
LEFT JOIN OCRD T ON T.CardCode = H.U_Trnsport AND T.CardType = 'S' AND T.CardCode LIKE 'VT%'
WHERE H.CardCode = @card AND H.DocDate >= ${START}
UNION ALL
SELECT CAST(H.ObjType AS int) AS ObjType, H.DocEntry, H.DocNum, ${day('H.DocDate')} AS DocDate,
  ${day('H.DocDueDate')} AS DocDueDate, ${money('H.DocTotal')} AS DocTotal, H.CANCELED, H.TransId,
  NULL AS LrNo, NULL AS LrDate, NULL AS Trnsport, NULL AS TrnsportName, NULL AS Vehicle,
  NULL AS EWayBillNo, NULL AS EWayBillDate,
  ${money('H.DiscSum')} AS DiscSum, ${money('H.TotalExpns')} AS TotalExpns, ${money('H.RoundDif')} AS RoundDif,
  H.ShipToCode
FROM ORIN H
WHERE H.CardCode = @card AND H.DocDate >= ${START}
ORDER BY DocDate, ObjType, DocEntry`,

  /*
   * Bought before (plan 6, decision 109): the distinct item codes on the card's live invoices
   * (CANCELED = 'N': neither a cancelled original nor its cancellation document) since the
   * window start, each with its last invoice date. No quantity, price, line text or serial.
   */
  invoiceItems: `SELECT L.ItemCode, ${day('MAX(H.DocDate)')} AS LastOn
FROM INV1 L JOIN OINV H ON H.DocEntry = L.DocEntry
WHERE H.CardCode = @card AND H.DocDate >= ${START} AND H.CANCELED = 'N' AND L.ItemCode IS NOT NULL
GROUP BY L.ItemCode`,

  /*
   * Ship-to addresses (plan 13, Ruling 247): the card's CRD1 rows of type 'S', address lines
   * only, the default one marked. Never Phone, E_Mail, GSTRegnNo or CntctPrsn. Address2 and
   * Address3 hold GroNext's main address lines (Ruling 341).
   */
  shipTo: `SELECT A.Address, A.Address2, A.Address3, A.Building, A.Street, A.Block, A.City,
  A.ZipCode, A.State,
  CASE WHEN A.Address = C.ShipToDef THEN 'Y' ELSE 'N' END AS IsDefault
FROM CRD1 A
JOIN OCRD C ON C.CardCode = A.CardCode
WHERE A.CardCode = @card AND A.AdresType = 'S'
ORDER BY A.Address`,

  /*
   * Ruling 346: the product lines of the card's invoices (INV1) and CNs / GRs (RIN1) in the
   * window. The name is the item master's; a line without an item code has no name here.
   * Never WhsCode, serials (SRI1/OSRN), cost (StockPrice, GrssProfit) or FreeTxt / Dscription.
   */
  documentLines: `SELECT CAST(13 AS int) AS ObjType, L.DocEntry, L.LineNum, L.ItemCode, I.ItemName,
  ${money('CONVERT(NUMERIC(15,3), L.Quantity)')} AS Quantity,
  ${money('CONVERT(NUMERIC(15,2), L.PriceBefDi)')} AS Rate,
  ${money('CONVERT(NUMERIC(15,2), L.DiscPrcnt)')} AS DiscPct,
  ${money('CONVERT(NUMERIC(15,2), L.LineTotal)')} AS Taxable,
  ${money('CONVERT(NUMERIC(15,2), L.VatPrcnt)')} AS GstPct,
  ${money('CONVERT(NUMERIC(15,2), L.VatSum)')} AS GstAmount
FROM INV1 L JOIN OINV H ON H.DocEntry = L.DocEntry
LEFT JOIN OITM I ON I.ItemCode = L.ItemCode
WHERE H.CardCode = @card AND H.DocDate >= ${START}
UNION ALL
SELECT CAST(14 AS int) AS ObjType, L.DocEntry, L.LineNum, L.ItemCode, I.ItemName,
  ${money('CONVERT(NUMERIC(15,3), L.Quantity)')} AS Quantity,
  ${money('CONVERT(NUMERIC(15,2), L.PriceBefDi)')} AS Rate,
  ${money('CONVERT(NUMERIC(15,2), L.DiscPrcnt)')} AS DiscPct,
  ${money('CONVERT(NUMERIC(15,2), L.LineTotal)')} AS Taxable,
  ${money('CONVERT(NUMERIC(15,2), L.VatPrcnt)')} AS GstPct,
  ${money('CONVERT(NUMERIC(15,2), L.VatSum)')} AS GstAmount
FROM RIN1 L JOIN ORIN H ON H.DocEntry = L.DocEntry
LEFT JOIN OITM I ON I.ItemCode = L.ItemCode
WHERE H.CardCode = @card AND H.DocDate >= ${START}
ORDER BY ObjType, DocEntry, LineNum`,

  // Ruling 346: each document's GST by kind (CGST / SGST / IGST), lines and charges together.
  documentTaxes: `SELECT CAST(13 AS int) AS ObjType, T.DocEntry, CAST(T.staType AS int) AS StaType,
  ${money('CONVERT(NUMERIC(15,2), SUM(T.TaxSum))')} AS TaxSum
FROM INV4 T JOIN OINV H ON H.DocEntry = T.DocEntry
WHERE H.CardCode = @card AND H.DocDate >= ${START}
GROUP BY T.DocEntry, T.staType
UNION ALL
SELECT CAST(14 AS int) AS ObjType, T.DocEntry, CAST(T.staType AS int) AS StaType,
  ${money('CONVERT(NUMERIC(15,2), SUM(T.TaxSum))')} AS TaxSum
FROM RIN4 T JOIN ORIN H ON H.DocEntry = T.DocEntry
WHERE H.CardCode = @card AND H.DocDate >= ${START}
GROUP BY T.DocEntry, T.staType
ORDER BY ObjType, DocEntry, StaType`,
};

export const ACCOUNT_QUERIES: Readonly<Record<AccountQueryName, string>> = Object.freeze(QUERIES);

export const ACCOUNT_QUERY_NAMES = Object.freeze(Object.keys(QUERIES) as AccountQueryName[]);

/**
 * One row's part of a probe checksum (Ruling 179): the first 4 bytes of the SHA-256 of the
 * row's values, each followed by '|'. CHECKSUM_AGG XORs these per-row values. BINARY_CHECKSUM
 * is not used: it is a rotate-and-XOR of the bytes, so under an XOR aggregate the SAME edit made
 * to two rows (one due date moved on two invoices, one LR typed on two invoices) cancelled out
 * and the probe saw nothing. Dates go through style 126 so the text never depends on the
 * session language; NULL reads as empty (CONCAT), which no account query tells apart.
 */
const isoText = (col: string): string => `CONVERT(varchar(23), ${col}, 126)`;
const rowHash = (...cols: string[]): string =>
  `CHECKSUM_AGG(CAST(SUBSTRING(HASHBYTES('SHA2_256', CONCAT(${cols
    .map((c) => `${c}, '|'`)
    .join(', ')})), 1, 4) AS int))`;

/**
 * The change probe (Ruling 95): ONE row of counts, sums, max keys and checksums over every
 * table the account queries read for the card, so the sync can skip a quiet firm's full refresh.
 * Not one of ACCOUNT_QUERIES (its rows are never stored; only their SHA-256 is).
 *
 * - Every value is cast to varchar, so the row's JSON (and so its hash) does not depend on
 *   how the driver maps bigint or decimal.
 * - Each table is one derived table of one row, CROSS JOINed (no scalar subqueries): the
 *   read-only guard stays as strict as it is.
 * - The joins mirror the account queries: undeposited cheques as openItems tab 2 joins them
 *   (ORCT -> RCT1 on DocNum + CheckAct -> OCHH on CheckAbs, cheque account 12000002), the
 *   party and its bill-to GSTIN as `party`, the cheque lines as `cheques`, the invoice and
 *   credit note lines' item codes and base documents as `invoiceItems` (plan 6), `bases`,
 *   `cancelOf` and `cancelledBy`, and the receipts' invoice applications (RCT2) as tab 2 sums
 *   them, and (plan 13) the ship-to addresses as `shipTo` reads them. OITR (the reconciliation header) and OACT (fixed account codes) are join filters only.
 * - Checksums cover keys, dates, amounts, flags and the names the queries themselves read; each
 *   row is hashed with SHA-256 (rowHash, Ruling 179), so equal edits to two rows never cancel.
 * - @start is part of the row, so a moved sync window changes the fingerprint.
 * - SAP's own date is part of the row (Ruling 180): openItems hides a receipt post-dated after
 *   GETDATE(), so its answer changes when SAP's day turns, whatever the worker's clock says.
 *
 * Not verified against live SAP (Ruling 81; on the live-check list): column names follow the
 * SAP B1 schema the other queries already use. A change the probe misses still shows at the
 * first run of the next IST day, which is always a full refresh; a probe that fails is not a
 * failed firm: the firm gets a full refresh instead (Ruling 181).
 */
export const ACCOUNT_PROBE_SQL = `SELECT CONVERT(varchar(10), CAST(@start AS date), 23) AS WindowStart,
  CONVERT(varchar(10), GETDATE(), 23) AS SapToday,
  CAST(J.n AS varchar(20)) AS JdtCount, CAST(J.mx AS varchar(20)) AS JdtMaxTransId,
  CAST(J.deb AS varchar(40)) AS JdtDebit, CAST(J.cred AS varchar(40)) AS JdtCredit,
  CAST(J.ck AS varchar(20)) AS JdtCheck,
  CAST(R.n AS varchar(20)) AS ReconCount, CAST(R.s AS varchar(40)) AS ReconSum,
  CAST(R.mx AS varchar(20)) AS ReconMaxNum, CAST(R.ck AS varchar(20)) AS ReconCheck,
  CAST(I.n AS varchar(20)) AS InvCount, CAST(I.mx AS varchar(20)) AS InvMaxEntry,
  CAST(I.ck AS varchar(20)) AS InvCheck,
  CAST(C.n AS varchar(20)) AS CnCount, CAST(C.mx AS varchar(20)) AS CnMaxEntry,
  CAST(C.ck AS varchar(20)) AS CnCheck,
  CAST(P.n AS varchar(20)) AS RctCount, CAST(P.mx AS varchar(20)) AS RctMaxEntry,
  CAST(P.ck AS varchar(20)) AS RctCheck,
  CAST(K.n AS varchar(20)) AS ChequeLineCount, CAST(K.ck AS varchar(20)) AS ChequeLineCheck,
  CAST(Q.n AS varchar(20)) AS InHandCount, CAST(Q.s AS varchar(40)) AS InHandSum,
  CAST(Q.ck AS varchar(20)) AS InHandCheck,
  CAST(Y.n AS varchar(20)) AS PartyCount, CAST(Y.ck AS varchar(20)) AS PartyCheck,
  CAST(B.n AS varchar(20)) AS BankCount, CAST(B.ck AS varchar(20)) AS BankCheck,
  CAST(T.n AS varchar(20)) AS ItemLineCount, CAST(T.ck AS varchar(20)) AS ItemLineCheck,
  CAST(N.n AS varchar(20)) AS CnLineCount, CAST(N.ck AS varchar(20)) AS CnLineCheck,
  CAST(A.n AS varchar(20)) AS AppliedCount, CAST(A.s AS varchar(40)) AS AppliedSum,
  CAST(A.ck AS varchar(20)) AS AppliedCheck,
  CAST(S.n AS varchar(20)) AS ShipToCount, CAST(S.ck AS varchar(20)) AS ShipToCheck
FROM (
  SELECT COUNT_BIG(*) AS n, MAX(L.TransId) AS mx, SUM(L.Debit) AS deb, SUM(L.Credit) AS cred,
    ${rowHash('L.TransId', 'L.Line_ID', 'L.TransType', 'L.BaseRef', isoText('L.RefDate'), isoText('L.DueDate'), 'L.Debit', 'L.Credit')} AS ck
  FROM JDT1 L WHERE L.ShortName = @card
) J
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, SUM(T.ReconSum) AS s, MAX(T.ReconNum) AS mx,
    ${rowHash('T.ReconNum', 'T.TransId', 'T.IsCredit', 'T.ReconSum')} AS ck
  FROM ITR1 T WHERE T.ShortName = @card
) R
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, MAX(H.DocEntry) AS mx,
    ${rowHash('H.DocEntry', 'H.DocNum', isoText('H.DocDate'), isoText('H.DocDueDate'), 'H.DocTotal', 'H.PaidToDate', 'H.CANCELED', isoText('H.UpdateDate'), 'H.TransId', 'H.U_LrNo', isoText('H.U_LRDate'), 'H.U_Trnsport', 'H.U_Vehicle', 'H.U_EWayBillNo', isoText('H.U_EWayBillDat'), 'H.ShipToCode')} AS ck
  FROM OINV H WHERE H.CardCode = @card
) I
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, MAX(H.DocEntry) AS mx,
    ${rowHash('H.DocEntry', 'H.DocNum', isoText('H.DocDate'), isoText('H.DocDueDate'), 'H.DocTotal', 'H.PaidToDate', 'H.CANCELED', isoText('H.UpdateDate'), 'H.TransId', 'H.ShipToCode')} AS ck
  FROM ORIN H WHERE H.CardCode = @card
) C
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, MAX(P.DocEntry) AS mx,
    ${rowHash('P.DocEntry', 'P.DocNum', isoText('P.DocDate'), 'P.Canceled', 'P.CashSum', 'P.CheckSum', 'P.TrsfrSum', 'P.TrsfrRef', isoText('P.UpdateDate'))} AS ck
  FROM ORCT P WHERE P.CardCode = @card
) P
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n,
    ${rowHash('R.DocNum', 'R.LineID', 'R.CheckNum', 'R.BankCode', isoText('R.DueDate'))} AS ck
  FROM RCT1 R
  JOIN ORCT P ON P.DocEntry = R.DocNum
  WHERE P.CardCode = @card
) K
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, SUM(H.CheckSum) AS s,
    ${rowHash('H.CheckKey', 'H.CheckNum', 'H.BankCode', isoText('H.CheckDate'), 'H.CheckSum')} AS ck
  FROM ORCT P
  JOIN RCT1 R ON P.DocEntry = R.DocNum AND P.CheckAcct = R.CheckAct
  JOIN OCHH H ON R.CheckAbs = H.CheckKey
  WHERE P.CardCode = @card AND P.Canceled <> 'Y' AND H.Deposited = 'N'
    AND P.CheckAcct = '12000002'
) Q
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n,
    ${rowHash('O.CardName', 'O.CardType', 'O.GroupCode', 'A.GSTRegnNo')} AS ck
  FROM OCRD O
  LEFT JOIN CRD1 A ON A.CardCode = O.CardCode AND A.Address = O.BillToDef AND A.AdresType = 'B'
  WHERE O.CardCode = @card
) Y
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, ${rowHash('D.BankCode')} AS ck FROM ODSC D
) B
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n,
    ${rowHash('L.DocEntry', 'L.LineNum', 'L.ItemCode', 'L.BaseEntry', 'L.BaseType')} AS ck
  FROM INV1 L
  JOIN OINV H ON H.DocEntry = L.DocEntry
  WHERE H.CardCode = @card
) T
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n,
    ${rowHash('L.DocEntry', 'L.LineNum', 'L.BaseEntry', 'L.BaseType')} AS ck
  FROM RIN1 L
  JOIN ORIN H ON H.DocEntry = L.DocEntry
  WHERE H.CardCode = @card
) N
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n, SUM(L.SumApplied) AS s,
    ${rowHash('L.DocNum', 'L.InvoiceId', 'L.DocEntry', 'L.InvType', 'L.SumApplied')} AS ck
  FROM RCT2 L
  JOIN ORCT P ON P.DocEntry = L.DocNum
  WHERE P.CardCode = @card
) A
CROSS JOIN (
  SELECT COUNT_BIG(*) AS n,
    ${rowHash('S.Address', 'S.Address2', 'S.Address3', 'S.Building', 'S.Street', 'S.Block', 'S.City', 'S.ZipCode', 'S.State', 'O.ShipToDef')} AS ck
  FROM CRD1 S
  JOIN OCRD O ON O.CardCode = S.CardCode
  WHERE S.CardCode = @card AND S.AdresType = 'S'
) S`;

/** The probe's one row: every value a varchar (null when SAP has nothing to aggregate). */
export type SapProbeRow = Record<string, string | null>;
