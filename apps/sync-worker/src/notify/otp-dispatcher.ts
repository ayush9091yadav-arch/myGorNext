import { randomInt } from 'node:crypto';
import { OTP_LENGTH } from '@mygronext/shared';
import type pg from 'pg';
import type { Logger } from 'pino';
import { type JobState, type JobWatch, jobWatch } from '../schedule.js';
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
  /** Where each pass reports (default: the worker's job watch), from start() on. */
  watch?: JobWatch;
}

/**
 * Ruling 549 (worker review finding 1): `otp_send_failing` (severity 1, at most once an hour)
 * when login codes stop going out: at once for a refusal that will not heal by itself (401/403:
 * the token is revoked or expired; 404: the template is paused or gone), else after this many
 * failed sends in a row (429, a 5xx, the network). Detail: the HTTP status word and the count.
 */
export const OTP_FAIL_ALERT_AFTER = 3;
const OTP_PERMANENT_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);
const OTP_ALERT_REPEAT_MINUTES = 60;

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
  private failsInRow = 0;
  private jobState: JobState | null = null;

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
      this.failsInRow = 0;
      this.deps.log.info({ challengeId, mobile, providerMs }, 'otp sent');
    } catch (err) {
      this.failsInRow++;
      await this.deps.pool
        .query('SELECT auth.fail_otp_send($1)', [challengeId])
        .catch((e: unknown) =>
          this.deps.log.error({ challengeId, reason: reasonOf(e) }, 'otp fail_otp_send failed'),
        );
      // Only the error class and status: a provider message may echo the request.
      this.deps.log.warn({ challengeId, mobile, reason: reasonOf(err) }, 'otp send failed');
      await this.failingAlert(err).catch((e: unknown) =>
        this.deps.log.error({ reason: reasonOf(e) }, 'otp_send_failing alert not written'),
      );
    }
  }

  private async failingAlert(err: unknown): Promise<void> {
    const status = err instanceof SendFailed ? err.status : null;
    const permanent = status !== null && OTP_PERMANENT_STATUSES.has(status);
    if (!permanent && this.failsInRow < OTP_FAIL_ALERT_AFTER) return;
    const now = new Date((this.deps.now ?? Date.now)());
    // A fixed word (mailable): `http_401`, `network`, else `error`.
    const reason =
      err instanceof SendFailed ? (status === null ? 'network' : `http_${status}`) : 'error';
    const r = await this.deps.pool.query(
      `INSERT INTO audit.alert (at, severity, code, detail)
       SELECT $1, 1, 'otp_send_failing', $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM audit.alert
           WHERE code = 'otp_send_failing'
             AND at > $1::timestamptz - make_interval(mins => $3))`,
      [now, JSON.stringify({ reason, count: this.failsInRow }), OTP_ALERT_REPEAT_MINUTES],
    );
    if ((r.rowCount ?? 0) > 0)
      this.deps.log.error({ reason, count: this.failsInRow }, 'login codes are not going out');
  }

  /** Runs until the queue is empty; concurrent wake-ups fold into one more pass. */
  wake(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const watch = this.deps.watch ?? jobWatch;
    if (this.jobState !== null) watch.started(this.jobState);
    this.running = (async () => {
      let ok = true;
      try {
        do {
          this.again = false;
          while (!this.stopped && (await this.runOnce()) === BATCH);
        } while (this.again && !this.stopped);
      } catch (err) {
        ok = false;
        this.deps.log.warn({ reason: reasonOf(err) }, 'otp dispatcher pass failed');
      } finally {
        if (this.jobState !== null) watch.ended(this.jobState, ok);
        this.running = null;
      }
    })();
    return this.running;
  }

  /** LISTENs on `otp_send` with `listener` (a dedicated client), plus the poll fallback. */
  async start(listener: pg.Client): Promise<void> {
    this.stopped = false;
    this.listener = listener;
    // Ruling 549 (finding 12): each pass reports to the job watch (stalled, or failing).
    this.jobState ??= (this.deps.watch ?? jobWatch).register(
      'otp_dispatcher',
      this.deps.pollMs ?? 2000,
    );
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
