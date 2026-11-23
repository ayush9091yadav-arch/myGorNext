import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_PROBE_SQL, ACCOUNT_QUERIES, ACCOUNT_QUERY_NAMES } from '../src/account/queries.js';
import { assertReadOnlySql, ReadOnlyViolation } from '../src/sap/sql-guard.js';

const entries = Object.entries(ACCOUNT_QUERIES);

describe('ACCOUNT_QUERIES', () => {
  it('has exactly the agreed query names', () => {
    expect(Object.keys(ACCOUNT_QUERIES).sort()).toEqual(
      [
        'party',
        'opening',
        'balance',
        'lines',
        'returns',
        'cancelOf',
        'cancelledBy',
        'jeReversals',
        'jeNumbers',
        'bases',
        'receipts',
        'cheques',
        'banks',
        'openItems',
        'documents',
        'invoiceItems',
        'shipTo',
        'documentLines',
        'documentTaxes',
      ].sort(),
    );
    expect([...ACCOUNT_QUERY_NAMES].sort()).toEqual(Object.keys(ACCOUNT_QUERIES).sort());
    expect(Object.isFrozen(ACCOUNT_QUERIES)).toBe(true);
  });

  it.each(entries)('every account query passes the read-only guard: %s', (_name, sql) => {
    expect(() => assertReadOnlySql(sql)).not.toThrow();
  });

  it.each(entries)(
    'no account query names a free-text, credit-limit or stock column: %s',
    (_name, raw) => {
      // Column names only: string literals ('A/R CREDIT MEMO' doc type text) are not columns.
      const sql = raw.replace(/'(?:[^']|'')*'/g, "''");
      expect(sql).not.toMatch(
        /\b(CreditLine|Comments|Memo|LineMemo|Remarks|E_Mail|OnHand|OITW)\b/i,
      );
      expect(sql).not.toMatch(
        /\b(ContraAct|IsCommited|OnOrder|OIBT|OSRN|OBTN|OSLP|SlpName|E_?Mail)\b/i,
      );
      // Ref2 is user-typed reference text and is not used (security review M1)
      expect(sql).not.toMatch(/\bRef2\b/i);
    },
  );

  it.each(entries)(
    'no account query selects * (the column guard cannot see through a star): %s',
    (_name, raw) => {
      const sql = raw.replace(/'(?:[^']|'')*'/g, "''");
      expect(sql).not.toMatch(/\bSELECT\s+(?:DISTINCT\s+)?(?:TOP\s*\(?\s*\d+\s*\)?\s+)?\*/i);
      expect(sql).not.toMatch(/[\w\]]\s*\.\s*\*/);
      expect(sql).not.toMatch(/,\s*\*/);
    },
  );

  it.each(entries.filter(([name]) => name !== 'banks'))(
    'every account query is parameterised by @card: %s',
    (_name, sql) => {
      expect(sql).toMatch(/@card\b/);
    },
  );

  it.each(entries)('uses only the named params @card, @start, @end: %s', (_name, sql) => {
    const params = new Set(sql.match(/@@?\w+/g) ?? []);
    for (const p of params) expect(['@card', '@start', '@end']).toContain(p);
    // no client-side interpolation placeholders left over from the Python port
    expect(sql).not.toMatch(/%s|\{[a-z_]*\}|\?/);
  });

  it('window queries take @start and lines also @end', () => {
    const windowed = [
      'opening',
      'lines',
      'returns',
      'cancelOf',
      'cancelledBy',
      'jeReversals',
      'jeNumbers',
      'bases',
      'receipts',
      'cheques',
      'documents',
      'invoiceItems',
    ] as const;
    for (const name of windowed) expect(ACCOUNT_QUERIES[name]).toMatch(/CAST\(@start AS date\)/);
    expect(ACCOUNT_QUERIES.lines).toMatch(/CAST\(@end AS date\)/);
    for (const name of ['party', 'balance', 'openItems', 'banks', 'shipTo'] as const) {
      expect(ACCOUNT_QUERIES[name]).not.toMatch(/@start|@end/);
    }
  });
});

