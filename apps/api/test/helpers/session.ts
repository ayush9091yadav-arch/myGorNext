import { createHash, randomUUID } from 'node:crypto';
import { migrate } from '@mygronext/db';
import { bootstrapLocked, ROLE_DRIFT_LOCK } from '@mygronext/db/testing';
import { DATA_START, type Role, SESSION_COOKIE } from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { PersonVersionCache } from '../../src/auth/person-version.cache.js';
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
  // The guard refuses a session whose trusted device is gone (security M2): give it a real one.
  const deviceId = s.deviceId ?? randomUUID();
  await app.get(Infra).authPool.query(
    `INSERT INTO auth.trusted_device (id, person_id, token_hash, label, ua_family)
     VALUES ($1, $2, decode(md5(random()::text), 'hex'), 'Chrome on Windows', $3)
     ON CONFLICT (id) DO NOTHING`,
    [deviceId, s.personId, transport === 'bearer' ? 'app' : 'chrome'],
  );
  // As the real login does (login.service): the guard's cached device list must learn the new device
  // now, not when the async person_changed notice or the 15 s TTL gets round to it (a flaky 401).
  app.get(PersonVersionCache).evict(s.personId);
  const sid = await app.get(SessionStore).create({
    personId: s.personId,
    firmId: s.firmId,
    role: s.role,
    kind: s.kind,
    personVersion,
    deviceId,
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

export interface SeedLedgerLine {
  seq?: number;
  postedOn: string;
  code: 'IN' | 'CN' | 'GR' | 'RCT' | 'JE' | 'PS' | 'DT' | null;
  number: string;
  narration?: string;
  debit?: string;
  credit?: string;
  balance?: string;
  cancelled?: boolean;
}

export interface SeedOpenItem {
  kind?: 'document' | 'cheque';
  code: 'IN' | 'CN' | 'GR' | 'RCT' | 'JE' | 'PS' | 'DT' | null;
  number: string;
  postedOn: string;
  dueOn?: string | null;
  amount?: string;
  open: string;
  cheque?: { number: string; bank: string | null; date: string | null };
  seq?: number;
}

/** Shared by every test file using the dev DB; the db package's roles test takes it exclusively. */
export { ROLE_DRIFT_LOCK };

const URL_KEYS = ['ADMIN', 'OWNER', 'API', 'AUTH', 'AUTH_DIRECT', 'SYNC'].map(
  (r) => `DATABASE_URL_${r}`,
);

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
  const db = `${process.env['TEST_DB_PREFIX'] ?? 'mygronext_test_'}${name}`; // TEST_DB_PREFIX: a worktree of its own (parallel branches)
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
 * bootstrap only when it is still needed, through the shared bootstrapLocked (locks and retries,
 * @mygronext/db/testing): the roles cannot log in yet (a new cluster), or this database lacks its
 * grants (a new database in a cluster that already has the roles: logging in works there, but
 * portal_owner may not create anything, so migrate would fail). migrate has its own lock.
 */
async function prepareDatabase(admin: pg.Client, env: Record<string, string>): Promise<void> {
  const probe = new pg.Client({ connectionString: env['DATABASE_URL_SYNC'] ?? '' });
  const canLogIn = await probe.connect().then(
    () => true,
    () => false,
  );
  await probe.end().catch(() => undefined);
  const ready =
    canLogIn &&
    (
      await admin.query<{ ok: boolean }>(
        `SELECT has_database_privilege('portal_owner', current_database(), 'CREATE')
            AND has_schema_privilege('portal_owner', 'public', 'CREATE') AS ok`,
      )
    ).rows[0]?.ok === true;
  if (!ready) await bootstrapLocked(admin, env['DATABASE_URL_ADMIN'] ?? '');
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

  /** The firm's card code (Seeder.firm makes a unique synthetic one). */
  async cardCode(firmId: string): Promise<string> {
    const r = await this.sync.query<{ card_code: string }>(
      'SELECT card_code FROM core.firm WHERE id = $1',
      [firmId],
    );
    return r.rows[0]?.card_code ?? '';
  }

  /** One dealer.account row (the firm is "synced"); synthetic defaults. */
  async account(
    firmId: string,
    v: {
      syncedAt: string;
      cardName?: string;
      /** Defaults to the firm's core.firm.card_code, as the sync writes it. */
      cardCode?: string;
      gstin?: string | null;
      windowStart?: string;
      opening?: string;
      sapBalance?: string;
      /** Ruling 99: the sync's ledger-to-today figure and tie (null: a row from plan 3). */
      ledgerToday?: string | null;
      osTies?: boolean | null;
    },
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.account
         (firm_id, card_code, card_name, gstin, window_start, opening, sap_balance, synced_at,
          ledger_today, os_ties)
       VALUES ($1, $8, $2, $3, $4, $5, $6, $7, $9, $10)`,
      [
        firmId,
        v.cardName ?? 'Synthetic Partner',
        v.gstin ?? null,
        v.windowStart ?? DATA_START,
        v.opening ?? '0.00',
        v.sapBalance ?? '0.00',
        v.syncedAt,
        v.cardCode ?? (await this.cardCode(firmId)),
        v.ledgerToday ?? null,
        v.osTies ?? null,
      ],
    );
  }

  /** Ledger lines; `seq` defaults to the position (1-based), balance to 0.00. */
  async ledgerLines(firmId: string, lines: readonly SeedLedgerLine[]): Promise<void> {
    let i = 0;
    for (const l of lines) {
      i++;
      await this.sync.query(
        `INSERT INTO dealer.ledger_line
           (firm_id, seq, posted_on, code, number, narration, debit, credit, balance, cancelled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          firmId,
          l.seq ?? i,
          l.postedOn,
          l.code,
          l.number,
          l.narration ?? `Synthetic ${l.number}`,
          l.debit ?? '0.00',
          l.credit ?? '0.00',
          l.balance ?? '0.00',
          l.cancelled ?? false,
        ],
      );
    }
  }

  /** Open items (documents or cheques in hand); returns their ids in order. */
  async openItems(firmId: string, items: readonly SeedOpenItem[]): Promise<string[]> {
    const ids: string[] = [];
    let i = 0;
    for (const o of items) {
      i++;
      const r = await this.sync.query<{ id: string }>(
        `INSERT INTO dealer.open_item
           (firm_id, kind, code, number, posted_on, due_on, amount, open,
            cheque_number, cheque_bank, cheque_date, seq)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          firmId,
          o.kind ?? 'document',
          o.code,
          o.number,
          o.postedOn,
          o.dueOn ?? null,
          o.amount ?? o.open,
          o.open,
          o.cheque?.number ?? null,
          o.cheque?.bank ?? null,
          o.cheque?.date ?? null,
          o.seq ?? i,
        ],
      );
      ids.push(r.rows[0]?.id ?? '');
    }
    return ids;
  }

  /** One invoice / credit note; `docEntry` defaults to a unique number. Returns its id. */
  async document(
    firmId: string,
    d: {
      code: 'IN' | 'CN' | 'GR';
      number: string;
      date: string;
      total: string;
      dueOn?: string | null;
      cancelled?: boolean;
      docEntry?: number;
      /** Dispatch facts (Ruling 93). */
      lrNumber?: string | null;
      lrDate?: string | null;
      /** Dispatch details (Ruling 345). */
      transporter?: string | null;
      ownVehicle?: boolean;
      vehicleNumber?: string | null;
      ewayBillNumber?: string | null;
      ewayBillDate?: string | null;
      /** Totals (Ruling 346). */
      totals?: {
        taxable: string;
        discount: string;
        otherCharges: string;
        cgst: string;
        sgst: string;
        igst: string;
        roundOff: string;
      };
      /** The CRD1 ship-to address name the document names (Ruling 351). */
      shipToName?: string | null;
    },
  ): Promise<string> {
    const r = await this.sync.query<{ id: string }>(
      `INSERT INTO dealer.document
         (firm_id, code, sap_type, doc_entry, number, doc_date, due_on, total, cancelled,
          lr_number, lr_date, transporter, own_vehicle, vehicle_number, eway_bill_number,
          eway_bill_date, taxable, discount, other_charges, cgst, sgst, igst, round_off,
          ship_to_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
               $19, $20, $21, $22, $23, $24) RETURNING id`,
      [
        firmId,
        d.code,
        d.code === 'IN' ? 13 : 14,
        d.docEntry ?? ++this.n,
        d.number,
        d.date,
        d.dueOn ?? null,
        d.total,
        d.cancelled ?? false,
        d.lrNumber ?? null,
        d.lrDate ?? null,
        d.transporter ?? null,
        d.ownVehicle ?? false,
        d.vehicleNumber ?? null,
        d.ewayBillNumber ?? null,
        d.ewayBillDate ?? null,
        d.totals?.taxable ?? null,
        d.totals?.discount ?? null,
        d.totals?.otherCharges ?? null,
        d.totals?.cgst ?? null,
        d.totals?.sgst ?? null,
        d.totals?.igst ?? null,
        d.totals?.roundOff ?? null,
        d.shipToName ?? null,
      ],
    );
    return r.rows[0]?.id ?? '';
  }

  /** A product line of one of the firm's documents (Ruling 346). */
  async documentLine(
    documentId: string,
    firmId: string,
    l: {
      lineNo: number;
      itemCode: string | null;
      itemName: string;
      quantity: string;
      rate: string;
      discountPct?: string;
      taxable: string;
      gstPct: string;
      gstAmount: string;
      lineTotal: string;
    },
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.document_line
         (document_id, firm_id, line_no, item_code, item_name, units, rate, discount_pct,
          taxable, gst_pct, gst_amount, line_total)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        documentId,
        firmId,
        l.lineNo,
        l.itemCode,
        l.itemName,
        l.quantity,
        l.rate,
        l.discountPct ?? '0',
        l.taxable,
        l.gstPct,
        l.gstAmount,
        l.lineTotal,
      ],
    );
  }

  /** A delivery state reported by Sales Connect (Ruling 94) for one of the firm's documents. */
  async deliveryState(
    documentId: string,
    firmId: string,
    state: 'out_for_delivery' | 'delivered',
    stateOn: string | null,
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.delivery_state (document_id, firm_id, state, state_on, synced_at)
       VALUES ($1, $2, $3, $4, now())`,
      [documentId, firmId, state, stateOn],
    );
  }

  /** A document's PDF (the composite FK binds it to the document's own firm). */
  async documentPdf(
    documentId: string,
    firmId: string,
    bytes: Buffer = Buffer.from('%PDF-1.4 synthetic'),
  ): Promise<void> {
    await this.sync.query(
      `INSERT INTO dealer.document_pdf
         (document_id, firm_id, bytes, sha256, source_key, published_at)
       VALUES ($1, $2, $3, $4, $5, now())`,
      [documentId, firmId, bytes, createHash('sha256').update(bytes).digest('hex'), 'test-key'],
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
    await q('DELETE FROM dealer.partner_issue WHERE person_id = ANY($1)', this.persons);
    // Plan 13: orders name their person without a cascade; the cart and ship-to go with them.
    for (const t of ['order_change', 'order_request', 'cart', 'ship_to'])
      await q(`DELETE FROM dealer.${t} WHERE firm_id = ANY($1)`, this.firms);
    await q('DELETE FROM dealer.order_change WHERE person_id = ANY($1)', this.persons);
    await q('DELETE FROM dealer.order_request WHERE person_id = ANY($1)', this.persons);
    await q('DELETE FROM auth.person WHERE id = ANY($1)', this.persons);
    await q('DELETE FROM dealer.credit_snapshot WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.notify_message WHERE firm_id = ANY($1)', this.firms);
    for (const t of [
      'notification_read',
      'notification',
      'notify_pref',
      'delivery_state',
      'document_pdf',
      'document_line',
      'document',
      'open_item',
      'ledger_line',
      'account',
      'bought_item',
      'price_view',
      'partner_issue',
      'team_contact',
    ])
      await q(`DELETE FROM dealer.${t} WHERE firm_id = ANY($1)`, this.firms);
    await q('DELETE FROM core.account_sync_state WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.notify_seen WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.notify_firm_state WHERE firm_id = ANY($1)', this.firms);
    await q('DELETE FROM core.firm WHERE id = ANY($1)', this.firms);
    await Promise.all([this.sync.end(), this.admin.end()]);
  }
}

/**
 * Forgets every per-session search budget (the 30 a minute of finding M3), for a test that runs
 * far more searches than a person would in a minute.
 */
export async function clearSearchBuckets(app: NestFastifyApplication): Promise<void> {
  const redis = app.get(Infra).redis;
  for (const prefix of ['rate:sess:search:', 'rate:sess:suggest:']) {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length > 0) await redis.del(...keys);
  }
}
