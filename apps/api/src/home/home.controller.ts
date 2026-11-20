import { HomeCreditResponse } from '@mygronext/shared';
import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { STALE_AFTER_MS } from '../account/account.repo.js';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { type Clock, CLOCK } from '../infra.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';

/** Columns are NOT NULL in 001, so a row always has both amounts. pg returns numeric as string.
 *  Partners never see a credit limit or available credit (owner decision); neither is read here. */
interface CreditRow {
  outstanding: string;
  overdue: string;
  synced_at: Date;
}

@Controller('home')
export class HomeController {
  constructor(
    @Inject(DealerDb) private readonly db: DealerDb,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * The sync's credit snapshot, under the same rule as the account routes (Ruling R14): 404
   * not_synced without a row, 503 data_stale when older than 24 hours. Numbers stay JS numbers
   * (this route's existing contract); the web reads GET /v1/account/summary instead.
   */
  @Get('credit')
  @RequirePermission('credit.view')
  async credit(@CurrentSession() s: SessionData): Promise<HomeCreditResponse> {
    const rows = await this.db.run(s, async (tx) => {
      const r = await tx.query<CreditRow>(
        `SELECT outstanding, overdue, synced_at
           FROM dealer.credit_snapshot WHERE firm_id = $1`,
        [s.firmId],
      );
      return r.rows;
    });
    const row = rows[0];
    if (row === undefined)
      throw new NotFoundException({ code: 'not_synced', message: 'Credit data not synced yet' });
    if (this.clock.now() - row.synced_at.getTime() > STALE_AFTER_MS)
      throw new ServiceUnavailableException({
        code: 'data_stale',
        message: 'Account data is more than 24 hours old',
        details: { asOf: row.synced_at.toISOString() },
      });
    return HomeCreditResponse.parse({
      data: {
        outstanding: Number(row.outstanding),
        overdue: Number(row.overdue),
      },
      asOf: row.synced_at.toISOString(),
    });
  }
}
