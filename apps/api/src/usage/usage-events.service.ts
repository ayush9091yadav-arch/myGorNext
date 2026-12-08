import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  usagePropsOk,
  type UsageEventKind,
  type UsageSubjectType,
  USAGE_MAX_AGE_SEC,
} from '@mygronext/shared';
import pg from 'pg';
import type { Logger } from 'pino';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { type Clock, CLOCK, CONFIG, LOGGER } from '../infra.js';

/** One event as a route hands it over (the session gives firm, person, device and client). */
export interface UsageEventInput {
  kind: UsageEventKind;
  subject?: { type: UsageSubjectType; id: string };
  props?: Record<string, unknown>;
  /** Seconds the event waited on the phone before it was sent (client events). */
  queuedSec?: number;
  /**
   * The same key (with the person) again within USAGE_ONCE_MS is not recorded again: a search
   * screen read again (back from a product, a filter changed) is still one search.
   */
  onceKey?: string;
}

/** A row ready for the batch insert. */
export interface UsageRow {
  occurredAt: Date;
  /** Null for a brand login (owner 08-12-2026: no store); `audience` is then 'brand'. */
  firmId: string | null;
  audience: 'store' | 'brand';
  personId: string;
  deviceId: string | null;
  client: 'web' | 'app';
  kind: UsageEventKind;
  subjectType: UsageSubjectType | null;
  subjectId: string | null;
  props: Record<string, unknown>;
  requestId: string | null;
}

/** Events waiting in memory at most; past it new ones are dropped (and counted). */
export const USAGE_BUFFER_MAX = 2000;
/** Rows per INSERT. */
export const USAGE_INSERT_BATCH = 200;
/** How long an event waits before the next write (ms). */
export const USAGE_FLUSH_MS = 1000;
/** See UsageEventInput.onceKey. */
export const USAGE_ONCE_MS = 5 * 60_000;
const ONCE_MAX = 5000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;
const SUBJECT_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Usage events writer (Ruling 398). record() never waits and never throws: the event goes to a
 * small in-memory queue and a timer writes it in batches with one INSERT, on its own
 * one-connection pool (portal_api: INSERT only) with a 2-second statement timeout, so a slow
 * or absent database never holds a user's request or takes a connection a request needs. A
 * full queue drops new events; a failed write drops its batch; both are counted (`stats`) and
 * logged with counts only. Nothing of the event (no search words) is ever logged.
 */
