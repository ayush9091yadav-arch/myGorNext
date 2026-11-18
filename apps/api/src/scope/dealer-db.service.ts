import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { SessionData } from '../auth/session.store.js';
import { Infra } from '../infra.js';

/** What a scoped callback may do: run queries inside the firm-scoped transaction. */
export type DealerTx = Pick<pg.PoolClient, 'query'>;

/**
 * Every dealer-data read goes through here: one portal_api transaction with the RLS key
 * app.dealer_id set transaction-locally from the session (never from the request).
 */
@Injectable()
export class DealerDb {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async run<T>(s: SessionData, fn: (tx: DealerTx) => Promise<T>): Promise<T> {
    const client = await this.infra.apiPool.connect();
    let out: T;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.dealer_id', $1, true)`, [s.firmId]);
      out = await fn(client);
      await client.query('COMMIT');
    } catch (err) {
      // A client that cannot roll back may still hold the key: destroy it, never reuse it.
      const destroy = await client.query('ROLLBACK').then(
        () => false,
        () => true,
      );
      client.release(destroy);
      throw err;
    }
    client.release();
    return out;
  }
}
