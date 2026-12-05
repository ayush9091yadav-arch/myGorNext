import { isIP } from 'node:net';
import sql from 'mssql';
import type { Logger } from 'pino';
import { assertReadOnlySql } from './sql-guard.js';

export type SapParam = string | number | Date;

/** The slice of an mssql request the reader uses; tests inject a fake. */
export interface SqlRequest {
  input(name: string, type: unknown, value: unknown): SqlRequest;
  query(text: string): Promise<{ recordset: unknown[] }>;
  /** Plain batch (no sp_executesql): needed for session-level SET statements. */
  batch(text: string): Promise<{ recordset: unknown[] }>;
}
/** One pinned connection: every request made on it runs on the same TDS session. */
export interface SqlConnection {
  request(): SqlRequest;
  /** Healthy: return to the pool. */
  release(): void;
  /** Suspect (error, timeout, open transaction): close it so the pool never reuses it. */
  destroy(): void;
}
export interface SqlPool {
  acquire(): Promise<SqlConnection>;
  close(): Promise<void>;
}

export interface SapConnectionConfig {
  host: string;
  database: string;
  user: string;
  password: string;
  trustServerCertificate: boolean;
}

/**
 * TLS name sent when SAP_SQL_HOST is an IP address. Node refuses an IP as the TLS server name
 * (ERR_INVALID_ARG_VALUE "Setting the TLS ServerName to an IP address is not permitted"), and
 * tedious sends the host as the name unless options.serverName is set, so an IP host could never
 * connect. With SAP_SQL_TRUST_SERVER_CERT=false the certificate must then be valid for this name.
 */
export const SAP_TLS_NAME_FOR_IP = 'sap-sql';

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
      ...(isIP(c.host) !== 0 && { serverName: SAP_TLS_NAME_FOR_IP }),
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

  constructor(
    private readonly poolFactory: () => Promise<SqlPool>,
    private readonly log?: Logger,
  ) {}

  static fromConfig(c: SapConnectionConfig, log?: Logger): SapReader {
    return new SapReader(() => connectPinnedPool(sapPoolConfig(c)), log);
  }

  /**
   * Runs on one pinned connection: SET XACT_ABORT ON, the guarded query, then a
   * @@TRANCOUNT check, as separate requests so the user SQL is never edited. The SET goes
   * through batch(): mssql's query() wraps text in sp_executesql, and a SET inside it is
   * undone when it returns. mssql does not reset pooled connections, so a connection that
   * errored, timed out or still has an open transaction is destroyed rather than reused.
   */
  async query<T>(text: string, params: Record<string, SapParam> = {}): Promise<T[]> {
    assertReadOnlySql(text);
    const conn = await (await this.getPool()).acquire();
    let healthy = false;
    try {
      await conn.request().batch('SET XACT_ABORT ON');
      const request = conn.request();
      for (const [name, value] of Object.entries(params)) bind(request, name, value);
      const result = await request.query(text);
      const tc = (await conn.request().query('SELECT @@TRANCOUNT AS tc')).recordset[0] as
        { tc?: number } | undefined;
      if (tc?.tc !== 0) throw new Error('SAP connection left an open transaction; discarded');
      healthy = true;
      return result.recordset as T[];
    } finally {
      // A failing destroy/release must never replace the query's own error.
      try {
        if (healthy) conn.release();
        else conn.destroy();
      } catch (err) {
        this.log?.error({ err, healthy }, 'SAP connection cleanup failed');
      }
    }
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

/**
 * Adapts an mssql ConnectionPool to SqlPool with real connection pinning. mssql's own
 * Request takes a connection per call and cannot destroy it, so each request gets a thin
 * parent that always hands out the one acquired TDS connection. Destroying closes the TDS
 * connection; the pool's validate step then drops it instead of reusing it.
 */
interface TdsConnection {
  close(): void;
}
/** mssql's runtime ConnectionPool has acquire/release/config that its typings omit. */
interface PoolInternals {
  config: unknown;
  acquire(requester: unknown): Promise<TdsConnection>;
  release(c: TdsConnection): void;
}

export async function connectPinnedPool(config: sql.config): Promise<SqlPool> {
  const pool = new sql.ConnectionPool(config);
  await pool.connect();
  return pinnedPool(pool);
}

function pinnedPool(realPool: sql.ConnectionPool): SqlPool {
  const pool = realPool as unknown as sql.ConnectionPool & PoolInternals;
  return {
    async acquire() {
      const tds = await pool.acquire(pool);
      const pinned = Object.create(pool, {
        acquire: {
          value: (_r: unknown, cb?: (e: Error | null, c: unknown, cfg: unknown) => void) =>
            cb ? cb(null, tds, pool.config) : Promise.resolve(tds),
        },
        release: { value: () => undefined },
      }) as sql.ConnectionPool;
      return {
        request: () => new sql.Request(pinned) as unknown as SqlRequest,
        release: () => pool.release(tds),
        destroy: () => {
          try {
            tds.close();
          } finally {
            pool.release(tds);
          }
        },
      };
    },
    close: () => pool.close(),
  };
}
