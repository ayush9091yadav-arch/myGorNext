/**
 * Keeps one security-check token ready before the person taps "Get code" (web and app).
 *
 * A Turnstile check takes a few seconds; started only on the tap, it kept the button busy for
 * 2-5 s (10 s and more on a slow phone). The warmer starts a check in the background when the
 * number step appears and keeps the token. Tokens are single use and Cloudflare accepts them for
 * about 300 s, so:
 *
 * - `take()` hands out the ready token once and starts a fresh check for the next request;
 *   with no token ready it waits for the check in progress (or starts one), as before;
 * - a ready token is thrown away after `freshMs` (default 240 s) and a new check runs, at most
 *   `maxIdleRefreshes` times in a row without a tap, so a page left open does not check forever;
 * - `retry()` drops the check in progress and starts a new one; a waiting `take()` follows it;
 * - a background check that fails (nobody waiting) is tried once more after
 *   `WARM_RETRY_DELAY_MS` (sign-in speed, 09-12-2026: a check that timed out on a slow line used to
 *   leave the tap to start a whole new one, 3 to 10 s on a slow phone); then it stays quiet.
 *
 * The warmer never makes a request itself: the caller still sends a token with every request.
 * Shared is built without DOM or node types, so the host's timers are read from globalThis.
 */

type Timer = { readonly __timer: unique symbol };
const timers = globalThis as unknown as {
  setTimeout(fn: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
};

/** One check, as the warmer sees it. */
export interface WarmRun {
  /** True while a tap is waiting for this check's token. */
  wanted(): boolean;
  /** Called when the warmer drops this check (retry, stop); the check should clean up. */
  onCancel(fn: () => void): void;
}

export interface TokenWarmerOptions {
  /** Runs one check and resolves its token. */
  run(ctx: WarmRun): Promise<string>;
  /** How long a ready token is kept before it is replaced. */
  freshMs?: number;
  /** Background refreshes in a row without a tap before the warmer goes idle. */
  maxIdleRefreshes?: number;
  /** Quiet retries of a failed background check (default 1). */
  backgroundRetries?: number;
}

/** A token is valid for about 300 s; it is replaced well before that. */
export const WARM_TOKEN_FRESH_MS = 240_000;
/** 5 refreshes of 4 min: a page left alone keeps a token for about 20 min, then stops. */
export const WARM_MAX_IDLE_REFRESHES = 5;
/** A failed background check is tried again after this long (once). */
export const WARM_RETRY_DELAY_MS = 3_000;
/** After this long waiting on a check, the screen offers Retry. */
export const SECURITY_CHECK_RETRY_AFTER_MS = 10_000;

interface Run {
  done: Promise<void>;
  cancelled: boolean;
  cancel(): void;
}

const CANCELLED = new Error('security check replaced');

export class TokenWarmer {
  private token: string | null = null;
  private expiry: Timer | null = null;
  private current: Run | null = null;
  private waiters = 0;
  private refreshes = 0;
  private bgRetries = 0;
  private retryTimer: Timer | null = null;
  private stopped = false;
  private readonly freshMs: number;
  private readonly maxIdle: number;
  private readonly maxBgRetries: number;

  constructor(private readonly opts: TokenWarmerOptions) {
    this.freshMs = opts.freshMs ?? WARM_TOKEN_FRESH_MS;
    this.maxIdle = opts.maxIdleRefreshes ?? WARM_MAX_IDLE_REFRESHES;
    this.maxBgRetries = opts.backgroundRetries ?? 1;
  }

  /** True when a token is ready for the next tap. */
  get ready(): boolean {
    return this.token !== null;
  }

  /** True while a check runs. */
  get running(): boolean {
    return this.current !== null;
  }

  /** Starts a background check unless a token is ready or a check runs already. */
  warm(): void {
    if (this.stopped) return;
    this.refreshes = 0;
    this.bgRetries = 0;
    if (this.token === null && this.current === null) this.start();
  }

  /** The token for one request: the ready one, or the next check's. */
  async take(): Promise<string> {
    this.waiters += 1;
    try {
      for (;;) {
        if (this.stopped) throw new Error('turnstile');
        if (this.token !== null) {
          const t = this.token;
          this.drop();
          // Single use: get the next one ready (a resend, or a retry after an error).
          this.refreshes = 0;
          this.start();
          return t;
        }
        const r = this.current ?? this.start();
        try {
          await r.done;
        } catch (err) {
          // Replaced by retry(): wait for the new check instead.
          if (r.cancelled) continue;
          throw err;
        }
      }
    } finally {
      this.waiters -= 1;
    }
  }

  /** Drops the check in progress (if any) and starts a new one. */
  retry(): void {
    if (this.stopped) return;
    this.current?.cancel();
    this.current = null;
    this.drop();
    this.start();
  }

  /** Ends everything: no more checks, a waiting take() rejects. */
  stop(): void {
    this.stopped = true;
    this.cancelRetry();
    this.drop();
    const r = this.current;
    this.current = null;
    r?.cancel();
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private drop(): void {
    this.token = null;
    if (this.expiry !== null) timers.clearTimeout(this.expiry);
    this.expiry = null;
  }

  private start(): Run {
    if (this.current) return this.current;
    this.cancelRetry();
    const cancels: (() => void)[] = [];
    let fail: (e: unknown) => void = () => undefined;
    let ok: () => void = () => undefined;
    const r: Run = {
      done: new Promise<void>((resolve, reject) => {
        ok = resolve;
        fail = reject;
      }),
      cancelled: false,
      cancel: () => {
        if (r.cancelled) return;
        r.cancelled = true;
        for (const fn of cancels) {
          try {
            fn();
          } catch {
            // a check that cannot clean up is still dropped
          }
        }
        fail(CANCELLED);
      },
    };
    // Nobody may be waiting: an unobserved failure is not news.
    r.done.catch(() => undefined);
    this.current = r;
    let p: Promise<string>;
    try {
      p = this.opts.run({
        wanted: () => this.waiters > 0 && this.current === r,
        onCancel: (fn) => cancels.push(fn),
      });
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      (token) => {
        if (r.cancelled) return;
        if (this.current === r) this.current = null;
        if (this.stopped) return;
        this.drop();
        this.bgRetries = 0;
        this.token = token;
        this.expiry = timers.setTimeout(() => this.expire(), this.freshMs);
        ok();
      },
      (err: unknown) => {
        if (r.cancelled) return;
        if (this.current === r) this.current = null;
        const waited = this.waiters > 0;
        fail(err);
        // Nobody was waiting: try once more in a moment, so the tap still finds a token. A tap
        // that was waiting got the error and shows it (Retry), as before.
        if (!waited && !this.stopped && this.bgRetries < this.maxBgRetries) {
          this.bgRetries += 1;
          this.cancelRetry();
          this.retryTimer = timers.setTimeout(() => {
            this.retryTimer = null;
            if (!this.stopped && this.token === null && this.current === null) this.start();
          }, WARM_RETRY_DELAY_MS);
        }
      },
    );
    return r;
  }

  private expire(): void {
    this.expiry = null;
    this.token = null;
    if (this.stopped || this.current) return;
    if (this.refreshes >= this.maxIdle) return;
    this.refreshes += 1;
    this.start();
  }
}
