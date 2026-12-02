import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';

/** Turnstile action the login widget must carry (global constraints). */
export const TURNSTILE_ACTION = 'otp_request';
/** The token the dev/test fake accepts. */
export const FAKE_TURNSTILE_PASS = 'fake-pass';

/** Server-side Turnstile check, run before `request_otp`. */
export interface TurnstileVerifier {
  verify(token: string, remoteIp: string): Promise<boolean>;
}
export const TURNSTILE = Symbol('TURNSTILE');

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DEFAULT_TIMEOUT_MS = 5_000;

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
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.log = opts.log;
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
