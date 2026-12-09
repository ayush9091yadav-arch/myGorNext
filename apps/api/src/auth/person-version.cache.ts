import { istToday, type Role } from '@mygronext/shared';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import type { Logger } from 'pino';
import { type Clock, CLOCK, Infra, LOGGER } from '../infra.js';

/** ok; revoke_session = this session only; revoke_person = every session of the person. */
export type AccessVerdict = 'ok' | 'revoke_session' | 'revoke_person';

/**
 * Review 09-12 L2: why a session was ended, when the reason is one the person should be told
 * (the 401's code): their role in the store changed, or their access was stopped (the store, or
 * the person, blocked; removed from the store). Anything else: plain `unauthenticated`.
 */
export type RevokeReason = 'role_changed' | 'store_blocked';

interface MembershipRow {
  role: string;
  active: boolean; // membership active AND firm active
}
interface Entry {
  loadedAt: number;
  person: {
    active: boolean;
    /** auth.person.status ('active', 'blocked', ...). */
    status: string;
    /** Account deleted (migration 076): blocked, but never told "access stopped". */
    erased: boolean;
    version: number;
    /** Migration 095: 'store' or 'brand'. */
    kind: string;
    /** A brand login's last day (IST, YYYY-MM-DD) or null. */
    validUntil: string | null;
    /** A brand login's brand codes, sorted. */
    brands: string[];
  } | null;
  firms: Map<string, MembershipRow>;
  /** The person's trusted devices (security M2): a session on any other device is dead. */
  devices: Set<string>;
}
interface Row {
  status: string;
  erased: boolean;
  version: number;
  kind: string;
  valid_until: string | null;
  brands: string[] | null;
  firm_id: string | null;
  role: string | null;
  membership_status: string | null;
  firm_active: boolean | null;
}

const CHANNEL = 'person_changed';
const MAX_ENTRIES = 10_000;
const BACKOFF_MIN_MS = 100;
const BACKOFF_MAX_MS = 5_000;

/**
 * Per-person access facts (status, version, memberships, firm active), cached ≤ 15 s.
 * A dedicated direct connection (Infra.listenPool, never PgBouncer) LISTENs on person_changed
 * and evicts at once. If that connection fails, the whole cache is cleared and it reconnects
 * with backoff; the TTL still caps staleness while it is down.
 */
@Injectable()
export class PersonVersionCache implements OnModuleInit, OnModuleDestroy {
  static readonly TTL_MS = 15_000;

