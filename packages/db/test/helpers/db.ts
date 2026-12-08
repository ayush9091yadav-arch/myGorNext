import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../../src/migrate.js';
import { bootstrapLocked, ROLE_DRIFT_LOCK } from '../../src/testing.js';

/** Dev values live in infra/dev/.env (git-ignored); fall back to the committed example. */
export function devEnv(): Record<string, string> {
  const dir = new URL('../../../../infra/dev/', import.meta.url);
  const file = existsSync(new URL('.env', dir))
    ? new URL('.env', dir)
    : new URL('.env.example', dir);
  const out: Record<string, string> = {};
  for (const line of readFileSync(fileURLToPath(file), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2];
  }
  return { ...out, ...(process.env as Record<string, string>) };
}

export type RoleKey = 'ADMIN' | 'OWNER' | 'API' | 'AUTH' | 'AUTH_DIRECT' | 'SYNC';

/** A connected client for one database role. */
export async function connectAs(role: RoleKey): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: devEnv()[`DATABASE_URL_${role}`] ?? '' });
  await c.connect();
  return c;
}

const URL_KEYS = ['ADMIN', 'OWNER', 'API', 'AUTH', 'AUTH_DIRECT', 'SYNC'].map(
  (r) => `DATABASE_URL_${r}`,
);

/**
 * Point every DATABASE_URL_* of this test file at its own database, `mygronext_test_<name>`,
 * creating it if needed. Use it for tests that touch global state (the OTP global send cap,
 * the spray breaker, login_control): other suites on the shared dev database then cannot see
 * those counters, and these tests may reset them freely. Vitest runs each file in its own
 * worker, so the process.env change stays inside the file. Call before Seeder.open().
 */
export async function useIsolatedDatabase(name: string): Promise<string> {
  if (!/^[a-z0-9_]{1,30}$/.test(name)) throw new Error('bad test database name');
  const env = devEnv();
  const db = `${process.env['TEST_DB_PREFIX'] ?? 'mygronext_test_'}${name}`; // TEST_DB_PREFIX: a worktree of its own (parallel branches)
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
  } finally {
    await admin.end();
  }
  for (const key of URL_KEYS) {
    const url = new URL(env[key] ?? '');
    url.pathname = `/${db}`;
    process.env[key] = url.toString();
  }
  return db;
}

/**
 * Bootstrap the roles (under the shared test locks, with retries) and apply every migration.
 * `admin` must already hold ROLE_DRIFT_LOCK shared (Seeder.open does).
 */
export async function prepare(admin: pg.Client): Promise<void> {
  const env = devEnv();
  // bootstrap() reads the role passwords from process.env
  for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
  await bootstrapLocked(admin, env['DATABASE_URL_ADMIN'] ?? '');
  await migrate(env['DATABASE_URL_OWNER'] ?? '');
}

/**
 * Seeds test rows as portal_sync (BYPASSRLS) and removes them in close(). Mobiles are unique
 * per run, so a crashed run cannot break the next one.
 */
export class Seeder {
  readonly run = randomUUID().slice(0, 8);
  private n = 0;
  private readonly firms: string[] = [];
  private readonly persons: string[] = [];

  private constructor(
    readonly sync: pg.Client,
    readonly admin: pg.Client,
  ) {}

  /**
   * The admin connection holds ROLE_DRIFT_LOCK (shared) until close(), as the api and
   * sync-worker suites do, so the roles test never changes roles under these tests.
   */
  static async open(): Promise<Seeder> {
    const admin = await connectAs('ADMIN');
    await admin.query('SELECT pg_advisory_lock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
    await prepare(admin);
    return new Seeder(await connectAs('SYNC'), admin);
  }

  /** A fresh E.164 test mobile, never a real number (+9100 prefix is unassigned). */
  mobile(): string {
    return `+9100${this.run}${String(++this.n).padStart(3, '0')}`;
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

  async person(status: 'active' | 'blocked' = 'active', mobile = this.mobile()): Promise<string> {
    const id = randomUUID();
    this.persons.push(id);
    await this.sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Test', $3)`,
      [id, mobile, status],
    );
    return id;
  }

  async membership(
    personId: string,
    firmId: string,
    role = 'owner',
    status: 'active' | 'blocked' = 'active',
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, $4)`,
      [personId, firmId, role, status],
    );
  }

  async close(): Promise<void> {
    try {
      // Plan 13: orders name a person (no cascade), so they go first.
      for (const t of [
        'dealer.order_change',
        'dealer.order_request',
        'dealer.cart',
        'dealer.ship_to',
      ])
        await this.sync.query(`DELETE FROM ${t} WHERE firm_id = ANY($1)`, [this.firms]);
      await this.sync.query('DELETE FROM auth.membership WHERE person_id = ANY($1)', [
        this.persons,
      ]);
      await this.sync.query('DELETE FROM auth.person WHERE id = ANY($1)', [this.persons]);
      for (const t of [
        'core.notify_message',
        'dealer.notification_read',
        'dealer.notification',
        'dealer.notify_pref',
        'core.notify_seen',
        'core.notify_firm_state',
        'dealer.partner_issue',
        'dealer.team_contact',
      ])
        await this.sync.query(`DELETE FROM ${t} WHERE firm_id = ANY($1)`, [this.firms]);
      await this.sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [this.firms]);
    } finally {
      await Promise.all([this.sync.end(), this.admin.end()]);
    }
  }
}

/**
 * Code M10 (final review): waits until `done()` holds, polling every 20 ms, and fails after
 * `timeoutMs`. Replaces fixed sleeps before asserting that a notification arrived.
 */
export async function waitUntil(done: () => boolean, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!done()) {
    if (Date.now() > end) throw new Error(`condition not met within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
