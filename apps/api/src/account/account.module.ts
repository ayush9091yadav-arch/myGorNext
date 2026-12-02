import { Module } from '@nestjs/common';
import { AccountController } from './account.controller.js';
import { AccountRepo } from './account.repo.js';
import { DeliveriesController } from './deliveries.controller.js';
import { DocumentsController } from './documents.controller.js';
import { DownloadLimit } from './download-limit.js';
import { LettersController } from './letters.controller.js';

/**
 * Partner account data: summary, outstanding and documents with their PDFs (plan 3); deliveries
 * behind DELIVERIES_ENABLED (plan 4). Ruling 399: no ledger statement (JSON or PDF) any more;
 * /v1/ledger and /v1/ledger/pdf are not routes, so they answer 404.
 */
@Module({
  controllers: [AccountController, DocumentsController, DeliveriesController, LettersController],
  providers: [AccountRepo, DownloadLimit],
  exports: [AccountRepo],
})
export class AccountModule {}
