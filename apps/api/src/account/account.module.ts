import { Module } from '@nestjs/common';
import { AccountController } from './account.controller.js';
import { AccountRepo } from './account.repo.js';
import { LedgerController } from './ledger.controller.js';

/** Partner account data: summary, outstanding and the ledger statement (plan 3). */
@Module({
  controllers: [AccountController, LedgerController],
  providers: [AccountRepo],
  exports: [AccountRepo],
})
export class AccountModule {}
