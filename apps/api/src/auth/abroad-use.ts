import { Inject, Injectable } from '@nestjs/common';
import { type Clock, CLOCK, Infra } from '../infra.js';
import type { SessionData } from './session.store.js';

/** One audit event per device and country per hour: a busy hour abroad is one row. */
export const ABROAD_AUDIT_EVERY_S = 3600;
/** One notice to the partner per device per 24 hours (the database enforces it too). */
export const ABROAD_ALERT_EVERY_S = 24 * 3600;

/**
 * Ruling 514 (owner 26-11-2026, "middle path"): a session started in India on a trusted device
 * keeps working outside India. This checks the device is still trusted and records each use:
 * an audit event (ids and the country code only) and a "used from outside India" notice through
 * the login-alert outbox, its worker and its caps. Redis keys are only a shortcut; the outbox
 * function holds the once-per-24-hours rule itself.
 */
@Injectable()
export class AbroadUse {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The session's device is still a trusted device of the person, used within 90 days. */
  async deviceTrusted(s: Pick<SessionData, 'personId' | 'deviceId'>): Promise<boolean> {
    const r = await this.infra.authPool.query(
      `SELECT 1 FROM auth.trusted_device
        WHERE id = $1 AND person_id = $2 AND last_used_at > now() - interval '90 days'`,
      [s.deviceId, s.personId],
    );
    return r.rowCount === 1;
  }

  /**
   * Audit, then notice. Fails closed: if a record cannot be written the request fails, and the
   * shortcut key is dropped so the next request tries again.
   */
  async record(s: SessionData, country: string, requestId: string): Promise<void> {
    await this.once(`abroad:audit:${s.deviceId}:${country}`, ABROAD_AUDIT_EVERY_S, () =>
      this.infra.authPool.query(
        `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
         VALUES ($1, $2, 'session.abroad', $3, $4)`,
        [s.personId, s.firmId, { deviceId: s.deviceId, country }, requestId],
      ),
    );
    await this.once(`abroad:alert:${s.deviceId}`, ABROAD_ALERT_EVERY_S, () =>
      this.infra.authPool.query('SELECT auth.queue_abroad_alert($1, $2, $3, $4)', [
        s.personId,
        s.deviceId,
        country,
        new Date(this.clock.now()).toISOString(),
      ]),
    );
  }

  private async once(key: string, seconds: number, write: () => Promise<unknown>): Promise<void> {
    if ((await this.infra.redis.set(key, '1', 'EX', seconds, 'NX')) !== 'OK') return;
    try {
      await write();
    } catch (err) {
      await this.infra.redis.del(key).catch(() => undefined);
      throw err;
    }
  }
}
