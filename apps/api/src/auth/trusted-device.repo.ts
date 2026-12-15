import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { NEW_LOGIN_ALERT_HOURS } from '@mygronext/shared';
import { Infra } from '../infra.js';
import type { Queryable } from './identity.repo.js';

/** At most this many trusted devices per person; a new one drops the least recently used. */
export const MAX_TRUSTED_DEVICES = 3;
/** Ruling 562 (owner 15-12-2026): the store reviewer / demo number keeps up to 20 phones. */
export const REVIEW_MAX_TRUSTED_DEVICES = 20;

export interface TrustedDeviceRow {
  id: string;
  label: string;
  city: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  acknowledgedAt: Date | null;
  /** Ruling 433 (review point 61): signed in through the phone app (ua_family 'app'). */
  app?: boolean;
}

/** 32 random bytes in base64url, unpadded: the only accepted device-token shape. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** sha256 of a well-formed device token (the only form the DB holds), else null. */
export function deviceTokenHash(token: string | undefined | null): Buffer | null {
  if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) return null;
  return createHash('sha256').update(token).digest();
}

/**
 * auth.trusted_device through portal_auth (SELECT, INSERT, DELETE, UPDATE of last_used_at and
 * acknowledged_at). Every query is scoped to the person, except touch by the device id the
 * caller already resolved.
 */
@Injectable()
export class TrustedDeviceRepo {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  private db(tx?: Queryable): Queryable {
    return tx ?? this.infra.authPool;
  }

  /** The bound browser family (`app` for the app) of the device behind a token hash, or null. */
  async familyOf(tokenHash: Buffer): Promise<string | null> {
    const r = await this.db().query<{ ua_family: string }>(
      'SELECT ua_family FROM auth.trusted_device WHERE token_hash = $1',
      [tokenHash],
    );
    return r.rows[0]?.ua_family ?? null;
  }

  /** The person's device behind this token hash, if used within 90 days. */
  async findByToken(personId: string, tokenHash: Buffer, tx?: Queryable): Promise<string | null> {
    const r = await this.db(tx).query<{ id: string }>(
      `SELECT id FROM auth.trusted_device
        WHERE person_id = $1 AND token_hash = $2 AND last_used_at > now() - interval '90 days'`,
      [personId, tokenHash],
    );
    return r.rows[0]?.id ?? null;
  }

