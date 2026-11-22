import { randomInt } from 'node:crypto';
import type pg from 'pg';
import type { Logger } from 'pino';
import { SendFailed, type WhatsAppSender } from './whatsapp.js';

/** An 8-digit login code from the CSPRNG, zero-padded. */
export function generateOtp(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, '0');
}

/**
 * A 6-digit order confirmation code (plan 13, Ruling 250) from the CSPRNG, zero-padded. Shorter
 * than a login code: it is asked only inside a signed-in session, bound to one order, 3 tries.
 */
export function generateOrderCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

const BATCH = 20;

export interface OtpDispatcherDeps {
  /** portal_sync */
  pool: pg.Pool;
  sender: WhatsAppSender;
  log: Logger;
  /** Poll fallback when a notification is missed (default 2 s). */
  pollMs?: number;
}

/**
 * Sends the partner portal login codes. The API (portal_auth) marks a challenge `pending` and
 * notifies `otp_send`; this claims it, makes the code, stores only its HMAC (set_otp_code),
 * then sends it. The plaintext code exists only here, in memory, and in the WhatsApp call: it
 * is never logged. A failed send marks the challenge failed but keeps it live (014, security M1): voiding it would answer "expired" only for registered numbers. The partner asks for a new code when none arrives.
 */
export class OtpDispatcher {
  private running: Promise<void> | null = null;
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private listener: pg.Client | null = null;
  private stopped = false;

  constructor(private readonly deps: OtpDispatcherDeps) {}

  /**
   * Claims up to 20 pending login sends and up to 20 order confirmation sends (plan 13) and
   * sends them; returns how many were claimed.
   */
  async runOnce(): Promise<number> {
    const { rows } = await this.deps.pool.query<{ challenge_id: string; mobile: string }>(
      'SELECT challenge_id, mobile FROM auth.claim_otp_sends($1)',
      [BATCH],
    );
    for (const row of rows) await this.sendOne(row.challenge_id, row.mobile);
    const confirms = await this.deps.pool.query<{ confirm_id: string; mobile: string }>(
      'SELECT confirm_id, mobile FROM auth.claim_order_confirm_sends($1)',
      [BATCH],
    );
    for (const row of confirms.rows) await this.sendConfirm(row.confirm_id, row.mobile);
    return Math.max(rows.length, confirms.rows.length);
  }

  /**
   * The order confirmation code (Ruling 250): the same WhatsApp authentication template as the
   * login code, the code made here and stored only as its HMAC (set_order_confirm_code). Logs
   * carry the confirmation id only, never the code or the number.
   */
  private async sendConfirm(confirmId: string, mobile: string): Promise<void> {
    const code = generateOrderCode();
    try {
      const set = await this.deps.pool.query<{ ok: boolean }>(
        'SELECT auth.set_order_confirm_code($1, $2) AS ok',
        [confirmId, code],
      );
      if (set.rows[0]?.ok !== true) return;
      await this.deps.sender.sendAuthCode(mobile, code);
      this.deps.log.info({ confirmId }, 'order confirmation code sent');
    } catch (err) {
      await this.deps.pool
        .query('SELECT auth.fail_order_confirm_send($1)', [confirmId])
        .catch((e: unknown) =>
          this.deps.log.error({ confirmId, reason: reasonOf(e) }, 'fail_order_confirm_send failed'),
        );
      this.deps.log.warn({ confirmId, reason: reasonOf(err) }, 'order confirmation send failed');
    }
  }

  private async sendOne(challengeId: string, mobile: string): Promise<void> {
    const code = generateOtp();
    try {
      const set = await this.deps.pool.query<{ ok: boolean }>(
        'SELECT auth.set_otp_code($1, $2) AS ok',
        [challengeId, code],
      );
      // Expired or cancelled since the claim: nothing to send.
      if (set.rows[0]?.ok !== true) return;
      await this.deps.sender.sendAuthCode(mobile, code);
      this.deps.log.info({ challengeId, mobile }, 'otp sent');
    } catch (err) {
      await this.deps.pool
        .query('SELECT auth.fail_otp_send($1)', [challengeId])
        .catch((e: unknown) =>
          this.deps.log.error({ challengeId, reason: reasonOf(e) }, 'otp fail_otp_send failed'),
        );
      // Only the error class and status: a provider message may echo the request.
      this.deps.log.warn({ challengeId, mobile, reason: reasonOf(err) }, 'otp send failed');
    }
  }

  /** Runs until the queue is empty; concurrent wake-ups fold into one more pass. */
  wake(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          while (!this.stopped && (await this.runOnce()) === BATCH);
        } while (this.again && !this.stopped);
      } catch (err) {
        this.deps.log.warn({ reason: reasonOf(err) }, 'otp dispatcher pass failed');
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** LISTENs on `otp_send` with `listener` (a dedicated client), plus the poll fallback. */
  async start(listener: pg.Client): Promise<void> {
    this.stopped = false;
    this.listener = listener;
    listener.on('notification', () => void this.wake());
    listener.on('error', (err) =>
      this.deps.log.warn({ reason: reasonOf(err) }, 'otp listener error; polling continues'),
    );
    await listener.connect();
    await listener.query('LISTEN otp_send');
    this.timer = setInterval(() => void this.wake(), this.deps.pollMs ?? 2000);
    void this.wake();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
    await this.listener?.end().catch(() => undefined);
    this.listener = null;
  }
}

/** A loggable reason with no message text from outside: `SendFailed: HTTP 500`, or the class name. */
export function reasonOf(err: unknown): string {
  if (err instanceof SendFailed) return `SendFailed: ${err.message}`;
  return err instanceof Error ? err.constructor.name : 'unknown';
}
