import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import type { SessionData } from '../auth/session.store.js';
import { Infra } from '../infra.js';

/** What a scoped callback may do: run queries inside the firm-scoped transaction. */
export type DealerTx = Pick<pg.PoolClient, 'query'>;

export interface DealerRunOptions {
  /**
   * One consistent snapshot for every query of the callback (REPEATABLE READ READ ONLY), so a
   * sync committing mid-request cannot mix two runs' rows in one response. Default: READ COMMITTED.
   */
  snapshot?: boolean;
}

/**
 * Every dealer-data read goes through here: one portal_api transaction with the RLS key
 * app.dealer_id set transaction-locally from the session (never from the request).
 */
@Injectable()
export class DealerDb {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async run<T>(
    s: SessionData,
    fn: (tx: DealerTx) => Promise<T>,
    opts: DealerRunOptions = {},
  ): Promise<T> {
    const client = await this.infra.apiPool.connect();
    let out: T;
    try {
      await client.query(
        opts.snapshot === true ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
      );
      // Owner 08-12-2026: a brand login has no store, so its key stays empty: every per-store
      // table answers no rows and catalogue.store_line_ids() no store-targeted offer line.
      await client.query(`SELECT set_config('app.dealer_id', $1, true)`, [
        s.brands !== undefined ? '' : s.firmId,
      ]);
      out = await fn(client);
      // Behind PgBouncer (transaction pooling) the next transaction on this server connection
      // may be another firm's request, and the check after COMMIT below may reach a different
      // server connection. So the key is cleared session-wide here, inside this same
      // transaction: even a callback that set it session-level (SET, set_config(..., false))
      // leaves an empty key behind once this commits. A rollback undoes the callback's SET too.
      await client.query(`SELECT set_config('app.dealer_id', '', false)`);
      await client.query('COMMIT');
    } catch (err) {
      const ok = await client.query('ROLLBACK').then(
        () => true,
        () => false,
      );
      client.release(!(ok && (await keyCleared(client))));
      throw err;
    }
    client.release(!(await keyCleared(client)));
    return out;
  }
}

/**
 * True when the connection carries no RLS key after the transaction. A callback that set it
 * session-level (SET, or set_config(..., false)) would leak it to the next borrower: such a
 * client, or one that cannot answer, is destroyed instead of returned to the pool. (Defence in
 * depth for a direct pool; behind PgBouncer the in-transaction clear in run() is what counts.)
 */
async function keyCleared(client: pg.PoolClient): Promise<boolean> {
  return client
    .query<{ k: string | null }>(`SELECT current_setting('app.dealer_id', true) AS k`)
    .then(
      (r) => (r.rows[0]?.k ?? '') === '',
      () => false,
    );
}
