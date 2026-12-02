import type { PushSubscriptionBody } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Infra } from '../infra.js';

/**
 * Push subscriptions (Rulings 311, 313) through the auth pool, which may write a token and never
 * read one back. Every statement names the person and the device of the session; the composite
 * key ties the row to the trusted device, so a removed or evicted device loses it at once.
 */
@Injectable()
export class PushRepo {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async hasDevice(personId: string, deviceId: string): Promise<boolean> {
    const r = await this.infra.authPool.query(
      'SELECT 1 FROM auth.push_subscription WHERE person_id = $1 AND device_id = $2',
      [personId, deviceId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /** In one transaction: delete the device's row and any row with this hash, then insert. */
  async put(
    personId: string,
    deviceId: string,
    b: PushSubscriptionBody,
    hash: Buffer,
  ): Promise<void> {
    await this.tx(async (c) => {
      const gone = await c.query<{ person_id: string }>(
        `DELETE FROM auth.push_subscription
          WHERE (person_id = $1 AND device_id = $2) OR token_hash = $3
          RETURNING person_id`,
        [personId, deviceId, hash],
      );
      await this.rebound(c, gone.rows, personId);
      await this.insert(c, personId, deviceId, b, hash);
    });
  }

  /**
   * Ruling 313. Never inserts a row for a device without one. `hash` null means the device holds
   * no subscription: its row goes. Otherwise rows of other devices with this hash go, and this
   * device's row is replaced when it holds another hash. True when the device has the row now.
   */
  async sync(
    personId: string,
    deviceId: string,
    b: PushSubscriptionBody | null,
    hash: Buffer | null,
  ): Promise<boolean> {
    if (b === null || hash === null) {
      await this.removeDevice(personId, deviceId);
      return false;
    }
    return this.tx(async (c) => {
      const gone = await c.query<{ person_id: string }>(
        'DELETE FROM auth.push_subscription WHERE token_hash = $1 AND device_id <> $2 RETURNING person_id',
        [hash, deviceId],
      );
      await this.rebound(c, gone.rows, personId);
      const r = await c.query<{ token_hash: Buffer }>(
        `SELECT token_hash FROM auth.push_subscription
          WHERE person_id = $1 AND device_id = $2`,
        [personId, deviceId],
      );
      const row = r.rows[0];
      if (row === undefined) return false;
      if (row.token_hash.equals(hash)) return true;
      await c.query('DELETE FROM auth.push_subscription WHERE person_id = $1 AND device_id = $2', [
        personId,
        deviceId,
      ]);
      await this.insert(c, personId, deviceId, b, hash);
      return true;
    });
  }

  async removeDevice(personId: string, deviceId: string): Promise<boolean> {
    const r = await this.infra.authPool.query(
      'DELETE FROM auth.push_subscription WHERE person_id = $1 AND device_id = $2',
      [personId, deviceId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async removePerson(personId: string): Promise<number> {
    const r = await this.infra.authPool.query(
      'DELETE FROM auth.push_subscription WHERE person_id = $1',
      [personId],
    );
    return r.rowCount ?? 0;
  }

  /**
   * Security review 30-11: a token that leaves another person (a shared phone or PC, or someone
   * holding a copied token) raises push_token_rebound with the two person ids only; the database
   * keeps one per pair a day and 5 an hour in all (migration 071), so flips cannot flood alerts.
   */
  private async rebound(c: pg.PoolClient, gone: { person_id: string }[], personId: string) {
    for (const from of new Set(gone.map((g) => g.person_id))) {
      if (from === personId) continue;
      await c.query('SELECT auth.raise_push_token_rebound($1, $2)', [from, personId]);
    }
  }

  private async insert(
    c: pg.PoolClient,
    personId: string,
    deviceId: string,
    b: PushSubscriptionBody,
    hash: Buffer,
  ): Promise<void> {
    const web = b.platform === 'web';
    await c.query(
      `INSERT INTO auth.push_subscription
         (person_id, device_id, platform, token_hash, device_token, endpoint, p256dh, auth_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        personId,
        deviceId,
        b.platform,
        hash,
        web ? null : b.token,
        web ? b.endpoint : null,
        web ? b.keys.p256dh : null,
        web ? b.keys.auth : null,
      ],
    );
  }

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.infra.authPool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}
