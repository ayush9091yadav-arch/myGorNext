/**
 * The worker's two Postgres pools (resilience M1). `jobs` (6 connections, Ruling 549) serves the sync and
 * push jobs, which may hold a connection for a long time (a session advisory lock across outbound
 * HTTP). `urgent` (2 connections, the same DATABASE_URL_SYNC) serves only the login-code
 * dispatcher and the security-alert sender, so a busy or starved job pool can never delay a
 * partner's login code or an alert.
 */
import pg from 'pg';

/**
 * Ruling 549 (worker review finding 16): 6, was 4. Several jobs hold a connection across
 * outbound HTTP (a session lock, or the delivery pass's transaction), and four of them at one
 * busy minute left the next job "timeout exceeded when trying to connect". With the urgent pool
 * (2) and the LISTEN session (1) the worker uses 9 of portal_sync's 15 (packages/db/sql/000_roles.sql).
 */
export const JOB_POOL_MAX = 6;
export const URGENT_POOL_MAX = 2;
/**
 * How long a job waits for a free pooled connection before it fails (Ruling 549; was 2 s for
 * both pools). A job is not urgent: waiting for another job's HTTP call to end is better than
 * failing. The urgent pool keeps 2 s.
 */
export const JOB_POOL_WAIT_MS = 15_000;
const URGENT_POOL_WAIT_MS = 2_000;

export function createDbPools(
  connectionString: string,
  onError: (err: Error, pool: 'jobs' | 'urgent') => void,
): { jobs: pg.Pool; urgent: pg.Pool } {
  const make = (max: number, name: 'jobs' | 'urgent'): pg.Pool => {
    const connectionTimeoutMillis = name === 'jobs' ? JOB_POOL_WAIT_MS : URGENT_POOL_WAIT_MS;
    const p = new pg.Pool({ connectionString, max, connectionTimeoutMillis });
    p.on('error', (err) => onError(err, name));
    return p;
  };
  return { jobs: make(JOB_POOL_MAX, 'jobs'), urgent: make(URGENT_POOL_MAX, 'urgent') };
}
