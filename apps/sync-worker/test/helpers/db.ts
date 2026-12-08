import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from '@mygronext/db';
import { bootstrapLocked, ROLE_DRIFT_LOCK } from '@mygronext/db/testing';
import pg from 'pg';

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
  return out;
}

export type RoleKey = 'ADMIN' | 'OWNER' | 'API' | 'AUTH' | 'SYNC';
export type DbUrls = Record<RoleKey, string>;

/**
 * A database of this test file's own, `mygronext_test_<name>`, created, bootstrapped and
 * migrated if needed. Worker tests send OTP codes and alerts, which touch global counters
 * (send cap, spray breaker) and global queues (every unsent alert): they never run on the
 * shared dev database. Returns one URL per role and an admin client on the dev database that
 * holds the role-drift lock (shared) until `release()`.
 */
export async function useIsolatedDatabase(
  name: string,
): Promise<{ urls: DbUrls; release: () => Promise<void> }> {
  if (!/^[a-z0-9_]{1,30}$/.test(name)) throw new Error('bad test database name');
  const env = devEnv();
  // bootstrap() reads the role passwords from process.env
  for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
  const db = `${process.env['TEST_DB_PREFIX'] ?? 'mygronext_test_'}${name}`; // TEST_DB_PREFIX: a worktree of its own (parallel branches)
  const urls = {} as DbUrls;
  for (const role of ['ADMIN', 'OWNER', 'API', 'AUTH', 'SYNC'] as const) {
    const url = new URL(env[`DATABASE_URL_${role}`] ?? '');
    url.pathname = `/${db}`;
    urls[role] = url.toString();
  }
  const admin = new pg.Client({ connectionString: env['DATABASE_URL_ADMIN'] ?? '' });
  await admin.connect();
  await admin.query('SELECT pg_advisory_lock_shared(hashtext($1))', [ROLE_DRIFT_LOCK]);
  const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (found.rowCount === 0) {
    try {
      await admin.query(`CREATE DATABASE ${db}`);
    } catch (err) {
      // another worker created it first
      if ((err as { code?: string }).code !== '42P04') throw err;
    }
  }
  await bootstrapLocked(admin, urls.ADMIN);
  await migrate(urls.OWNER);
  return { urls, release: () => admin.end() };
}

/**
 * Log or alert text without what the logger and the database add on their own (pino's `time`
 * and `pid`, UUIDs). A "no amount and no number in the logs" check reads this, so it cannot
 * fail because a timestamp, a process id or an id happens to contain those digits.
 */
export function withoutIds(text: string): string {
  return text
    .replace(/"(time|pid)":\d+/g, '"$1":0')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'uuid');
}

/** A fresh E.164 test mobile on a valid Indian prefix, never a real subscriber in tests. */
export function testMobile(): string {
  return `+916${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
}

/** Seeds rows as portal_sync and removes them in close(). */
export class Seeder {
  readonly run = randomUUID().slice(0, 8);
  private n = 0;
  private readonly firms: string[] = [];
  private readonly persons: string[] = [];

  constructor(readonly sync: pg.Pool) {}

  async firm(o: { active?: boolean; group?: string; cardCode?: string } = {}): Promise<string> {
    const id = randomUUID();
    this.firms.push(id);
    await this.sync.query(
      `INSERT INTO core.firm (id, card_code, name, group_key, active) VALUES ($1, $2, 'Test Firm', $3, $4)`,
      [id, o.cardCode ?? `TST-${this.run}-${++this.n}`, o.group ?? 'g-test', o.active ?? true],
    );
    return id;
  }

  async person(
    o: {
      mobile?: string;
      email?: string | null;
      status?: 'active' | 'blocked';
      name?: string;
    } = {},
  ): Promise<{ id: string; mobile: string }> {
    const id = randomUUID();
    const mobile = o.mobile ?? testMobile();
    this.persons.push(id);
    await this.sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status, email) VALUES ($1, $2, $3, $4, $5)`,
      [id, mobile, o.name ?? 'Test', o.status ?? 'active', o.email ?? null],
    );
    return { id, mobile };
  }

  track(personId: string): void {
    this.persons.push(personId);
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
    await this.sync.query('DELETE FROM auth.trusted_device WHERE person_id = ANY($1)', [
      this.persons,
    ]);
    await this.sync.query(
      'DELETE FROM auth.membership WHERE person_id = ANY($1) OR firm_id = ANY($2)',
      [this.persons, this.firms],
    );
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
    await this.sync.query('DELETE FROM auth.person WHERE id = ANY($1)', [this.persons]);
    await this.sync.query('DELETE FROM core.firm WHERE id = ANY($1)', [this.firms]);
  }
}
