import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';
import { keepAliveFetch, type KeepAliveFetch } from '../net/keep-alive-fetch.js';

/** Turnstile action the login widget must carry (global constraints). */
export const TURNSTILE_ACTION = 'otp_request';
/** The token the dev/test fake accepts. */
export const FAKE_TURNSTILE_PASS = 'fake-pass';

/** Server-side Turnstile check, run before `request_otp`. */
export interface TurnstileVerifier {
  verify(token: string, remoteIp: string): Promise<boolean>;
}
export const TURNSTILE = Symbol('TURNSTILE');

const CLOUDFLARE = 'https://challenges.cloudflare.com';
const SITEVERIFY = `${CLOUDFLARE}/turnstile/v0/siteverify`;
const DEFAULT_TIMEOUT_MS = 5_000;
/**
 * Sign-in speed (09-12-2026): how often the open connection to Cloudflare is used while no code
 * is asked for. Measured from the R440, Cloudflare kept an idle connection for 120 s and more.
 */
export const TURNSTILE_WARM_EVERY_MS = 100_000;

const SiteverifyReply = z.object({
  success: z.literal(true),
  action: z.literal(TURNSTILE_ACTION),
  hostname: z.string(),
});
const ErrorCodes = z.object({ 'error-codes': z.array(z.string().max(64)).max(10) });

/**
 * Cloudflare siteverify. True only for success, action `otp_request` and a listed hostname;
 * anything else, including a timeout, non-200 or bad JSON, is false (fail closed). Logs
 * name the reason only, never the token, secret or request body.
 */
export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  private readonly secret: string;
  /** The kept-open connection, when no fetch was injected (production). */
  private readonly keepAlive: KeepAliveFetch | null;
  private warmTimer: NodeJS.Timeout | undefined;
  private readonly hostnames: ReadonlySet<string>;
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;
  private readonly log: Logger | undefined;

  constructor(opts: {
    secret: string;
    hostnames: string[];
    fetch?: typeof fetch;
    timeoutMs?: number;
    log?: Logger;
  }) {
    if (opts.secret === '') throw new Error('Turnstile secret is required');
    if (opts.hostnames.length === 0) throw new Error('Turnstile hostnames are required');
    this.secret = opts.secret;
    this.hostnames = new Set(opts.hostnames.map((h) => h.toLowerCase()));
    // The warm-up is a GET of siteverify: Cloudflare answers 405 with a length, nothing is checked.
    this.keepAlive =
      opts.fetch === undefined
        ? keepAliveFetch(CLOUDFLARE, { warmPath: '/turnstile/v0/siteverify' })
        : null;
    this.fetch = opts.fetch ?? (this.keepAlive as KeepAliveFetch).fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.log = opts.log;
  }

  /**
   * Sign-in speed (09-12-2026): keep the connection to Cloudflare open, so a code request does
   * not wait for a new TCP and TLS handshake (0.26 to 0.74 s measured from the R440). The first
   * use is after one interval (never at start-up, so a test app touches no network).
   */
  keepWarm(everyMs = TURNSTILE_WARM_EVERY_MS): void {
    if (this.keepAlive === null || this.warmTimer !== undefined) return;
    const ka = this.keepAlive;
    this.warmTimer = setInterval(() => void ka.warm(), everyMs);
    this.warmTimer.unref();
  }

  /** Nest shutdown: the timer and the connection go. */
  onModuleDestroy(): void {
    clearInterval(this.warmTimer);
    this.warmTimer = undefined;
    this.keepAlive?.close();
  }

  async verify(token: string, remoteIp: string): Promise<boolean> {
    const reason = await this.check(token, remoteIp);
    if (reason === null) return true;
    this.log?.warn(
      { reason: reason.why, errorCodes: reason.codes },
      'turnstile verification failed',
    );
    return false;
  }

  private async check(
    token: string,
    remoteIp: string,
  ): Promise<{ why: string; codes?: string[] } | null> {
    const body = new URLSearchParams({
      secret: this.secret,
      response: token,
      remoteip: remoteIp,
      idempotency_key: randomUUID(),
    });
    const ctrl = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        ctrl.abort();
        resolve('timeout');
      }, this.timeoutMs);
    });
    try {
      const call = (async () => {
        const res = await this.fetch(SITEVERIFY, { method: 'POST', body, signal: ctrl.signal });
        if (res.status !== 200) return { why: `http_${res.status}` };
        let data: unknown;
        try {
          data = await res.json();
        } catch {
          return { why: 'bad_json' };
        }
        const ok = SiteverifyReply.safeParse(data);
        if (!ok.success) {
          const codes = ErrorCodes.safeParse(data);
          return { why: 'rejected', ...(codes.success && { codes: codes.data['error-codes'] }) };
        }
        if (!this.hostnames.has(ok.data.hostname.toLowerCase())) return { why: 'hostname' };
        return null;
      })();
      const out = await Promise.race([call, timedOut]);
      return out === 'timeout' ? { why: 'timeout' } : out;
    } catch {
      // The error may echo the request; log only that the call failed.
      return { why: ctrl.signal.aborted ? 'timeout' : 'fetch_failed' };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Development and test only (config refuses it elsewhere): passes `fake-pass` alone. */
export class FakeTurnstileVerifier implements TurnstileVerifier {
  /** The remote IP is part of the interface; the fake has no use for it. */
  verify(...[token]: Parameters<TurnstileVerifier['verify']>): Promise<boolean> {
    return Promise.resolve(token === FAKE_TURNSTILE_PASS);
  }
}
