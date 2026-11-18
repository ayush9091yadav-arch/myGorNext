import { HomeCreditResponse } from '@mygronext/shared';
import { Controller, Get, Inject, NotFoundException } from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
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
  constructor(@Inject(DealerDb) private readonly db: DealerDb) {}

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
    return HomeCreditResponse.parse({
      data: {
        outstanding: Number(row.outstanding),
        overdue: Number(row.overdue),
      },
      asOf: row.synced_at.toISOString(),
    });
  }
}
