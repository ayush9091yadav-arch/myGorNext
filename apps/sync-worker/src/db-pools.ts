/**
 * The worker's two Postgres pools (resilience M1). `jobs` (4 connections) serves the sync and
 * push jobs, which may hold a connection for a long time (a session advisory lock across outbound
 * HTTP). `urgent` (2 connections, the same DATABASE_URL_SYNC) serves only the login-code
 * dispatcher and the security-alert sender, so a busy or starved job pool can never delay a
 * partner's login code or an alert.
 */
import pg from 'pg';

export const JOB_POOL_MAX = 4;
export const URGENT_POOL_MAX = 2;

export function createDbPools(
  connectionString: string,
  onError: (err: Error, pool: 'jobs' | 'urgent') => void,
): { jobs: pg.Pool; urgent: pg.Pool } {
  const make = (max: number, name: 'jobs' | 'urgent'): pg.Pool => {
    const p = new pg.Pool({ connectionString, max, connectionTimeoutMillis: 2000 });
    p.on('error', (err) => onError(err, name));
    return p;
  };
  return { jobs: make(JOB_POOL_MAX, 'jobs'), urgent: make(URGENT_POOL_MAX, 'urgent') };
}
