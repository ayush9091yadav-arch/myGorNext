import { randomInt } from 'node:crypto';
import {
  DEVICE_COOKIE,
  DEVICE_TOKEN_HEADER,
  LOGIN_COOKIE,
  LOGIN_FLOW_HEADER,
  PRIVACY_NOTICE,
  SESSION_COOKIE,
  toE164,
} from '@mygronext/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { FAKE_TURNSTILE_PASS } from '../../src/auth/turnstile.js';
import { devEnv, ORIGIN } from '../helpers.js';
import { CHROME_UA } from './session.js';

/**
 * A random 10-digit mobile that passes IndianMobile. Nothing is ever sent in API tests (no
 * WhatsApp sender runs), so the number only has to be unique within the isolated database.
 */
export const testMobile = (): string => `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

/**
 * The code for this mobile's pending send, issued the way the worker does it: as portal_sync,
 * claim the send and store a known code with set_otp_code. There is no bypass in src.
 */
export async function readIssuedCode(mobile: string): Promise<string> {
  const e164 = mobile.startsWith('+') ? mobile : toE164(mobile);
  const sync = new pg.Client({ connectionString: devEnv()['DATABASE_URL_SYNC'] ?? '' });
  await sync.connect();
  try {
    const claimed = await sync.query<{ challenge_id: string; mobile: string }>(
      'SELECT * FROM auth.claim_otp_sends(1000)',
    );
    const mine = claimed.rows.filter((r) => r.mobile === e164);
    const last = mine.at(-1);
    if (last === undefined) throw new Error('no pending send for this mobile');
    const code = String(randomInt(10_000_000, 100_000_000));
    const ok = await sync.query<{ ok: boolean }>('SELECT auth.set_otp_code($1, $2) AS ok', [
      last.challenge_id,
      code,
    ]);
    if (ok.rows[0]?.ok !== true) throw new Error('set_otp_code refused');
    return code;
  } finally {
    await sync.end();
  }
}

/** A different 8-digit code from `code`. */
export const wrongCode = (code: string): string =>
  String(((Number(code) - 10_000_000 + 1) % 90_000_000) + 10_000_000);

/** Empty OTP state and no pause: only for a test file on its own isolated database. */
export async function resetOtpState(admin: pg.Client): Promise<void> {
  await admin.query(
    'TRUNCATE otp.request_log, otp.fail_log, otp.challenge, otp.number_lock, otp.burnt_code, otp.network_pause, audit.alert',
  );
  await admin.query('UPDATE auth.login_control SET otp_paused_until = NULL, pause_reason = NULL');
  // The daily login-alert caps (014) count this isolated database's earlier runs too.
  await admin.query(`DELETE FROM auth.message_outbox WHERE kind = 'login_alert'`);
}

type Inject = NestFastifyApplication['inject'];
type Res = Awaited<ReturnType<Inject>>;

export interface LoginOpts {
  client?: 'web' | 'app';
  /** Extra Cookie header pairs, e.g. `__Host-tdid=...`. */
  cookie?: string;
  /** App only: the flow token (X-Login-Flow) and the trusted-device token (X-Device-Token). */
  flow?: string;
  deviceToken?: string;
  ip?: string;
  userAgent?: string;
  headers?: Record<string, string>;
}

export const APP_UA = 'okhttp/4.12.0';

/** The value of a Set-Cookie for `name` on a response, or undefined. */
export function cookieOf(res: Res, name: string): string | undefined {
  return res.cookies.find((c) => c.name === name)?.value;
}

let ipN = 0;
/** A fresh client IP (and /24) per call, so per-IP limits never couple two tests. */
export const freshIp = (): string => `10.${70 + Math.floor(ipN / 250)}.${++ipN % 250}.9`;

/** Drives the login routes the way the web page and the app will. */
export class LoginDriver {
  constructor(
    private readonly app: NestFastifyApplication,
    private readonly ipHeader = 'cf-connecting-ip',
  ) {}

  private headers(o: LoginOpts): Record<string, string> {
    const app = o.client === 'app';
    const h: Record<string, string> = {
      'x-portal-csrf': '1',
      'user-agent': o.userAgent ?? (app ? APP_UA : CHROME_UA),
      [this.ipHeader]: o.ip ?? freshIp(),
    };
    if (!app) h['origin'] = ORIGIN;
    if (o.cookie !== undefined) h['cookie'] = o.cookie;
    if (o.flow !== undefined) h[LOGIN_FLOW_HEADER] = o.flow;
    if (o.deviceToken !== undefined) h[DEVICE_TOKEN_HEADER] = o.deviceToken;
    return { ...h, ...o.headers };
  }

  request(mobile: string, o: LoginOpts & { turnstileToken?: string } = {}): Promise<Res> {
    return this.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: this.headers(o),
      payload: {
        mobile,
        turnstileToken: o.turnstileToken ?? FAKE_TURNSTILE_PASS,
        client: o.client ?? 'web',
      },
    });
  }

  verify(mobile: string, code: string, o: LoginOpts = {}): Promise<Res> {
    return this.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: this.headers(o),
      payload: { mobile, code, client: o.client ?? 'web' },
    });
  }

  complete(body: Record<string, unknown>, o: LoginOpts = {}): Promise<Res> {
    return this.app.inject({
      method: 'POST',
      url: '/v1/auth/complete',
      headers: this.headers(o),
      payload: body,
    });
  }

  /**
   * Full web login: request, verify, then complete (privacy and/or firm) until done.
   * `tdid` is a trusted-device cookie from an earlier login. Returns the new cookies.
   */
  async web(
    mobile: string,
    o: {
      tdid?: string;
      firmId?: string;
      userAgent?: string;
      ip?: string;
      /** Extra Cookie pairs sent with every step (e.g. an old `__Host-sid`). */
      extraCookie?: string;
      /** Extra headers sent with every step (e.g. the edge's country header). */
      headers?: Record<string, string>;
    } = {},
  ): Promise<{ sid: string; tdid: string; cookie: string; code: string; flow: string }> {
    const base: LoginOpts = {
      ...(o.userAgent !== undefined && { userAgent: o.userAgent }),
      ip: o.ip ?? freshIp(),
      ...(o.headers !== undefined && { headers: o.headers }),
    };
    const tdidPair = [o.tdid !== undefined && `${DEVICE_COOKIE}=${o.tdid}`, o.extraCookie]
      .filter(Boolean)
      .join('; ');
    const req = await this.request(mobile, {
      ...base,
      ...(tdidPair !== '' && { cookie: tdidPair }),
    });
    if (req.statusCode !== 202) throw new Error(`request: ${req.statusCode} ${req.body}`);
    const flow = cookieOf(req, LOGIN_COOKIE) ?? '';
    const cookie = [`${LOGIN_COOKIE}=${flow}`, tdidPair].filter(Boolean).join('; ');
    const code = await readIssuedCode(mobile);
    let res = await this.verify(mobile, code, { ...base, cookie });
    for (let i = 0; i < 3 && res.statusCode === 200; i++) {
      const step = res.json<{ next: string }>();
      if (step.next === 'done') break;
      const body =
        step.next === 'privacy'
          ? {
              acceptPrivacyVersion: PRIVACY_NOTICE.version,
              ...(o.firmId !== undefined && { firmId: o.firmId }),
            }
          : { firmId: o.firmId };
      res = await this.complete(body, { ...base, cookie });
    }
    if (res.statusCode !== 200 || res.json<{ next: string }>().next !== 'done')
      throw new Error(`login did not finish: ${res.statusCode} ${res.body}`);
    const sid = cookieOf(res, SESSION_COOKIE) ?? '';
    const tdid = cookieOf(res, DEVICE_COOKIE) ?? o.tdid ?? '';
    return { sid, tdid, cookie: `${SESSION_COOKIE}=${sid}`, code, flow };
  }
}
