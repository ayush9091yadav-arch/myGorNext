import { createHash, randomUUID } from 'node:crypto';
import { bootstrap, migrate } from '@mygronext/db';
import { type Role, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { type SessionKind, SessionStore } from '../../src/auth/session.store.js';
import { Infra } from '../../src/infra.js';
import { devEnv } from '../helpers.js';

/** Creates a session directly (the real OTP login arrives in plan 2) and returns the Cookie header. */
export async function loginAs(
  app: NestFastifyApplication,
  s: { personId: string; firmId: string; role: Role; kind: SessionKind },
): Promise<string> {
  const { rows } = await app
    .get(Infra)
    .authPool.query<{ version: number }>('SELECT version FROM auth.person WHERE id = $1', [
      s.personId,
    ]);
  const personVersion = rows[0]?.version ?? 1;
  const sid = await app.get(SessionStore).create({ ...s, personVersion });
  return `${SESSION_COOKIE}=${sid}`;
}

export const sidOf = (cookie: string): string => cookie.slice(SESSION_COOKIE.length + 1);
export const redisKeyOf = (cookie: string): string =>
  `sess:${createHash('sha256').update(sidOf(cookie)).digest('hex')}`;

/** Shared by every test file using the dev DB; the db package's role-drift test takes it exclusively. */
export const ROLE_DRIFT_LOCK = 'mygronext_role_drift';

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
  if (!ready) {
    await admin.query('SELECT pg_advisory_lock(hashtext($1))', ['mygronext_test_bootstrap']);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await bootstrap(env['DATABASE_URL_ADMIN'] ?? '');
          break;
        } catch (err) {
          if (attempt >= 5) throw err;
          await new Promise((r) => setTimeout(r, 100 * attempt));
        }
      }
    } finally {
      await admin.query('SELECT pg_advisory_unlock(hashtext($1))', ['mygronext_test_bootstrap']);
    }
  }
  await migrate(env['DATABASE_URL_OWNER'] ?? '');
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

  async person(status: 'active' | 'blocked' = 'active'): Promise<string> {
    const id = randomUUID();
    this.persons.push(id);
    await this.sync.query(
      `INSERT INTO auth.person (id, mobile, display_name, status) VALUES ($1, $2, 'Test', $3)`,
      [id, `+9100${this.run}${String(++this.n).padStart(3, '0')}`, status],
    );
    return id;
  }

  async membership(personId: string, firmId: string, role: Role, status = 'active'): Promise<void> {
    await this.sync.query(
      `INSERT INTO auth.membership (person_id, firm_id, role, status) VALUES ($1, $2, $3, $4)`,
      [personId, firmId, role, status],
    );
  }

  async snapshot(
    firmId: string,
    v: { creditLimit: string; outstanding: string; overdue: string; syncedAt: string },
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.credit_snapshot (firm_id, credit_limit, outstanding, overdue, synced_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [firmId, v.creditLimit, v.outstanding, v.overdue, v.syncedAt],
    );
  }

  async close(): Promise<void> {
    const q = (sql: string, ids: string[]) => this.sync.query(sql, [ids]);
    await q('DELETE FROM auth.membership WHERE person_id = ANY($1)', this.persons);
    await q('DELETE FROM auth.membership WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM auth.person WHERE id = ANY($1)', this.persons);
    await q('DELETE FROM dealer.credit_snapshot WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.firm WHERE id = ANY($1)', this.firms);
    await Promise.all([this.sync.end(), this.admin.end()]);
  }
}
