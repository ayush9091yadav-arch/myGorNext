import { Module } from '@nestjs/common';
import { AccountController } from './account.controller.js';
import { AccountRepo } from './account.repo.js';
import { DeliveriesController } from './deliveries.controller.js';
import { DocumentsController } from './documents.controller.js';
import { DownloadLimit } from './download-limit.js';
import { LedgerController } from './ledger.controller.js';

/**
 * Partner account data: summary, outstanding, the ledger statement (JSON and PDF)
 * and documents with their PDFs (plan 3); deliveries behind DELIVERIES_ENABLED (plan 4).
 */
@Module({
  controllers: [AccountController, LedgerController, DocumentsController, DeliveriesController],
  providers: [AccountRepo, DownloadLimit],
  exports: [AccountRepo],
})
export class AccountModule {}
