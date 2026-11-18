import { createHash, randomUUID } from 'node:crypto';
import { bootstrap, migrate } from '@mygronext/db';
import { type Role, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import type { UaFamily } from '../../src/auth/request-context.js';
import { type SessionKind, SessionStore } from '../../src/auth/session.store.js';
import { Infra } from '../../src/infra.js';
import { devEnv, setDatabaseOverrides } from '../helpers.js';
import { UA } from './ua.js';

/** The UA that matches loginAs's default `uaFamily: 'chrome'`; requests must send it. */
export const CHROME_UA = UA.chrome130;

/**
 * Creates a session directly (the real OTP login arrives later in plan 2) and returns the
 * Cookie header, or `Bearer <sid>` when `transport` is `bearer`. Defaults: a random device id,
 * Chrome, India, cookie transport.
 */
export async function loginAs(
  app: NestFastifyApplication,
  s: {
    personId: string;
    firmId: string;
    role: Role;
    kind: SessionKind;
    deviceId?: string;
    uaFamily?: UaFamily;
    country?: string | null;
    transport?: 'cookie' | 'bearer';
  },
): Promise<string> {
  const { rows } = await app
    .get(Infra)
    .authPool.query<{ version: number }>('SELECT version FROM auth.person WHERE id = $1', [
      s.personId,
    ]);
  const personVersion = rows[0]?.version ?? 1;
  const transport = s.transport ?? 'cookie';
  const sid = await app.get(SessionStore).create({
    personId: s.personId,
    firmId: s.firmId,
    role: s.role,
    kind: s.kind,
    personVersion,
    deviceId: s.deviceId ?? randomUUID(),
    uaFamily: s.uaFamily ?? (transport === 'bearer' ? 'app' : 'chrome'),
    country: s.country === undefined ? 'IN' : s.country,
    transport,
  });
  return transport === 'bearer' ? `Bearer ${sid}` : `${SESSION_COOKIE}=${sid}`;
}

/** The raw sid from a loginAs result (Cookie header or `Bearer <sid>`). */
export const sidOf = (cred: string): string =>
  cred.startsWith('Bearer ') ? cred.slice('Bearer '.length) : cred.slice(SESSION_COOKIE.length + 1);
export const redisKeyOf = (cookie: string): string =>
  `sess:${createHash('sha256').update(sidOf(cookie)).digest('hex')}`;

/** Shared by every test file using the dev DB; the db package's role-drift test takes it exclusively. */
export const ROLE_DRIFT_LOCK = 'mygronext_role_drift';

const URL_KEYS = ['ADMIN', 'OWNER', 'API', 'AUTH', 'SYNC'].map((r) => `DATABASE_URL_${r}`);

/**
 * Points every DATABASE_URL_* of this test file at its own database, `mygronext_test_<name>`
 * (created and bootstrapped if needed). Use it for tests that call request_otp/verify_otp:
 * their counters (global send cap, spray breaker, per-IP limits) are shared by every mobile,
 * so these tests may reset them freely without touching the shared dev database. Vitest runs
 * each file in its own worker, so the override stays inside the file. Call before
 * Seeder.open() and makeApp().
 */
export async function useIsolatedDatabase(name: string): Promise<string> {
  if (!/^[a-z0-9_]{1,30}$/.test(name)) throw new Error('bad test database name');
  const env = devEnv();
  const db = `mygronext_test_${name}`;
  const over: Record<string, string> = {};
  for (const key of URL_KEYS) {
    const url = new URL(env[key] ?? '');
    url.pathname = `/${db}`;
    over[key] = url.toString();
  }
  for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
  const admin = new pg.Client({ connectionString: env['DATABASE_URL_ADMIN'] ?? '' });
  await admin.connect();
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
    if (found.rowCount === 0) {
      try {
        await admin.query(`CREATE DATABASE ${db}`);
      } catch (err) {
        // another worker created it first
        if ((err as { code?: string }).code !== '42P04') throw err;
      }
    }
    // Per-database grants (CONNECT, CREATE for the owner): bootstrap the new database itself.
    await bootstrapLocked(admin, over['DATABASE_URL_ADMIN'] ?? '');
  } finally {
    await admin.end();
  }
  setDatabaseOverrides(over);
  return db;
}

