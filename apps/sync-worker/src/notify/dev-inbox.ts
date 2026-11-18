import type { FastifyInstance } from 'fastify';
import type { SyncConfig } from '../config.js';
import type { FakeMessage, WhatsAppSender } from './whatsapp.js';
import { FakeWhatsAppSender } from './whatsapp.js';

/** What the dev inbox reads: the fake sender's recent messages. */
export interface DevInboxSource {
  recent(n: number): FakeMessage[];
}

/**
 * The fake sender, only when `NODE_ENV=development` and `OTP_SENDER=fake`; otherwise
 * undefined, and the health server has no `/dev/inbox` route at all.
 */
export function devInboxSource(
  config: SyncConfig,
  sender: WhatsAppSender,
): DevInboxSource | undefined {
  if (config.nodeEnv !== 'development' || config.otpSender !== 'fake') return undefined;
  return sender instanceof FakeWhatsAppSender ? sender : undefined;
}

/**
 * `GET /dev/inbox` on the loopback health server: the fake's last 20 messages. It is the only
 * place a local developer sees a login code; codes are never logged.
 */
export function registerDevInbox(app: FastifyInstance, source: DevInboxSource): void {
  app.get('/dev/inbox', async () => ({ messages: source.recent(20) }));
}
