/**
 * WhatsApp delivery for the partner portal (portal-core only; the DMZ holds no provider
 * credentials). Tests and local development use FakeWhatsAppSender; nothing here is called
 * by a test against the real Meta API.
 */
export type TemplateKind = 'login_alert' | 'provisioning_notice' | 'security_alert';

export interface WhatsAppSender {
  sendAuthCode(toE164: string, code: string): Promise<void>;
  sendTemplate(toE164: string, template: TemplateKind, params: string[]): Promise<void>;
  /**
   * Sign-in speed (09-12-2026): open the connection to the provider ahead of a send (a code is
   * probably about to be asked for). No credential, no message. Never throws.
   */
  warm?(): Promise<void>;
}

/**
 * A send that did not go through. The message never carries the request or the provider's
 * response body (either can hold the code, the number or the token): only the HTTP status.
 */
export class SendFailed extends Error {
  override readonly name = 'SendFailed';

  constructor(readonly status: number | null) {
    super(status === null ? 'network' : `HTTP ${status}`);
  }
}

export interface MetaCloudOptions {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
  templates: Record<'otp' | TemplateKind, string>;
  language: string;
  fetch?: typeof globalThis.fetch;
}

const TIMEOUT_MS = 10_000;
const WARM_TIMEOUT_MS = 5_000;

/** Meta refuses an empty text parameter: an empty value goes out as a dash. */
export const text = (t: string) => ({ type: 'text', text: t === '' ? '-' : t });

/** WhatsApp Cloud API: `POST https://graph.facebook.com/<version>/<phone number id>/messages`. */
export class MetaCloudWhatsAppSender implements WhatsAppSender {
  private readonly fetch: typeof globalThis.fetch;

  constructor(private readonly opts: MetaCloudOptions) {
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  /** The authentication template: the code is its body parameter and its copy-code button. */
  async sendAuthCode(toE164: string, code: string): Promise<void> {
    await this.post(toE164, this.opts.templates.otp, [
      { type: 'body', parameters: [text(code)] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [text(code)] },
    ]);
  }

  async sendTemplate(toE164: string, template: TemplateKind, params: string[]): Promise<void> {
    await this.post(toE164, this.opts.templates[template], [
      { type: 'body', parameters: params.map(text) },
    ]);
  }

  /**
   * GET https://graph.facebook.com/ with no token: Meta answers at once (an error page), and the
   * TLS connection stays in Node's pool for the send that follows within seconds. The access
   * token is never sent here.
   */
  async warm(): Promise<void> {
    try {
      const res = await this.fetch('https://graph.facebook.com/', {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(WARM_TIMEOUT_MS),
      });
      await res.arrayBuffer().catch(() => undefined);
    } catch {
      // the send opens its own connection, as before
    }
  }

  private post(toE164: string, name: string, components: unknown[]): Promise<void> {
    return postTemplate(this.fetch, this.opts, toE164, name, components);
  }
}

/** The Cloud API settings one template send needs (shared with the notification sender). */
export interface MetaPostOptions {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
  language: string;
}

/**
 * One template message through the WhatsApp Cloud API. Throws SendFailed with only the HTTP
 * status (never the request or the provider's body).
 */
export async function postTemplate(
  fetch: typeof globalThis.fetch,
  opts: MetaPostOptions,
  toE164: string,
  name: string,
  components: unknown[],
): Promise<void> {
  const url = `https://graph.facebook.com/${opts.apiVersion}/${opts.phoneNumberId}/messages`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${opts.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toE164.replace(/^\+/, ''),
        type: 'template',
        template: { name, language: { code: opts.language }, components },
      }),
      // Ruling 206: the token goes to graph.facebook.com only; a redirect is a failed send.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The underlying error may quote the request; it is dropped on purpose.
    throw new SendFailed(null);
  }
  // Drain the body so the connection is reused; its content is never kept.
  await res.arrayBuffer().catch(() => undefined);
  if (!res.ok) throw new SendFailed(res.status);
}

export interface FakeMessage {
  to: string;
  kind: 'auth_code' | 'template';
  template?: TemplateKind;
  params?: string[];
  code?: string;
}

/** In-memory sender for tests and local development (never allowed in production). */
export class FakeWhatsAppSender implements WhatsAppSender {
  readonly messages: FakeMessage[] = [];
  private failure: Error | null = null;
  private readonly failures = new Map<string, Error>();

  /** Every later send throws `err` (null: sends work again). */
  failWith(err: Error | null): void {
    this.failure = err;
  }

  /** Sends to `to` throw `err` (null: they work again). */
  failFor(to: string, err: Error | null): void {
    if (err === null) this.failures.delete(to);
    else this.failures.set(to, err);
  }

  private check(to: string): void {
    if (this.failure) throw this.failure;
    const f = this.failures.get(to);
    if (f) throw f;
  }

  /** The last `n` messages, oldest first. */
  recent(n = 20): FakeMessage[] {
    return this.messages.slice(-n);
  }

  async sendAuthCode(toE164: string, code: string): Promise<void> {
    this.check(toE164);
    this.messages.push({ to: toE164, kind: 'auth_code', code });
  }

  async sendTemplate(toE164: string, template: TemplateKind, params: string[]): Promise<void> {
    this.check(toE164);
    this.messages.push({ to: toE164, kind: 'template', template, params: [...params] });
  }
}
