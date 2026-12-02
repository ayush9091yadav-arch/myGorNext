import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { LOGGER } from '../infra.js';
import type { DealerTx } from '../scope/dealer-db.service.js';

/**
 * The price-view log (Ruling 114, owner 21-11-2026): which items' prices a firm was shown, one
 * row per item per IST day in dealer.price_view (RLS on the session firm). Audit and analytics
 * only: there is no limit, nothing is ever withheld because of it, and a failed write is logged
 * and never fails or changes the request.
 */
@Injectable()
export class PriceLog {
  constructor(@Inject(LOGGER) private readonly log: Logger) {}

  async record(
    tx: DealerTx,
    firmId: string,
    itemIds: readonly string[],
    today: string,
  ): Promise<void> {
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return;
    try {
      // Only ids still in the catalogue (a sync may have deleted one since the read).
      await tx.query(
        `INSERT INTO dealer.price_view (firm_id, item_id, viewed_on)
         SELECT $1, i.id, $2::date FROM catalogue.item i WHERE i.id = ANY($3::uuid[])
         ON CONFLICT DO NOTHING`,
        [firmId, today, ids],
      );
    } catch (err) {
      this.log.error({ err }, 'could not log price views');
    }
  }
}
