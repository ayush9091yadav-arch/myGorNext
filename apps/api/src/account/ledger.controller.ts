import { LedgerQuery, LedgerResponse } from '@mygronext/shared';
import { BadRequestException, Controller, Get, Inject, Query } from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountRepo } from './account.repo.js';

/**
 * The validated `from`/`to` of a ledger request: both ISO dates, from <= to, else 400
 * bad_range. Only these two keys are read; anything else (a firm id) is ignored.
 */
export function parseLedgerRange(raw: Record<string, unknown> | undefined): LedgerQuery {
  const r = LedgerQuery.safeParse({ from: raw?.['from'], to: raw?.['to'] });
  if (!r.success || r.data.from > r.data.to)
    throw new BadRequestException({
      code: 'bad_range',
      message: 'Choose a valid date range (from on or before to)',
    });
  return r.data;
}

/** Ledger statement: lines and running balance only, no overdue or ageing. */
@Controller('ledger')
export class LedgerController {
  constructor(@Inject(AccountRepo) private readonly repo: AccountRepo) {}

  @Get()
  @RequirePermission('ledger.view')
  async ledger(
    @CurrentSession() s: SessionData,
    @Query() raw: Record<string, unknown>,
  ): Promise<LedgerResponse> {
    const range = parseLedgerRange(raw);
    return this.repo.read(s, async (tx, { asOf, today }) =>
      LedgerResponse.parse({
        data: await this.repo.buildLedger(tx, s.firmId, range, today),
        asOf: asOf.toISOString(),
      }),
    );
  }
}