describe('invoiceItems (Bought before, decision 109)', () => {
  const sql = ACCOUNT_QUERIES.invoiceItems;

  it('invoiceItems passes the guard and names no quantity or price column', () => {
    expect(() => assertReadOnlySql(sql)).not.toThrow();
    // item code and last invoice date only: no quantity, price, total, serial or batch
    const cols = sql.replace(/'(?:[^']|'')*'/g, "''");
    expect(cols).not.toMatch(
      /\b(Quantity|Qty|InvQty|OpenQty|Price|PriceBefDi|PriceAfVAT|LineTotal|GTotal|TotalSumSy|DocTotal|DiscPrcnt|StockPrice|GrossBuyPr|SerialNum|IntrSerial|BatchNum|OSRI|OBTN|OSRN|Dscription|FreeTxt|Text)\b/i,
    );
    expect(sql).toMatch(
      /^SELECT L\.ItemCode, CONVERT\(char\(10\), MAX\(H\.DocDate\), 23\) AS LastOn\b/,
    );
    expect(sql).toMatch(/\bGROUP BY L\.ItemCode\b/);
  });

  it('cancelled invoices do not count: live invoices of the card from the window start only', () => {
    expect(sql).toMatch(/\bFROM INV1 L JOIN OINV H ON H\.DocEntry = L\.DocEntry\b/);
    expect(sql).toMatch(/\bH\.CardCode = @card\b/);
    expect(sql).toMatch(/\bH\.DocDate >= CAST\(@start AS date\)/);
    expect(sql).toMatch(/\bH\.CANCELED = 'N'/);
    expect(sql).toMatch(/\bL\.ItemCode IS NOT NULL\b/);
  });
});

describe('shipTo (plan 13, Ruling 247)', () => {
  const sql = ACCOUNT_QUERIES.shipTo;

  it("reads the card's ship-to address lines only: no phone, e-mail, GSTIN or contact", () => {
    expect(() => assertReadOnlySql(sql)).not.toThrow();
    expect(sql).toMatch(/\bA\.AdresType = 'S'/);
    expect(sql).toMatch(/\bA\.CardCode = @card\b/);
    expect(sql).toMatch(/\bC\.ShipToDef\b/);
    // GroNext keeps the main address lines in Address2/Address3 (Ruling 341).
    expect(sql).toMatch(/\bA\.Address2\b/);
    expect(sql).toMatch(/\bA\.Address3\b/);
    const cols = sql.replace(/'(?:[^']|'')*'/g, "''");
    expect(cols).not.toMatch(
      /\b(Phone1|Phone2|Cellular|Tel|Fax|E_Mail|GSTRegnNo|CntctPrsn|TaxCode)\b/i,
    );
  });

  it('the change probe covers the ship-to rows and the default (Ruling 177d)', () => {
    expect(ACCOUNT_PROBE_SQL).toMatch(/ShipToCount/);
    expect(ACCOUNT_PROBE_SQL).toMatch(/S\.AdresType = 'S'/);
    expect(ACCOUNT_PROBE_SQL).toMatch(/O\.ShipToDef/);
    // An edit to Address2/Address3 alone must change the probe (Ruling 341).
    expect(ACCOUNT_PROBE_SQL).toMatch(/S\.Address2/);
    expect(ACCOUNT_PROBE_SQL).toMatch(/S\.Address3/);
  });
});

describe('minimisation guard words', () => {
  it.each([
    'SELECT CardCode, CreditLine FROM OCRD',
    'SELECT CardCode, [CreditLine] FROM OCRD',
    'SELECT ItemCode FROM OITW',
    'SELECT * FROM [OITW]',
    'SELECT OnHand FROM OITM',
    'SELECT IsCommited FROM OITM',
    'SELECT OnOrder FROM OITM',
    'SELECT * FROM OIBT',
    'SELECT * FROM OSRN',
    'SELECT * FROM OBTN',
  ])('guard refuses CreditLine and OITW (and other stock words): %s', (sql) => {
    expect(() => assertReadOnlySql(sql)).toThrow(ReadOnlyViolation);
    expect(() => assertReadOnlySql(sql)).toThrow(/partner data minimisation/);
  });

  it('still allows the words inside string literals', () => {
    expect(() => assertReadOnlySql("SELECT 'CreditLine OITW' AS s")).not.toThrow();
  });
});

