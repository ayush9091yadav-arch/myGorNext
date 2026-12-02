import { Module } from '@nestjs/common';
import { AccountDeletionController } from './account-deletion.controller.js';
import { AccountDeletionService } from './account-deletion.service.js';

/** "Delete my account" (Rulings 501-510): the request, its code step, cancel and status. */
@Module({ controllers: [AccountDeletionController], providers: [AccountDeletionService] })
export class AccountDeletionModule {}
