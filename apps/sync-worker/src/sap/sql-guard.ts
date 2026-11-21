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
  'INSERT',
  'UPDATE',
  'DELETE',
  'MERGE',
  'EXEC',
  'EXECUTE',
  'DROP',
  'ALTER',
  'CREATE',
  'TRUNCATE',
  'GRANT',
  'REVOKE',
  'INTO',
  'DENY',
  'BACKUP',
  'RESTORE',
  'OPENROWSET',
  'OPENQUERY',
  // additions beyond the brief
  'WAITFOR',
  'SHUTDOWN',
  'DBCC',
  'KILL',
  'BULK',
  'RECONFIGURE',
  'USE',
  'DECLARE',
  'OPENDATASOURCE',
  'OPENXML',
  // T-SQL needs no `;` between statements, so anything that can start or steer another
  // statement is refused: transactions, session SET, flow control, queues, text writes,
  // triggers, cursors, impersonation.
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVE',
  'TRAN',
  'TRANSACTION',
  'SET',
  'IF',
  'WHILE',
  'GOTO',
  'RETURN',
  'BREAK',
  'CONTINUE',
  'THROW',
  'RAISERROR',
  'PRINT',
  'CHECKPOINT',
  'RECEIVE',
  'SEND',
  'CONVERSATION',
  'WRITETEXT',
  'UPDATETEXT',
  'READTEXT',
  'ENABLE',
  'DISABLE',
  'TRIGGER',
  'OPEN',
  'CLOSE',
  'DEALLOCATE',
  'REVERT',
  'SETUSER',
  'DUMP',
  'LOAD',
  'CURSOR',
  'SIGNATURE',
  'ADD',
  'RENAME',
  'CLASSIFICATION',
  'SENSITIVITY',
  // lock hints that can hold locks (NOLOCK / READUNCOMMITTED stay allowed)
  'TABLOCK',
  'TABLOCKX',
  'XLOCK',
  'UPDLOCK',
  'HOLDLOCK',
  'SERIALIZABLE',
  'REPEATABLEREAD',
  'PAGLOCK',
  'ROWLOCK',
]);

/**
 * Partner data minimisation: the partner portal never reads a partner's credit limit or any
 * stock figure, so these SAP column and table names are refused outright, as plain words or
 * as delimited identifiers ([CreditLine]).
 */
const MINIMISATION_WORDS = new Set([
  // columns: credit limit, warehouse quantities
  'CREDITLINE',
  'ONHAND',
  'ISCOMMITED',
  'ONORDER',
  // tables: item-warehouse stock, batch/serial stock
  'OITW',
  'OIBT',
  'OSRN',
  'OBTN',
]);

const FORBIDDEN_PREFIXES = ['XP_', 'SP_'];

type TokenType = 'word' | 'ident' | 'string' | 'number' | 'var' | 'op';
interface Token {
  t: TokenType;
  v: string;
}

const WORD = /[\p{L}_][\p{L}\p{N}_@$#]*/uy;
const VAR = /[@#][\p{L}\p{N}_@$#]*/uy;
const HEX = /0[xX][0-9A-Fa-f]*/y;
const DEC = /\d+(?:\.\d*)?(?:[eE][+-]?\d*)?/y;
const FRAC = /\.\d+(?:[eE][+-]?\d*)?/y;
const MONEY = /\$\d+(?:\.\d*)?/y;
const SPACE = /\s/u;

function match(re: RegExp, sql: string, at: number): string | undefined {
  re.lastIndex = at;
  return re.exec(sql)?.[0];
}

/**
 * One pass over the original text. Comments (nestable) and whitespace are dropped; strings
 * and delimited identifiers become single tokens, so nothing hidden in them is ever scanned
 * as SQL, and nothing can glue onto a neighbour. Unterminated input is a violation.
 */
function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  const fail = (reason: string): never => {
    throw new ReadOnlyViolation(reason, sql);
  };
  const quoted = (at: number, close: string): number => {
    let i = at + 1;
    while (i < sql.length) {
      if (sql[i] === close) {
        if (sql[i + 1] === close)
          i += 2; // '' , "" and ]] are escapes
        else return i;
      } else i++;
    }
    return fail('unterminated literal or identifier');
  };
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (SPACE.test(c)) {
      i++;
    } else if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n' && sql[i] !== '\r') i++;
    } else if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth > 0) fail('unterminated comment');
    } else if (c === "'" || ((c === 'N' || c === 'n') && next === "'")) {
      const open = c === "'" ? i : i + 1;
      const end = quoted(open, "'");
      out.push({ t: 'string', v: sql.slice(open + 1, end) });
      i = end + 1;
    } else if (c === '[' || c === '"') {
      const end = quoted(i, c === '[' ? ']' : '"');
      out.push({ t: 'ident', v: sql.slice(i + 1, end) });
      i = end + 1;
    } else if (/\d/.test(c) || (c === '.' && /\d/.test(next ?? '')) || c === '$') {
      const num =
        match(HEX, sql, i) ?? match(DEC, sql, i) ?? match(FRAC, sql, i) ?? match(MONEY, sql, i);
      if (num === undefined) {
        out.push({ t: 'op', v: c });
        i++;
      } else {
        i += num.length;
        // A letter glued to a number is ambiguous between parsers (0xKILL, 1eDROP): refuse.
        if (/[\p{L}_]/u.test(sql[i] ?? '')) fail('letters glued to a number');
        out.push({ t: 'number', v: num });
      }
    } else if (c === '@' || c === '#') {
      const v = match(VAR, sql, i) ?? c;
      out.push({ t: 'var', v });
      i += v.length;
    } else {
      const w = match(WORD, sql, i);
      if (w !== undefined) {
        out.push({ t: 'word', v: w });
        i += w.length;
      } else if (c === ':' && next === ':') {
        out.push({ t: 'op', v: '::' });
        i += 2;
      } else {
        out.push({ t: 'op', v: c });
        i++;
      }
    }
  }
  return out;
}

