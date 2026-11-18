import { HomeCreditResponse } from '@mygronext/shared';
import { Controller, Get, Inject, NotFoundException } from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { DealerDb } from '../scope/dealer-db.service.js';
import { RequirePermission } from '../scope/permission.decorator.js';

interface CreditRow {
  credit_limit: string | null;
  outstanding: string | null;
  overdue: string | null;
  synced_at: Date;
}

/** pg returns numeric as string; null must fail validation, never become 0. */
const num = (v: string | null): number => (v === null ? Number.NaN : Number(v));

@Controller('home')
export class HomeController {
  constructor(@Inject(DealerDb) private readonly db: DealerDb) {}

  @Get('credit')
  @RequirePermission('credit.view')
  async credit(@CurrentSession() s: SessionData): Promise<HomeCreditResponse> {
    const rows = await this.db.run(s, async (tx) => {
      const r = await tx.query<CreditRow>(
        `SELECT credit_limit, outstanding, overdue, synced_at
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
        creditLimit: num(row.credit_limit),
        outstanding: num(row.outstanding),
        overdue: num(row.overdue),
      },
      asOf: row.synced_at.toISOString(),
    });
  }
}
