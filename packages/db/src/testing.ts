import type pg from 'pg';
import { bootstrap } from './bootstrap.js';

/**
 * Test support shared by the db, api and sync-worker suites (not used at runtime).
 *
 * Every suite that uses the dev database holds ROLE_DRIFT_LOCK shared while it runs; the db
 * package's roles test, which changes role attributes and memberships on purpose, holds it
 * exclusively. bootstrap() itself rewrites roles, so parallel test files run it one at a time
 * under BOOTSTRAP_LOCK, with retries for the races Postgres reports on concurrent role updates.
 * Lock order is always ROLE_DRIFT_LOCK, then BOOTSTRAP_LOCK, so the two can never deadlock.
 */
export const ROLE_DRIFT_LOCK = 'mygronext_role_drift';
export const BOOTSTRAP_LOCK = 'mygronext_test_bootstrap';

const ATTEMPTS = 5;

/**
 * bootstrap(adminUrl) under ROLE_DRIFT_LOCK (shared) and BOOTSTRAP_LOCK, both taken on
 * `lockOn` and released before returning (a drift lock `lockOn` already holds stays held).
 */
export async function bootstrapLocked(lockOn: pg.ClientBase, adminUrl: string): Promise<void> {
  await lockOn.query('SELECT pg_advisory_lock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
  try {
    await lockOn.query('SELECT pg_advisory_lock(hashtext($1))', [BOOTSTRAP_LOCK]);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await bootstrap(adminUrl);
          return;
        } catch (err) {
          if (attempt >= ATTEMPTS) throw err;
          await new Promise((r) => setTimeout(r, 100 * attempt));
        }
      }
    } finally {
      await lockOn.query('SELECT pg_advisory_unlock(hashtext($1))', [BOOTSTRAP_LOCK]);
    }
  } finally {
    await lockOn.query('SELECT pg_advisory_unlock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
  }
}