const upper = (tok: Token | undefined): string => (tok?.t === 'word' ? tok.v.toUpperCase() : '');
const isOp = (tok: Token | undefined, v: string): boolean => tok?.t === 'op' && tok.v === v;

/** Words after which a parenthesised subquery `(SELECT ...)` is legitimate at the top level. */
const SUBQUERY_LEAD = new Set([
  'IN',
  'EXISTS',
  'ANY',
  'ALL',
  'SOME',
  'AS',
  'UNION',
  'EXCEPT',
  'INTERSECT',
  'FROM',
  'JOIN',
  'APPLY',
  'ON',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'WHEN',
  'THEN',
  'ELSE',
  'BETWEEN',
  'HAVING',
  'BY',
  'SELECT',
  'DISTINCT',
  'CASE',
  'LIKE',
]);

export function assertReadOnlySql(sql: string): void {
  const v = (reason: string): never => {
    throw new ReadOnlyViolation(reason, sql);
  };
  const toks = tokenize(sql);
  if (toks.length === 0) v('empty statement');

  // Exactly one statement: `;` only as the final token.
  const last = toks.length - 1;
  toks.forEach((tok, i) => {
    if (isOp(tok, ';') && i !== last) v('multiple statements');
  });
  if (isOp(toks[last], ';')) toks.pop();

  const first = upper(toks[0]);
  if (first !== 'SELECT' && first !== 'WITH') v('must start with SELECT or WITH');

  let depth = 0;
  let topSelects = 0;
  let cteSelectUsed = false;
  let nameParts = 1;
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]!;
    const prev = toks[i - 1];
    const word = upper(tok);

    if (tok.t === 'op') {
      if (tok.v === '(') {
        // `SELECT 1 (SELECT 2)` / `SELECT 1 x (SELECT 2)` would run as a second statement.
        if (depth === 0 && i > 0) {
          const complete = prev?.t === 'number' || prev?.t === 'string' || isOp(prev, ')');
          const aliasLike =
            prev?.t === 'ident' || (prev?.t === 'word' && !SUBQUERY_LEAD.has(upper(prev)));
          if (complete || (aliasLike && upper(toks[i + 1]) === 'SELECT')) {
            v('parenthesis after a complete expression');
          }
        }
        depth++;
      } else if (tok.v === ')' && --depth < 0) v('unbalanced parentheses');
      else if (tok.v === ':') v('label');
    }

    // Names: at most 3 dotted parts, and no `a..b` shorthand.
    if (isOp(tok, '.') && isOp(toks[i + 1], '.')) v('more than 3 name parts');
    if (tok.t === 'word' || tok.t === 'ident') {
      const chained = isOp(prev, '.') && (toks[i - 2]?.t === 'word' || toks[i - 2]?.t === 'ident');
      nameParts = chained ? nameParts + 1 : 1;
      if (nameParts > 3) v('more than 3 name parts');
    }

    // Procedure prefixes on plain words and on delimited identifiers.
    if (tok.t === 'word' || tok.t === 'ident') {
      const u = tok.v.trim().toUpperCase();
      if (FORBIDDEN_PREFIXES.some((p) => u.startsWith(p))) v(`forbidden procedure prefix in ${u}`);
      if (MINIMISATION_WORDS.has(u)) v(`partner data minimisation: ${u}`);
    }
    if (tok.t !== 'word') continue;

    if (FORBIDDEN_WORDS.has(word)) v(`forbidden keyword ${word}`);

    if (word === 'NEXT' && upper(toks[i + 1]) === 'VALUE' && upper(toks[i + 2]) === 'FOR') {
      v('NEXT VALUE FOR');
    }
    if (word === 'FETCH') {
      const ok =
        /^ROWS?$/.test(upper(prev)) &&
        /^(NEXT|FIRST)$/.test(upper(toks[i + 1])) &&
        (toks[i + 2]?.t === 'number' || toks[i + 2]?.t === 'var') &&
        /^ROWS?$/.test(upper(toks[i + 3])) &&
        upper(toks[i + 4]) === 'ONLY';
      if (!ok) v('FETCH outside OFFSET paging');
    }

    // A second top-level SELECT would be a second statement.
    if (word === 'SELECT' && depth === 0) {
      const p = upper(prev);
      const pp = upper(toks[i - 2]);
      const setOp = /^(UNION|EXCEPT|INTERSECT)$/.test(p) || (p === 'ALL' && pp === 'UNION');
      const cteFinal = first === 'WITH' && isOp(prev, ')') && !cteSelectUsed;
      if (i === 0 || setOp) topSelects++;
      else if (cteFinal) {
        cteSelectUsed = true;
        topSelects++;
      } else v('second statement');
    }
  }
  if (depth !== 0) v('unbalanced parentheses');
  if (topSelects === 0) v('WITH must lead to a SELECT');
}