  private readonly entries = new Map<string, Entry>();
  /** Bumped on every eviction: a load that raced with one is used but not cached. */
  private generation = 0;
  private listener: { client: pg.PoolClient; pid: number } | null = null;
  private stopped = false;
  private retry: NodeJS.Timeout | null = null;
  private backoff = BACKOFF_MIN_MS;

  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.listen();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stopListening();
  }

  async verdict(
    personId: string,
    firmId: string,
    version: number,
    role: Role,
    deviceId: string,
    brands?: readonly string[],
  ): Promise<AccessVerdict> {
    const e = await this.entry(personId);
    if (e.person === null || !e.person.active) return 'revoke_person';
    if (e.person.version !== version) return 'revoke_session';
    // Security M2: a removed or evicted device ends its sessions even if the Redis step was lost.
    if (!e.devices.has(deviceId)) return 'revoke_session';
    // Owner 08-12-2026: a brand login lives while the person is a brand person, within the last
    // day (IST), with the same brands; a store session of a brand person never passes.
    if ((e.person.kind === 'brand') !== (brands !== undefined)) return 'revoke_person';
    if (brands !== undefined) {
      const today = istToday(new Date(this.clock.now()));
      if (e.person.validUntil !== null && today > e.person.validUntil) return 'revoke_person';
      return [...brands].sort().join('\n') === e.person.brands.join('\n') ? 'ok' : 'revoke_session';
    }
    const m = e.firms.get(firmId);
    if (m === undefined || !m.active || m.role !== role) return 'revoke_session';
    return 'ok';
  }

  /**
   * Review 09-12 L2: after a verdict other than `ok`, the reason to tell the person, from the same
   * (cached) facts. Only a store session (never a brand login) gets one; a deleted person, a
   * changed device or mobile number keep the plain code.
   */
  async revokeReason(
    personId: string,
    firmId: string,
    role: Role,
    brands?: readonly string[],
  ): Promise<RevokeReason | null> {
    if (brands !== undefined) return null;
    const e = await this.entry(personId);
    if (e.person === null || e.person.erased) return null;
    if (e.person.status === 'blocked') return 'store_blocked';
    const m = e.firms.get(firmId);
    if (m === undefined) return null;
    if (!m.active) return 'store_blocked';
    return m.role !== role ? 'role_changed' : null;
  }

  async check(
    personId: string,
    firmId: string,
    version: number,
    role: Role,
    deviceId: string,
    brands?: readonly string[],
  ): Promise<boolean> {
    return (await this.verdict(personId, firmId, version, role, deviceId, brands)) === 'ok';
  }

  /** Stops LISTEN for good (shutdown; tests simulating a lost notification). */
  async stopListening(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const l = this.listener;
    this.listener = null;
    // Destroy rather than return to the pool: the connection is still LISTENing.
    l?.client.release(true);
  }

  size(): number {
    return this.entries.size;
  }

  isListening(): boolean {
    return this.listener !== null;
  }

  listenerPid(): number | null {
    return this.listener?.pid ?? null;
  }

  /** Drops one person at once; login calls it after reading person and memberships fresh. */
  evict(personId: string): void {
    this.generation++;
    this.entries.delete(personId);
  }

  private clear(): void {
    this.generation++;
    this.entries.clear();
  }

  private async entry(personId: string): Promise<Entry> {
    const now = this.clock.now();
    const hit = this.entries.get(personId);
    if (hit && now - hit.loadedAt < PersonVersionCache.TTL_MS) return hit;
    const gen = this.generation;
    const e = await this.load(personId, now);
    if (gen === this.generation) {
      if (this.entries.size >= MAX_ENTRIES) this.sweep(now);
      this.entries.set(personId, e);
    }
    return e;
  }

  private sweep(now: number): void {
    for (const [k, v] of this.entries)
      if (now - v.loadedAt >= PersonVersionCache.TTL_MS) this.entries.delete(k);
    if (this.entries.size >= MAX_ENTRIES) this.entries.clear();
  }

  private async load(personId: string, now: number): Promise<Entry> {
    const { rows } = await this.infra.authPool.query<Row>(
      `SELECT p.status, p.erased_at IS NOT NULL AS erased, p.version, p.kind, to_char(p.valid_until, 'YYYY-MM-DD') AS valid_until,
              (SELECT array_agg(s.brand_code ORDER BY s.brand_code COLLATE "C")
                 FROM auth.brand_scope s WHERE s.person_id = p.id) AS brands,
              m.firm_id, m.role, m.status AS membership_status, f.active AS firm_active
         FROM auth.person p
         LEFT JOIN auth.membership m ON m.person_id = p.id
         LEFT JOIN core.firm f ON f.id = m.firm_id
        WHERE p.id = $1`,
      [personId],
    );
    const dev = await this.infra.authPool.query<{ id: string }>(
      'SELECT id FROM auth.trusted_device WHERE person_id = $1',
      [personId],
    );
    const first = rows[0];
    const firms = new Map<string, MembershipRow>();
    for (const r of rows) {
      if (r.firm_id === null || r.role === null) continue;
      firms.set(r.firm_id, {
        role: r.role,
        active: r.membership_status === 'active' && r.firm_active === true,
      });
    }
    return {
      loadedAt: now,
      person: first
        ? {
            active: first.status === 'active',
            status: first.status,
            erased: first.erased,
            version: first.version,
            kind: first.kind,
            validUntil: first.valid_until,
            brands: first.brands ?? [],
          }
        : null,
      firms,
      devices: new Set(dev.rows.map((d) => d.id)),
    };
  }

  private async listen(): Promise<void> {
    if (this.stopped) return;
    let client: pg.PoolClient | undefined;
    let lost = false;
    const onLost = (err?: Error) => {
      // stopped: the client was destroyed on purpose (its 'end' event lands here too).
      if (lost || this.stopped || client === undefined) return;
      lost = true;
      const wasActive = this.listener?.client === client;
      if (wasActive) this.listener = null;
      this.clear();
      this.log.warn({ err }, 'revocation listener lost; cache cleared, reconnecting');
      client.release(true);
      if (wasActive) this.scheduleListen();
    };
    try {
      // Direct to Postgres: a LISTEN through PgBouncer's transaction pooling would be lost.
      client = await this.infra.listenPool.connect();
      client.on('notification', (msg: pg.Notification) => {
        if (msg.channel === CHANNEL && msg.payload) this.evict(msg.payload);
      });
      client.on('error', onLost);
      client.on('end', () => onLost());
      await client.query(`LISTEN ${CHANNEL}`);
      const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      if (this.stopped || lost) {
        if (!lost) client.release(true);
        if (!this.stopped) this.scheduleListen();
        return;
      }
      this.listener = { client, pid: rows[0]?.pid ?? -1 };
      this.backoff = BACKOFF_MIN_MS;
      // Anything that changed while not listening was missed.
      this.clear();
    } catch (err) {
      this.log.warn({ err }, 'revocation listener could not connect; retrying');
      if (client !== undefined && !lost) {
        lost = true;
        client.release(true);
      }
      this.clear();
      this.scheduleListen();
    }
  }

  private scheduleListen(): void {
    if (this.stopped || this.retry) return;
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.listen();
    }, wait);
    this.retry.unref();
  }
}