@Injectable()
export class UsageEvents implements OnModuleDestroy {
  readonly stats = { recorded: 0, written: 0, dropped: 0, invalid: 0 };
  private buf: UsageRow[] = [];
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> | null = null;
  private pool: pg.Pool | null = null;
  private lastDropLog = 0;
  private once = new Map<string, number>();
  /** The batch write; tests replace it to play a slow or failing database. */
  insert: (rows: UsageRow[]) => Promise<void> = (rows) => this.insertRows(rows);

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Queue one event for the session's person, firm and device. Never throws, never waits. */
  record(s: SessionData, requestId: string | null, e: UsageEventInput): void {
    try {
      const props = e.props ?? {};
      if (!usagePropsOk(e.kind, props)) {
        this.stats.invalid += 1;
        return;
      }
      if (e.subject !== undefined && !SUBJECT_ID.test(e.subject.id)) {
        this.stats.invalid += 1;
        return;
      }
      if (e.onceKey !== undefined) {
        const key = `${s.personId}|${s.firmId}|${e.kind}|${e.onceKey}`;
        const now = this.clock.now();
        const at = this.once.get(key);
        if (at !== undefined && now - at < USAGE_ONCE_MS) return;
        this.once.delete(key);
        this.once.set(key, now);
        if (this.once.size > ONCE_MAX) {
          const oldest = this.once.keys().next().value;
          if (oldest !== undefined) this.once.delete(oldest);
        }
      }
      if (this.buf.length >= USAGE_BUFFER_MAX) {
        this.drop(1, 'queue full');
        return;
      }
      const ago = Math.min(USAGE_MAX_AGE_SEC, Math.max(0, Math.floor(e.queuedSec ?? 0)));
      this.buf.push({
        occurredAt: new Date(this.clock.now() - ago * 1000),
        firmId: s.brands !== undefined ? null : s.firmId,
        audience: s.brands !== undefined ? 'brand' : 'store',
        personId: s.personId,
        deviceId: UUID.test(s.deviceId) ? s.deviceId : null,
        client: s.transport === 'bearer' ? 'app' : 'web',
        kind: e.kind,
        subjectType: e.subject?.type ?? null,
        subjectId: e.subject?.id ?? null,
        props,
        requestId: requestId !== null && REQUEST_ID.test(requestId) ? requestId : null,
      });
      this.stats.recorded += 1;
      this.timer ??= setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, USAGE_FLUSH_MS);
      this.timer.unref?.();
    } catch {
      this.stats.invalid += 1;
    }
  }

  /**
   * Write what waits (the timer; tests; shutdown). One writer at a time: a call while it runs
   * gets the running one, which also takes what was queued meanwhile.
   */
  flush(): Promise<void> {
    if (this.writing) return this.writing;
    if (this.buf.length === 0) return Promise.resolve();
    const run = (async () => {
      // One tick first, so `writing` is set before the loop can finish.
      await Promise.resolve();
      while (this.buf.length > 0) {
        const batch = this.buf.splice(0, USAGE_INSERT_BATCH);
        try {
          await this.insert(batch);
          this.stats.written += batch.length;
        } catch (err) {
          this.drop(batch.length, 'write failed', err);
        }
      }
    })();
    this.writing = run.finally(() => {
      if (this.writing === guarded) this.writing = null;
    });
    const guarded = this.writing;
    return guarded;
  }

  /** Events waiting in memory. */
  queued(): number {
    return this.buf.length;
  }

  private drop(n: number, why: string, err?: unknown): void {
    this.stats.dropped += n;
    const now = this.clock.now();
    if (now - this.lastDropLog < 60_000) return;
    this.lastDropLog = now;
    this.log.warn(
      {
        usageDropped: this.stats.dropped,
        why,
        reason: err instanceof Error ? err.constructor.name : undefined,
      },
      'usage events dropped',
    );
  }

  private async insertRows(rows: UsageRow[]): Promise<void> {
    this.pool ??= this.makePool();
    const c = await this.pool.connect();
    let ok = false;
    try {
      // The 2 s limit per transaction, not as a startup parameter: PgBouncer (transaction
      // pooling, docs/connection-pooler.md) refuses unknown startup parameters.
      await c.query('BEGIN');
      await c.query(`SET LOCAL statement_timeout = '2s'`);
      await c.query(
        `INSERT INTO analytics.event (occurred_at, firm_id, person_id, device_id, client, kind,
         subject_type, subject_id, props, request_id, audience)
       SELECT * FROM unnest($1::timestamptz[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[],
         $6::text[], $7::text[], $8::text[], $9::jsonb[], $10::text[], $11::text[])`,
        [
          rows.map((r) => r.occurredAt),
          rows.map((r) => r.firmId),
          rows.map((r) => r.personId),
          rows.map((r) => r.deviceId),
          rows.map((r) => r.client),
          rows.map((r) => r.kind),
          rows.map((r) => r.subjectType),
          rows.map((r) => r.subjectId),
          rows.map((r) => JSON.stringify(r.props)),
          rows.map((r) => r.requestId),
          rows.map((r) => r.audience),
        ],
      );
      await c.query('COMMIT');
      ok = true;
    } finally {
      if (!ok) await c.query('ROLLBACK').catch(() => undefined);
      c.release(!ok);
    }
  }

  private makePool(): pg.Pool {
    const p = new pg.Pool({
      connectionString: this.cfg.databaseUrlApi,
      max: 1,
      connectionTimeoutMillis: 1000,
      idleTimeoutMillis: 30_000,
    });
    p.on('error', (err) => this.log.warn({ reason: err.constructor.name }, 'usage pool error'));
    return p;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Best effort: what waits is written if the database answers within 3 seconds.
    await Promise.race([this.flush(), new Promise((r) => setTimeout(r, 3000).unref())]);
    await this.pool?.end().catch(() => undefined);
  }
}
