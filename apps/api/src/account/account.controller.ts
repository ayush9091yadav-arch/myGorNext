import { AccountSummaryResponse, OutstandingResponse } from '@mygronext/shared';
import { Controller, Get, Inject } from '@nestjs/common';
import { CurrentSession } from '../auth/session.guard.js';
import type { SessionData } from '../auth/session.store.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { AccountRepo } from './account.repo.js';

/** The partner's account figures. Never a credit limit or available credit. */
@Controller('account')
export class AccountController {
  constructor(@Inject(AccountRepo) private readonly repo: AccountRepo) {}

  @Get('summary')
  @RequirePermission('credit.view')
  async summary(@CurrentSession() s: SessionData): Promise<AccountSummaryResponse> {
    return this.repo.read(s, async (tx, { asOf, today }) =>
      AccountSummaryResponse.parse({
        data: await this.repo.summary(tx, s.firmId, today),
        asOf: asOf.toISOString(),
      }),
    );
  }

  @Get('outstanding')
  @RequirePermission('credit.view')
  async outstanding(@CurrentSession() s: SessionData): Promise<OutstandingResponse> {
    return this.repo.read(s, async (tx, { asOf, today }) =>
      OutstandingResponse.parse({
        // Ruling 433 (review point 55): no source holds a firm's virtual account or UPI ID yet
        data: { ...(await this.repo.outstanding(tx, s.firmId, today)), payTo: null },
        asOf: asOf.toISOString(),
      }),
    );
  }
}
