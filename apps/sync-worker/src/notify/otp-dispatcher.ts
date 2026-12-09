import { randomInt } from 'node:crypto';
import { OTP_LENGTH } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { SendFailed, type WhatsAppSender } from './whatsapp.js';

/** An OTP_LENGTH-digit login code from the CSPRNG, zero-padded. */
export function generateOtp(): string {
  return String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
}

const BATCH = 20;

export interface OtpDispatcherDeps {
  /** portal_sync */
  pool: pg.Pool;
  sender: WhatsAppSender;
  log: Logger;
  /** Poll fallback when a notification is missed (default 2 s). */
  pollMs?: number;
  /** At most one provider warm-up in this long (default OTP_WARM_GAP_MS). */
  warmGapMs?: number;
  now?: () => number;
}

/**
 * Sign-in speed (09-12-2026): the API notifies `otp_warm` when a code request arrives, before its
 * Turnstile check; the worker then opens its connection to WhatsApp, so the send that follows
 * does not wait for a handshake. At most once in this long, whatever the API is sent.
 */
export const OTP_WARM_GAP_MS = 3_000;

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
  private lastWarm = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: OtpDispatcherDeps) {}

  /** A code request has arrived at the API: open the provider connection (throttled). */
  warm(): void {
    const sender = this.deps.sender;
    if (this.stopped || sender.warm === undefined) return;
    const now = (this.deps.now ?? Date.now)();
    if (now - this.lastWarm < (this.deps.warmGapMs ?? OTP_WARM_GAP_MS)) return;
    this.lastWarm = now;
    void sender.warm().catch(() => undefined);
  }

  /** Claims up to 20 pending login sends and sends them; returns how many were claimed. */
  async runOnce(): Promise<number> {
    const { rows } = await this.deps.pool.query<{ challenge_id: string; mobile: string }>(
      'SELECT challenge_id, mobile FROM auth.claim_otp_sends($1)',
      [BATCH],
    );
    for (const row of rows) await this.sendOne(row.challenge_id, row.mobile);
    return rows.length;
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
      const t0 = performance.now();
      await this.deps.sender.sendAuthCode(mobile, code);
      // Sign-in speed: how long WhatsApp took to accept the message (milliseconds only).
      const providerMs = Math.round(performance.now() - t0);
      // Handed to the provider: the time the login speed review lacked. A failure here must not
      // turn a sent code into a failed one, so it is only logged.
      await this.deps.pool
        .query('SELECT auth.mark_otp_sent($1)', [challengeId])
        .catch((e: unknown) =>
          this.deps.log.warn({ challengeId, reason: reasonOf(e) }, 'otp mark_otp_sent failed'),
        );
      this.deps.log.info({ challengeId, mobile, providerMs }, 'otp sent');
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
    listener.on('notification', (n: { channel?: string }) => {
      if (n.channel === 'otp_warm') this.warm();
      else void this.wake();
    });
    listener.on('error', (err) =>
      this.deps.log.warn({ reason: reasonOf(err) }, 'otp listener error; polling continues'),
    );
    await listener.connect();
    await listener.query('LISTEN otp_send');
    await listener.query('LISTEN otp_warm');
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
