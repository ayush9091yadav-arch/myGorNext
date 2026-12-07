import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';

/** Notifications (plan 10): the in-app centre, its settings and the STOP webhook. */
@Module({ controllers: [NotificationsController] })
export class NotificationsModule {}
