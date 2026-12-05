import { createTransport } from 'nodemailer';

/** Email copies of partner portal notices and alerts (portal-core only). */
export interface Mailer {
  send(to: string[], subject: string, text: string): Promise<void>;
}

/** Seconds-long limits on connect, greeting and idle socket (resilience L3). */
export const SMTP_TIMEOUT_MS = 20_000;

/** SMTP through nodemailer; `url` is e.g. `smtps://user:pass@host:465`. */
export class SmtpMailer implements Mailer {
  private readonly transport: ReturnType<typeof createTransport>;
  private readonly from: string;

  constructor(opts: { url: string; from: string }) {
    this.transport = createTransport({
      url: opts.url,
      // A dead mail server must not hold a send (and the alert run behind it) for minutes.
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
    this.from = opts.from;
  }

  async send(to: string[], subject: string, text: string): Promise<void> {
    if (to.length === 0) return;
    await this.transport.sendMail({ from: this.from, to, subject, text });
  }

  close(): void {
    this.transport.close();
  }
}

export interface FakeMail {
  to: string[];
  subject: string;
  text: string;
}

/** In-memory mailer for tests and local development (never allowed in production). */
export class FakeMailer implements Mailer {
  readonly sent: FakeMail[] = [];
  private failure: Error | null = null;
  private readonly failures = new Map<string, Error>();

  failWith(err: Error | null): void {
    this.failure = err;
  }

  /** Mail to `to` throws `err` (null: it works again). */
  failFor(to: string, err: Error | null): void {
    if (err === null) this.failures.delete(to);
    else this.failures.set(to, err);
  }

  async send(to: string[], subject: string, text: string): Promise<void> {
    if (this.failure) throw this.failure;
    for (const t of to) {
      const f = this.failures.get(t);
      if (f) throw f;
    }
    this.sent.push({ to: [...to], subject, text });
  }
}