  /**
   * Adds a device and keeps at most `max` (3; 20 for the demo number, Ruling 562): the least
   * recently used ones beyond that are deleted
   * and returned, so the caller can end their sessions. Run it inside the caller's
   * transaction; the per-person advisory lock serialises two logins of the same person.
   */
  async enrol(
    personId: string,
    label: string,
    uaFamily: string,
    city: string | null,
    tx: Queryable,
    max: number = MAX_TRUSTED_DEVICES,
  ): Promise<{ id: string; token: string; evicted: string[] }> {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('mygronext.device:' || $1))`, [personId]);
    const token = randomBytes(32).toString('base64url');
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO auth.trusted_device (person_id, token_hash, label, ua_family, city)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [personId, deviceTokenHash(token), label, uaFamily, city],
    );
    const id = ins.rows[0]?.id;
    if (id === undefined) throw new Error('trusted device insert returned no row');
    const del = await tx.query<{ id: string }>(
      `DELETE FROM auth.trusted_device
        WHERE id IN (SELECT d.id FROM auth.trusted_device d
                      WHERE d.person_id = $1 AND d.id <> $2
                      ORDER BY d.last_used_at DESC, d.created_at DESC
                      OFFSET $3)
        RETURNING id`,
      [personId, id, max - 1],
    );
    return { id, token, evicted: del.rows.map((r) => r.id) };
  }

  /** Marks the device used now; false if it is gone. */
  async touch(id: string, tx?: Queryable): Promise<boolean> {
    const r = await this.db(tx).query(
      'UPDATE auth.trusted_device SET last_used_at = now() WHERE id = $1',
      [id],
    );
    return r.rowCount === 1;
  }

  async list(personId: string): Promise<TrustedDeviceRow[]> {
    const r = await this.db().query<{
      id: string;
      label: string;
      city: string | null;
      created_at: Date;
      last_used_at: Date;
      acknowledged_at: Date | null;
      ua_family: string;
    }>(
      `SELECT id, label, city, created_at, last_used_at, acknowledged_at, ua_family
         FROM auth.trusted_device WHERE person_id = $1
        ORDER BY last_used_at DESC, created_at DESC`,
      [personId],
    );
    return r.rows.map((d) => ({
      id: d.id,
      label: d.label,
      city: d.city,
      createdAt: d.created_at,
      lastUsedAt: d.last_used_at,
      acknowledgedAt: d.acknowledged_at,
      app: d.ua_family === 'app',
    }));
  }

  /**
   * The "New login on <device>" banner (security design §2A step 7): the newest of the
   * person's other devices enrolled after the current one, in the last NEW_LOGIN_ALERT_HOURS (24 h, owner 11-12-2026), not yet
   * acknowledged. The newer device itself is never told about an older one.
   */
  async newestUnacknowledged(
    personId: string,
    currentDeviceId: string,
  ): Promise<{ id: string; label: string; createdAt: Date } | null> {
    const r = await this.db().query<{ id: string; label: string; created_at: Date }>(
      `SELECT d.id, d.label, d.created_at
         FROM auth.trusted_device d
        WHERE d.person_id = $1 AND d.id <> $2
          AND d.acknowledged_at IS NULL AND d.banner_seen_at IS NULL
          AND d.created_at > now() - make_interval(hours => $3)
          AND d.created_at > (SELECT c.created_at FROM auth.trusted_device c
                               WHERE c.id = $2 AND c.person_id = $1)
        ORDER BY d.created_at DESC
        LIMIT 1`,
      [personId, currentDeviceId, NEW_LOGIN_ALERT_HOURS],
    );
    const row = r.rows[0];
    return row === undefined ? null : { id: row.id, label: row.label, createdAt: row.created_at };
  }

  /** Deletes the person's device; false if it is not theirs (or gone). */
  async remove(personId: string, id: string, tx?: Queryable): Promise<boolean> {
    const r = await this.db(tx).query(
      'DELETE FROM auth.trusted_device WHERE person_id = $1 AND id = $2',
      [personId, id],
    );
    return r.rowCount === 1;
  }

  /**
   * Stamps acknowledged_at once (the "New login on ..." banner). Only a device enrolled
   * before the acked one may ack it (the banner's own rule), so a new device can never
   * silence the banner about itself. False if not theirs or not allowed.
   */
  async acknowledge(personId: string, id: string, currentDeviceId: string): Promise<boolean> {
    const r = await this.db().query(
      `UPDATE auth.trusted_device d SET acknowledged_at = coalesce(d.acknowledged_at, now())
        WHERE d.person_id = $1 AND d.id = $2 AND d.id <> $3
          AND d.created_at > (SELECT c.created_at FROM auth.trusted_device c
                               WHERE c.id = $3 AND c.person_id = $1)`,
      [personId, id, currentDeviceId],
    );
    return r.rowCount === 1;
  }

  /**
   * Ruling 555: the notice was shown (about 8 s) and went away by itself. Stamps banner_seen_at once,
   * under the same rule as `acknowledge`. The device stays in the list; acknowledged_at is untouched.
   */
  async markSeen(personId: string, id: string, currentDeviceId: string): Promise<boolean> {
    const r = await this.db().query(
      `UPDATE auth.trusted_device d SET banner_seen_at = coalesce(d.banner_seen_at, now())
        WHERE d.person_id = $1 AND d.id = $2 AND d.id <> $3
          AND d.created_at > (SELECT c.created_at FROM auth.trusted_device c
                               WHERE c.id = $3 AND c.person_id = $1)`,
      [personId, id, currentDeviceId],
    );
    return r.rowCount === 1;
  }
}
