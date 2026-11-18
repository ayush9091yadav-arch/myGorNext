/**
 * Defence in depth for the only SAP client: only a single read-only SELECT / WITH statement
 * may reach SQL Server. The SAP login itself must also be SELECT-only; this guard is not a
 * substitute for that.
 */

export class ReadOnlyViolation extends Error {
  constructor(
    readonly reason: string,
    sql: string,
  ) {
    // Never echo the whole statement: at most the first 80 characters.
    super(`Read-only SQL violation (${reason}): ${sql.slice(0, 80)}`);
    this.name = 'ReadOnlyViolation';
  }
}

/** Keywords refused anywhere in the statement (word boundary, case-insensitive). */
const FORBIDDEN_WORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'EXEC', 'EXECUTE', 'DROP', 'ALTER', 'CREATE',
  'TRUNCATE', 'GRANT', 'REVOKE', 'INTO', 'DENY', 'BACKUP', 'RESTORE', 'OPENROWSET', 'OPENQUERY',
  // additions beyond the brief
  'WAITFOR', 'SHUTDOWN', 'DBCC', 'KILL', 'BULK', 'RECONFIGURE', 'USE', 'DECLARE',
  'OPENDATASOURCE', 'OPENXML',
  // T-SQL needs no `;` between statements, so anything that can start or steer another
  // statement is refused: transactions, session SET, flow control, queues, text writes,
  // triggers, cursors, impersonation.
  'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVE', 'TRAN', 'TRANSACTION', 'SET', 'IF', 'WHILE', 'GOTO',
  'RETURN', 'BREAK', 'CONTINUE', 'THROW', 'RAISERROR', 'PRINT', 'CHECKPOINT', 'RECEIVE', 'SEND',
  'CONVERSATION', 'WRITETEXT', 'UPDATETEXT', 'READTEXT', 'ENABLE', 'DISABLE', 'TRIGGER', 'OPEN',
  'CLOSE', 'DEALLOCATE', 'REVERT', 'SETUSER', 'DUMP', 'LOAD', 'CURSOR',
  // lock hints that can hold locks (NOLOCK / READUNCOMMITTED stay allowed)
  'TABLOCK', 'TABLOCKX', 'XLOCK', 'UPDLOCK', 'HOLDLOCK', 'SERIALIZABLE', 'REPEATABLEREAD',
  'PAGLOCK', 'ROWLOCK',
]);

const FORBIDDEN_PREFIXES = ['XP_', 'SP_'];

/**
 * Blank out comments (-- and nestable block comments) and the contents of string literals
 * and quoted identifiers, so keyword scanning sees only real SQL. Throws on anything unterminated.
 */
function stripNonCode(sql: string): { code: string; identifiers: string[] } {
  let out = '';
  const identifiers: string[] = [];
  let i = 0;
  const n = sql.length;
  const fail = (reason: string): never => {
    throw new ReadOnlyViolation(reason, sql);
  };
  while (i < n) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      while (i < n && sql[i] !== '\n' && sql[i] !== '\r') i++;
      out += ' ';
    } else if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth > 0) fail('unterminated comment');
      out += ' ';
    } else if (c === "'" || c === '"' || c === '[') {
      // N'..' is covered: the N is an ordinary word char before the quote.
      const close = c === '[' ? ']' : c;
      i++;
      const start = i;
      let closed = false;
      while (i < n) {
        if (sql[i] === close) {
          if (sql[i + 1] === close) {
            i += 2; // '' , "" and ]] are escapes
            continue;
          }
          closed = true;
          if (c !== "'") identifiers.push(sql.slice(start, i));
          i++;
          break;
        }
        i++;
      }
      if (!closed) fail('unterminated literal or identifier');
      out += c === "'" ? "''" : '_q_';
    } else {
      out += c;
      i++;
    }
  }
  return { code: out, identifiers };
}

/** `ROWS FETCH NEXT|FIRST n ROWS ONLY` (paging) is the only allowed use of FETCH. */
const FETCH_PAGING = /\bROWS?\s+FETCH\s+(?:NEXT|FIRST)\s+[\w@\s]*?\bROWS?\s+ONLY\b/gi;

/** A WITH statement must lead to a SELECT at the top level (not to DML). */
function hasTopLevelSelect(body: string): boolean {
  let depth = 0;
  let top = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0) top += ch;
    if (depth > 0 && ch !== ')') top += ' ';
  }
  return /\bSELECT\b/i.test(top);
}

export function assertReadOnlySql(sql: string): void {
  const stripped = stripNonCode(sql);
  const code = stripped.code.trim();
  if (code === '') throw new ReadOnlyViolation('empty statement', sql);

  const semi = code.indexOf(';');
  if (semi !== -1 && semi !== code.length - 1) {
    throw new ReadOnlyViolation('multiple statements', sql);
  }
  const body = semi === -1 ? code : code.slice(0, -1);
  if (body.includes(';')) throw new ReadOnlyViolation('multiple statements', sql);

  const words = body.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const first = words[0]?.toUpperCase();
  if (!/^(SELECT|WITH)\b/i.test(body) || (first !== 'SELECT' && first !== 'WITH')) {
    throw new ReadOnlyViolation('must start with SELECT or WITH', sql);
  }
  if (first === 'WITH' && !hasTopLevelSelect(body)) {
    throw new ReadOnlyViolation('WITH must lead to a SELECT', sql);
  }
  if (/\bNEXT\s+VALUE\s+FOR\b/i.test(body)) throw new ReadOnlyViolation('NEXT VALUE FOR', sql);
  if (body.replace(FETCH_PAGING, ' ').search(/\bFETCH\b/i) !== -1) {
    throw new ReadOnlyViolation('FETCH outside OFFSET paging', sql);
  }
  // Linked-server style names (4+ parts, or db..table) are refused.
  if (/\.\s*\./.test(body) || /[A-Za-z_#@][\w$#@]*(?:\s*\.\s*[A-Za-z_][\w$#@]*){3,}/.test(body)) {
    throw new ReadOnlyViolation('more than 3 name parts', sql);
  }
  // Quoted identifiers are blanked above: check their text for the procedure prefixes too.
  for (const id of stripped.identifiers) {
    const u = id.trim().toUpperCase();
    if (FORBIDDEN_PREFIXES.some((p) => u.startsWith(p))) {
      throw new ReadOnlyViolation('forbidden procedure prefix in quoted identifier', sql);
    }
  }
  for (const w of words) {
    const u = w.toUpperCase();
    if (FORBIDDEN_WORDS.has(u)) throw new ReadOnlyViolation(`forbidden keyword ${u}`, sql);
    if (FORBIDDEN_PREFIXES.some((p) => u.startsWith(p))) {
      throw new ReadOnlyViolation(`forbidden procedure prefix in ${u}`, sql);
    }
  }
}
