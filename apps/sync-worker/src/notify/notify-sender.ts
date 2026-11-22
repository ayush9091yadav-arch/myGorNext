import type { MessageKind } from '@mygronext/shared';
import { type MetaPostOptions, postTemplate, text } from './whatsapp.js';

/**
 * Message alerts (plan 10, Ruling 191): one WhatsApp utility (or, for offers and launches,
 * marketing) template per notification kind, sent from the portal's NOTIFICATION number, which is
 * never the OTP number. Parameters are system values only (checked by messageParamsProblem before
 * any send). Tests and local development use FakeNotifySender; nothing calls the real API in a
 * test. An in-app-only kind (plan 13's order notice) has no template and is never sent.
 */
export interface NotifySender {
  send(toE164: string, kind: MessageKind, params: readonly string[]): Promise<void>;
}

export interface MetaCloudNotifyOptions extends MetaPostOptions {
  /** The approved template name of every kind (NOTIFY_WA_TEMPLATES). */
  templates: Readonly<Record<MessageKind, string>>;
  fetch?: typeof globalThis.fetch;
}

export class MetaCloudNotifySender implements NotifySender {
  private readonly fetch: typeof globalThis.fetch;

  constructor(private readonly opts: MetaCloudNotifyOptions) {
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  send(toE164: string, kind: MessageKind, params: readonly string[]): Promise<void> {
    return postTemplate(this.fetch, this.opts, toE164, this.opts.templates[kind], [
      { type: 'body', parameters: params.map(text) },
    ]);
  }
}

export interface FakeNotifyMessage {
  to: string;
  kind: MessageKind;
  params: string[];
  at: string;
}

/** In-memory sender for tests and local development (`/dev/notifications`; never in production). */
export class FakeNotifySender implements NotifySender {
  readonly messages: FakeNotifyMessage[] = [];
  private readonly failures = new Map<string, Error>();

  constructor(nodeEnv: string | undefined) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FakeNotifySender is allowed only in development or test');
  }

  /** Sends to `to` throw `err` (null: they work again). */
  failFor(to: string, err: Error | null): void {
    if (err === null) this.failures.delete(to);
    else this.failures.set(to, err);
  }

  /** The last `n` messages, oldest first. */
  recent(n = 20): FakeNotifyMessage[] {
    return this.messages.slice(-n);
  }

  send(toE164: string, kind: MessageKind, params: readonly string[]): Promise<void> {
    const f = this.failures.get(toE164);
    if (f) return Promise.reject(f);
    this.messages.push({ to: toE164, kind, params: [...params], at: new Date().toISOString() });
    return Promise.resolve();
  }
}
