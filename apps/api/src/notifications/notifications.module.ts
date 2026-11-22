import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller.js';

/** Notifications (plan 10): the in-app centre, its settings and the STOP webhook. */
@Module({ controllers: [NotificationsController, WhatsAppWebhookController] })
export class NotificationsModule {}
