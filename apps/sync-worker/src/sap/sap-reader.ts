import sql from 'mssql';
import { assertReadOnlySql } from './sql-guard.js';

export type SapParam = string | number | Date;

/** The slice of an mssql request the reader uses; tests inject a fake. */
export interface SqlRequest {
  input(name: string, type: unknown, value: unknown): SqlRequest;
  query(text: string): Promise<{ recordset: unknown[] }>;
}
export interface SqlPool {
  request(): SqlRequest;
  close(): Promise<void>;
}

export interface SapConnectionConfig {
  host: string;
  database: string;
  user: string;
  password: string;
  trustServerCertificate: boolean;
}

export function sapPoolConfig(c: SapConnectionConfig): sql.config {
  return {
    server: c.host,
    database: c.database,
    user: c.user,
    password: c.password,
    requestTimeout: 30_000,
    pool: { max: 2 },
    options: {
      readOnlyIntent: true,
      encrypt: true,
      trustServerCertificate: c.trustServerCertificate,
      appName: 'mygronext-sync',
    },
  };
}

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

function bind(req: SqlRequest, name: string, value: unknown): void {
  const bad = (why: string): never => {
    throw new TypeError(`Unsupported SAP query parameter "${name}": ${why}`);
  };
  if (!PARAM_NAME.test(name)) bad('invalid name');
  if (typeof value === 'string') req.input(name, sql.NVarChar, value);
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) bad('number must be finite');
    if (Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX) {
      req.input(name, sql.Int, value);
    } else if (Number.isInteger(value)) {
      if (!Number.isSafeInteger(value)) bad('integer is not safe');
      req.input(name, sql.Decimal(38, 0), value);
    } else req.input(name, sql.Decimal(19, 6), value);
  } else if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) bad('invalid date');
    req.input(name, sql.DateTime2, value);
  } else bad(`type ${value === null ? 'null' : typeof value} not allowed`);
}

/**
 * The only SAP client. SELECT-only: every statement passes assertReadOnlySql first and
 * parameters are always bound, never concatenated. The pool is created lazily on first use.
 */
export class SapReader {
  private pool: Promise<SqlPool> | undefined;

  constructor(private readonly poolFactory: () => Promise<SqlPool>) {}

  static fromConfig(c: SapConnectionConfig): SapReader {
    return new SapReader(async () => {
      const pool = new sql.ConnectionPool(sapPoolConfig(c));
      await pool.connect();
      return pool as unknown as SqlPool;
    });
  }

  async query<T>(text: string, params: Record<string, SapParam> = {}): Promise<T[]> {
    assertReadOnlySql(text);
    const request = (await this.getPool()).request();
    for (const [name, value] of Object.entries(params)) bind(request, name, value);
    const result = await request.query(text);
    return result.recordset as T[];
  }

  async close(): Promise<void> {
    const p = this.pool;
    this.pool = undefined;
    if (p) await (await p).close();
  }

  private getPool(): Promise<SqlPool> {
    this.pool ??= this.poolFactory().catch((e: unknown) => {
      this.pool = undefined; // retry on next call
      throw e;
    });
    return this.pool;
  }
}