describe('print-account-queries script', () => {
  const script = fileURLToPath(new URL('../scripts/print-account-queries.ts', import.meta.url));

  it('prints the queries as JSON and connects nowhere', () => {
    const src = readFileSync(script, 'utf8');
    expect(src).not.toMatch(/mssql|sap-reader|SapReader|node:net|fetch\(/);
    const out = spawnSync(process.execPath, [script], { encoding: 'utf8', env: {} });
    expect(out.status).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual(ACCOUNT_QUERIES);
  });
});

describe('ACCOUNT_PROBE_SQL (Ruling 95)', () => {
  const sql = ACCOUNT_PROBE_SQL.replace(/'(?:[^']|'')*'/g, "''");

  it('probe SQL passes the read-only guard and names no free-text column', () => {
    expect(() => assertReadOnlySql(ACCOUNT_PROBE_SQL)).not.toThrow();
    expect(sql).not.toMatch(/\b(CreditLine|Comments|Memo|LineMemo|Remarks|E_Mail|OnHand|OITW)\b/i);
    expect(sql).not.toMatch(/\b(ContraAct|IsCommited|OnOrder|OIBT|OSRN|OBTN|OSLP|SlpName|Ref2)\b/i);
    expect(sql).not.toMatch(/\b(U_DeliveryMode|Dscription|Phone)\b/i);
    // Address2/Address3 only as CRD1 ship-to address lines (Ruling 341), never a document's.
    expect(sql.match(/\w+\.Address[23]\b/g)).toEqual(['S.Address2', 'S.Address3']);
    expect(sql).not.toMatch(/\bSELECT\s+\*|[\w\]]\s*\.\s*\*/i);
    expect(Object.values(ACCOUNT_QUERIES)).not.toContain(ACCOUNT_PROBE_SQL);
  });

  it('uses only @card and @start and covers every table the account queries read', () => {
    expect(new Set(ACCOUNT_PROBE_SQL.match(/@@?\w+/g))).toEqual(new Set(['@card', '@start']));
    const tables = (s: string) =>
      new Set([...s.matchAll(/\b(?:FROM|JOIN)\s+([A-Z][A-Z0-9]{2,4})\b/g)].map((m) => m[1]));
    const read = new Set(Object.values(ACCOUNT_QUERIES).flatMap((q) => [...tables(q)]));
    // OJDT is read only for keys the JDT1 lines already carry (CreatedBy, StornoToTr, Number).
    // OACT (chart of accounts) is only a join filter on fixed account codes; an edit there shows
    // at the nightly full refresh.
    read.delete('OJDT');
    read.delete('OACT');
    // OITR is the header of the ITR1 lines the probe already sums (joined for its key only).
    read.delete('OITR');
    // Ruling 346: a document's lines and tax rows (RIN1, INV4, RIN4) change only with their
    // header, whose UpdateDate the probe hashes; OITM gives only the item master's name (a rename
    // shows at the nightly full refresh).
    for (const t of ['RIN1', 'INV4', 'RIN4', 'OITM']) read.delete(t);
    for (const t of read) expect(tables(ACCOUNT_PROBE_SQL), t).toContain(t);
    // Dispatch facts and the outstanding figures move the fingerprint.
    for (const col of ['U_LrNo', 'U_LRDate', 'PaidToDate', 'UpdateDate', 'CANCELED', 'Deposited'])
      expect(ACCOUNT_PROBE_SQL).toContain(col);
  });

  it('hashes each row with SHA-256, never BINARY_CHECKSUM (Ruling 179)', () => {
    // BINARY_CHECKSUM under CHECKSUM_AGG (an XOR) cancels the same edit made to two rows.
    expect(ACCOUNT_PROBE_SQL).not.toMatch(/BINARY_CHECKSUM|[^_]CHECKSUM\(/i);
    const aggs = ACCOUNT_PROBE_SQL.match(/CHECKSUM_AGG\([^\n]*/g) ?? [];
    expect(aggs).toHaveLength(13);
    for (const a of aggs)
      expect(a).toMatch(
        /^CHECKSUM_AGG\(CAST\(SUBSTRING\(HASHBYTES\('SHA2_256', CONCAT\(.+, '\|'\)\), 1, 4\) AS int\)\) AS ck\b/,
      );
    // Every date goes in as ISO text, so the hash never depends on the session language.
    for (const col of ['RefDate', 'DueDate', 'DocDate', 'DocDueDate', 'UpdateDate', 'U_LRDate'])
      expect(ACCOUNT_PROBE_SQL).toMatch(
        new RegExp(`CONVERT\\(varchar\\(23\\), \\w\\.${col}, 126\\)`),
      );
    expect(ACCOUNT_PROBE_SQL).not.toMatch(
      /, \w\.(RefDate|DocDate|DocDueDate|UpdateDate|CheckDate), '\|'/,
    );
  });

  it("carries SAP's own date, so a post-dated receipt coming due changes the fingerprint (Ruling 180)", () => {
    expect(ACCOUNT_PROBE_SQL).toContain('CONVERT(varchar(10), GETDATE(), 23) AS SapToday');
  });
});
