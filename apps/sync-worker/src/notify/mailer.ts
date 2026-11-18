import { createTransport } from 'nodemailer';

/** Email copies of partner portal notices and alerts (portal-core only). */
export interface Mailer {
  send(to: string[], subject: string, text: string): Promise<void>;
}

/** SMTP through nodemailer; `url` is e.g. `smtps://user:pass@host:465`. */
export class SmtpMailer implements Mailer {
  private readonly transport: ReturnType<typeof createTransport>;
  private readonly from: string;

  constructor(opts: { url: string; from: string }) {
    this.transport = createTransport(opts.url);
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

  failWith(err: Error | null): void {
    this.failure = err;
  }

  async send(to: string[], subject: string, text: string): Promise<void> {
    if (this.failure) throw this.failure;
    this.sent.push({ to: [...to], subject, text });
  }
}
