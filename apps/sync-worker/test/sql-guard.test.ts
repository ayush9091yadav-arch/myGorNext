import { describe, expect, it } from 'vitest';
import { assertReadOnlySql, ReadOnlyViolation } from '../src/sap/sql-guard.js';

const accepted = [
  'SELECT T0."CardCode" FROM OCRD T0 WHERE T0."CardCode" = @c',
  'WITH x AS (SELECT 1) SELECT * FROM x',
  'SELECT 1;',
  '  \n select 1 ; \n',
  'SELECT T0.[Update], T0."Delete" FROM OCRD T0',
  "SELECT 'DROP TABLE x; DELETE' AS s FROM OCRD",
  "SELECT N'it''s; UPDATE' AS s",
  'SELECT 1 /* DROP TABLE x */',
  'SELECT 1 -- DELETE FROM x',
  'SELECT /* a /* nested ; DROP */ still comment ; DELETE */ 1',
  'SELECT T0.U_Updated FROM OCRD T0 WITH (NOLOCK)',
];

const rejected: Array<[string, string]> = [
  ['multi statement', 'select 1; delete from OCRD'],
  ['update', 'UPDATE OCRD SET x=1'],
  ['select into', 'SELECT * INTO #t FROM OCRD'],
  ['exec', 'EXEC sp_who'],
  ['comment then drop', '/* */ DROP TABLE x'],
  ['line comment then newline delete', 'SELECT 1 -- ;\nDELETE FROM x'],
  ['semicolon after block comment', 'SELECT 1 /* x */ ; DELETE FROM x'],
  ['cte delete', 'WITH x AS (SELECT 1 AS a) DELETE FROM x'],
  ['sp_ prefix', 'SELECT sp_helptext FROM x'],
  ['xp_ prefix', 'SELECT 1 FROM xp_cmdshell'],
  ['waitfor', 'SELECT 1 WAITFOR DELAY \'0:0:5\''],
  ['shutdown', 'SELECT 1 SHUTDOWN'],
  ['dbcc', 'DBCC CHECKDB'],
  ['kill', 'SELECT 1 KILL 5'],
  ['bulk', 'SELECT * FROM x BULK'],
  ['reconfigure', 'SELECT 1 RECONFIGURE'],
  ['use', 'USE master'],
  ['set at start', 'SET NOCOUNT ON'],
  ['declare', 'SELECT 1 DECLARE @a int'],
  ['openrowset', "SELECT * FROM OPENROWSET('a','b','c')"],
  ['openquery', "SELECT * FROM OPENQUERY(a,'b')"],
  ['grant', 'SELECT 1 GRANT ALL'],
  ['merge', 'MERGE x USING y ON 1=1'],
  ['not select', '(SELECT 1)'],
  ['empty', '   '],
  ['only comment', '-- SELECT 1'],
  ['unterminated block comment', 'SELECT 1 /* oops'],
  ['unterminated string', "SELECT 'oops"],
  ['keyword after string close', "SELECT 'a' ; DROP TABLE x"],
  ['double semicolon', 'SELECT 1;;'],
];

describe('assertReadOnlySql', () => {
  it.each(accepted)('accepts %s', (sql) => {
    expect(() => assertReadOnlySql(sql)).not.toThrow();
  });

  it.each(rejected)('rejects %s', (_name, sql) => {
    expect(() => assertReadOnlySql(sql)).toThrow(ReadOnlyViolation);
  });

  it('does not echo more than 80 characters of the SQL', () => {
    const secret = 'S'.repeat(200);
    try {
      assertReadOnlySql(`UPDATE ${secret} SET x = 1`);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ReadOnlyViolation);
      const msg = (e as Error).message;
      expect(msg).not.toContain('S'.repeat(80));
      expect(msg.length).toBeLessThan(200);
    }
  });
});