/**
 * bootstrap only when the roles cannot log in yet (fresh DB): bootstrap from parallel test
 * files races on role updates, so it runs under a lock with retries. migrate has its own lock.
 */
async function prepareDatabase(admin: pg.Client, env: Record<string, string>): Promise<void> {
  const probe = new pg.Client({ connectionString: env['DATABASE_URL_SYNC'] ?? '' });
  const ready = await probe.connect().then(
    () => true,
    () => false,
  );
  await probe.end().catch(() => undefined);
  if (!ready) await bootstrapLocked(admin, env['DATABASE_URL_ADMIN'] ?? '');
  await migrate(env['DATABASE_URL_OWNER'] ?? '');
}

/** bootstrap(adminUrl) under the shared test lock (held on `lockOn`), with retries. */
async function bootstrapLocked(lockOn: pg.Client, adminUrl: string): Promise<void> {
  await lockOn.query('SELECT pg_advisory_lock(hashtext($1))', ['mygronext_test_bootstrap']);
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await bootstrap(adminUrl);
        break;
      } catch (err) {
        if (attempt >= 5) throw err;
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  } finally {
    await lockOn.query('SELECT pg_advisory_unlock(hashtext($1))', ['mygronext_test_bootstrap']);
  }
}

/**
 * Seeds test rows as portal_sync (BYPASSRLS) and removes them afterwards. The admin connection
 * holds ROLE_DRIFT_LOCK (shared) for the file's lifetime, so role attributes cannot be
 * changed under these tests, and is used for pg_terminate_backend.
 */
export class Seeder {
  private readonly run = randomUUID().slice(0, 8);
  private n = 0;
  private readonly firms: string[] = [];
  private readonly persons: string[] = [];

  private constructor(
    readonly sync: pg.Client,
    readonly admin: pg.Client,
  ) {}

  static async open(): Promise<Seeder> {
    const env = devEnv();
    for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
    const sync = new pg.Client({ connectionString: env['DATABASE_URL_SYNC'] ?? '' });
    const admin = new pg.Client({ connectionString: env['DATABASE_URL_ADMIN'] ?? '' });
    await admin.connect();
    await admin.query('SELECT pg_advisory_lock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
    await prepareDatabase(admin, env);
    await sync.connect();
    return new Seeder(sync, admin);
  }

  async firm(active = true): Promise<string> {
    const id = randomUUID();
    this.firms.push(id);
    await this.sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active)
       VALUES ($1, $2, 'Test Firm', 'g-test', $3)`,
      [id, `TST-${this.run}-${++this.n}`, active],
    );
    return id;
  }

  /** `mobile` in E.164; defaults to an unassigned +9100 number (not a valid login mobile). */
  async person(status: 'active' | 'blocked' = 'active', mobile?: string): Promise<string> {
    const id = randomUUID();
    this.persons.push(id);
    await this.sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Test', $3)`,
      [id, mobile ?? `+9100${this.run}${String(++this.n).padStart(3, '0')}`, status],
    );
    return id;
  }

  /** Registers an id for cleanup when a test inserts the person itself. */
  track(personId: string): void {
    this.persons.push(personId);
  }

  async membership(personId: string, firmId: string, role: Role, status = 'active'): Promise<void> {
    await this.sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, $4)`,
      [personId, firmId, role, status],
    );
  }

  async snapshot(
    firmId: string,
    v: { outstanding: string; overdue: string; syncedAt: string },
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.credit_snapshot (firm_id, outstanding, overdue, synced_at)
       VALUES ($1, $2, $3, $4)`,
      [firmId, v.outstanding, v.overdue, v.syncedAt],
    );
  }

  async close(): Promise<void> {
    const q = (sql: string, ids: string[]) => this.sync.query(sql, [ids]);
    // portal_sync may not delete alerts; the admin connection removes this run's own.
    await this.admin.query(`DELETE FROM audit.alert WHERE detail->>'personId' = ANY($1)`, [
      this.persons,
    ]);
    await q('DELETE FROM auth.membership WHERE person_id = ANY($1)', this.persons);
    await q('DELETE FROM auth.membership WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM auth.person WHERE id = ANY($1)', this.persons);
    await q('DELETE FROM dealer.credit_snapshot WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.firm WHERE id = ANY($1)', this.firms);
    await Promise.all([this.sync.end(), this.admin.end()]);
  }
}
