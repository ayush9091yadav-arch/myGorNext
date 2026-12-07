import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * Google Play Integrity, standard request. The token is opaque to us: Google decodes it
 * (`decodeIntegrityToken`, called with a service account) and we judge the verdict.
 */

/** The parts of Google's decoded token we read; everything is optional until judged. */
export const PlayVerdict = z.object({
  requestDetails: z
    .object({
      requestPackageName: z.string().optional(),
      requestHash: z.string().optional(),
      timestampMillis: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  appIntegrity: z
    .object({
      appRecognitionVerdict: z.string().optional(),
      packageName: z.string().optional(),
      certificateSha256Digest: z.array(z.string()).optional(),
      versionCode: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  deviceIntegrity: z
    .object({ deviceRecognitionVerdict: z.array(z.string()).optional() })
    .optional(),
  accountDetails: z.object({ appLicensingVerdict: z.string().optional() }).optional(),
});
export type PlayVerdict = z.infer<typeof PlayVerdict>;

export type PlayFailure =
  | 'package'
  | 'request_hash'
  | 'stale'
  | 'app_unrecognized'
  | 'certificate'
  | 'version'
  | 'device'
  | 'unlicensed';

export interface PlayExpectation {
  packageName: string;
  /** base64url(SHA-256(client data)), exactly what the app passed as requestHash. */
  requestHash: string;
  /** Play app signing certificate, SHA-256 as lower-case hex. */
  certSha256Hex: string;
  minVersionCode: number;
  now: number;
}

/** A token is good for the same 5 minutes as our challenge; 1 minute of clock slack ahead. */
const MAX_AGE_MS = 300_000;
const MAX_AHEAD_MS = 60_000;

/** Null when the verdict passes every rule, else the first rule it fails (for the log). */
export function playVerdictProblem(v: PlayVerdict, e: PlayExpectation): PlayFailure | null {
  const req = v.requestDetails;
  if (req?.requestPackageName !== e.packageName) return 'package';
  if (req.requestHash !== e.requestHash) return 'request_hash';
  const at = Number(req.timestampMillis);
  if (!Number.isFinite(at) || e.now - at > MAX_AGE_MS || at - e.now > MAX_AHEAD_MS) return 'stale';
  const app = v.appIntegrity;
  if (app?.appRecognitionVerdict !== 'PLAY_RECOGNIZED') return 'app_unrecognized';
  if (app.packageName !== e.packageName) return 'package';
  const digests = (app.certificateSha256Digest ?? []).map((d) =>
    Buffer.from(d, 'base64url').toString('hex'),
  );
  if (!digests.includes(e.certSha256Hex)) return 'certificate';
  const version = Number(app.versionCode);
  if (!Number.isFinite(version) || version < e.minVersionCode) return 'version';
  // MEETS_DEVICE_INTEGRITY, not only BASIC; STRONG is not asked for (many cheap phones lack it).
  if (v.deviceIntegrity?.deviceRecognitionVerdict?.includes('MEETS_DEVICE_INTEGRITY') !== true)
    return 'device';
  // UNEVALUATED (no Play account set up) passes when app and device do; UNLICENSED never.
  if (v.accountDetails?.appLicensingVerdict === 'UNLICENSED') return 'unlicensed';
  return null;
}

/** Decodes a Play Integrity token; throws when Google cannot be asked (never a pass). */
export interface PlayIntegrityDecoder {
  decode(token: string): Promise<PlayVerdict>;
}
export const PLAY_DECODER = Symbol('PLAY_DECODER');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/playintegrity';
const DEFAULT_TIMEOUT_MS = 5_000;

const ServiceAccount = z.object({
  client_email: z.string().min(3).max(320),
  private_key: z.string().includes('PRIVATE KEY'),
});
const TokenReply = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });
const DecodeReply = z.object({ tokenPayloadExternal: PlayVerdict });

const b64url = (v: string | Buffer): string => Buffer.from(v).toString('base64url');

/**
 * Google's decoder. The service-account key is read from a file at first use and never logged;
 * the OAuth access token is kept in memory until 5 minutes before it ends. Errors name the step
 * only (`token_http_401`, `decode_timeout`), never a token or a reply body.
 */
export class GooglePlayIntegrityDecoder implements PlayIntegrityDecoder {
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private account: z.infer<typeof ServiceAccount> | null = null;
  private access: { token: string; until: number } | null = null;

  constructor(
    private readonly opts: {
      keyFile: string;
      packageName: string;
      fetch?: typeof fetch;
      timeoutMs?: number;
      now?: () => number;
      readFile?: (path: string) => string;
    },
  ) {
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = opts.now ?? Date.now;
  }

  private key(): z.infer<typeof ServiceAccount> {
    if (this.account !== null) return this.account;
    let raw: unknown;
    try {
      raw = JSON.parse((this.opts.readFile ?? ((p) => readFileSync(p, 'utf8')))(this.opts.keyFile));
    } catch {
      throw new Error('key_file_unreadable');
    }
    const parsed = ServiceAccount.safeParse(raw);
    if (!parsed.success) throw new Error('key_file_invalid');
    this.account = parsed.data;
    return parsed.data;
  }

  private async post(step: string, url: string, init: RequestInit): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetch(url, { ...init, method: 'POST', signal: ctrl.signal });
      if (res.status !== 200) throw new Error(`${step}_http_${res.status}`);
      return (await res.json()) as unknown;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith(`${step}_http_`)) throw err;
      throw new Error(ctrl.signal.aborted ? `${step}_timeout` : `${step}_failed`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async accessToken(): Promise<string> {
    const now = this.now();
    if (this.access !== null && now < this.access.until) return this.access.token;
    const key = this.key();
    const iat = Math.floor(now / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(
      JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }),
    )}`;
    let signature: string;
    try {
      signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
    } catch {
      throw new Error('key_file_invalid');
    }
    const reply = TokenReply.safeParse(
      await this.post('token', TOKEN_URL, {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${unsigned}.${signature}`,
        }),
      }),
    );
    if (!reply.success) throw new Error('token_bad_reply');
    this.access = {
      token: reply.data.access_token,
      until: now + Math.max(0, reply.data.expires_in - 300) * 1000,
    };
    return reply.data.access_token;
  }

  async decode(token: string): Promise<PlayVerdict> {
    const access = await this.accessToken();
    const url = `https://playintegrity.googleapis.com/v1/${encodeURIComponent(this.opts.packageName)}:decodeIntegrityToken`;
    let raw: unknown;
    try {
      raw = await this.post('decode', url, {
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: JSON.stringify({ integrity_token: token }),
      });
    } catch (err) {
      // A refused access token is not kept for the next request.
      if (err instanceof Error && /_http_40[13]$/.test(err.message)) this.access = null;
      throw err;
    }
    const reply = DecodeReply.safeParse(raw);
    if (!reply.success) throw new Error('decode_bad_reply');
    return reply.data.tokenPayloadExternal;
  }
}

/** When Play Integrity is not configured: every decode is "cannot ask" (the app uses Turnstile). */
export class NoPlayIntegrityDecoder implements PlayIntegrityDecoder {
  decode(): Promise<PlayVerdict> {
    return Promise.reject(new Error('not_configured'));
  }
}
