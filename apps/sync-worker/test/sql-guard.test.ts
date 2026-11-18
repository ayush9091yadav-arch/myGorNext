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
  'SELECT T0.CardCode FROM OCRD T0 WITH (READUNCOMMITTED)',
  'SELECT CASE WHEN 1 = 1 THEN 1 ELSE 2 END AS x',
  'SELECT CASE WHEN a = 1 THEN 1 END, b FROM t ORDER BY b OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY',
  'WITH x AS (SELECT 1 AS a), y AS (SELECT a FROM x) SELECT * FROM y',
  "SELECT CardCode FROM OCRD FOR XML PATH('r')",
  'SELECT T0.[Use], T0.[Set] FROM OCRD T0',
  'SELECT T0.CardCode FROM SBO.dbo.OCRD T0',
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
  ['updatetext', 'SELECT 1 UPDATETEXT t.c @p 0 1 \'x\''],
  ['writetext', 'SELECT 1 WRITETEXT t.c @p \'x\''],
  ['readtext', 'SELECT 1 READTEXT t.c @p 0 1'],
  ['disable trigger', 'SELECT 1 DISABLE TRIGGER ALL ON OCRD'],
  ['enable trigger', 'SELECT 1 ENABLE TRIGGER ALL ON OCRD'],
  ['begin tran with locks', 'SELECT 1 BEGIN TRAN SELECT * FROM OCRD WITH (TABLOCKX, HOLDLOCK)'],
  ['set implicit_transactions', 'SELECT 1 SET IMPLICIT_TRANSACTIONS ON SELECT 2'],
  ['commit', 'SELECT 1 COMMIT'],
  ['rollback', 'SELECT 1 ROLLBACK'],
  ['save tran', 'SELECT 1 SAVE TRAN s'],
  ['set lock_timeout', 'SELECT 1 SET LOCK_TIMEOUT -1'],
  ['tablockx hint', 'SELECT * FROM OCRD WITH (TABLOCKX)'],
  ['holdlock hint', 'SELECT * FROM OCRD WITH (HOLDLOCK)'],
  ['updlock hint', 'SELECT * FROM OCRD WITH (UPDLOCK)'],
  ['xlock hint', 'SELECT * FROM OCRD WITH (XLOCK)'],
  ['serializable hint', 'SELECT * FROM OCRD WITH (SERIALIZABLE)'],
  ['rowlock hint', 'SELECT * FROM OCRD WITH (ROWLOCK, NOLOCK)'],
  ['receive', 'SELECT 1 RECEIVE * FROM q'],
  ['send', 'SELECT 1 SEND ON CONVERSATION @h MESSAGE TYPE t'],
  ['end conversation', 'SELECT 1 END CONVERSATION @h'],
  ['checkpoint', 'SELECT 1 CHECKPOINT'],
  ['raiserror with log', "SELECT 1 RAISERROR('x',16,1) WITH LOG"],
  ['revert', 'SELECT 1 REVERT'],
  ['setuser', "SELECT 1 SETUSER 'dbo'"],
  ['open symmetric key', 'SELECT 1 OPEN SYMMETRIC KEY k DECRYPTION BY CERTIFICATE c'],
  ['while', 'WHILE 1=1 SELECT 1'],
  ['select then while', 'SELECT 1 WHILE 1=1 SELECT 1'],
  ['goto', 'SELECT 1 GOTO l'],
  ['throw', 'SELECT 1 THROW 50000, \'x\', 1'],
  ['if', 'SELECT 1 IF 1=1 SELECT 2'],
  ['print', "SELECT 1 PRINT 'x'"],
  ['return', 'SELECT 1 RETURN'],
  ['next value for', 'SELECT NEXT VALUE FOR dbo.seq'],
  ['fetch from cursor', 'SELECT 1 FETCH NEXT FROM c INTO @a'],
  ['four-part name', 'SELECT * FROM LNK.SBO.dbo.OCRD'],
  ['four-part bracketed', 'SELECT * FROM [LNK].[SBO].[dbo].[OCRD]'],
  ['db..table shorthand', 'SELECT * FROM LNK.SBO..OCRD'],
  ['bracketed sp_ identifier', 'SELECT * FROM [sp_who]'],
  ['bracketed xp_ identifier', 'SELECT [xp_cmdshell] FROM t'],
  ['quoted sp_ identifier', 'SELECT 1 FROM "sp_helptext"'],
  ['with then update', 'WITH x AS (SELECT 1 AS a) UPDATE t SET a = 1'],
  ['with then insert', 'WITH x AS (SELECT 1 AS a) INSERT INTO t SELECT * FROM x'],
  ['with without select', 'WITH x AS (SELECT 1 AS a)'],
  ['cursor', 'SELECT 1 DECLARE c CURSOR FOR SELECT 1'],
  ['dump/load', 'SELECT 1 DUMP TRANSACTION x'],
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
