import { sign } from 'node:crypto';
import { FCM_TOKEN_RE } from '@mygronext/shared';
import type { ServiceAccount } from './push-config.js';
import {
  type PushNote,
  type PushOutcome,
  type PushTarget,
  pushImageAllowed,
  retryAfterSeconds,
} from './push-sender.js';

/**
 * Android pushes straight to Google (Ruling 328): FCM HTTP v1, one call per device token, with an
 * OAuth 2 access token made from the service account by a signed JWT (RS256) and kept until a
 * minute before it ends. Redirects are errors; 10 s per call. Dead tokens come back in the answer
 * (Rulings 330, 332): 404 UNREGISTERED, or 400 INVALID_ARGUMENT naming message.token. A 403
 * (SENDER_ID_MISMATCH included) is a credentials failure and keeps the row.
 */

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 10_000;

export interface FcmOptions {
  serviceAccount: ServiceAccount;
  imageHosts?: readonly string[];
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}

class Refused extends Error {}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export class FcmSender {
  private readonly fetch: typeof globalThis.fetch;
  private readonly now: () => number;
  private cached: { token: string; until: number } | null = null;

  constructor(private readonly o: FcmOptions) {
    this.fetch = o.fetch ?? globalThis.fetch;
    this.now = o.now ?? Date.now;
  }

  /** The signed assertion for the token endpoint (exported for tests). */
  assertion(): string {
    const iat = Math.floor(this.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({
        iss: this.o.serviceAccount.clientEmail,
        scope: FCM_SCOPE,
        aud: this.o.serviceAccount.tokenUri,
        iat,
        exp: iat + 3600,
      }),
    );
    const sig = sign('sha256', Buffer.from(`${head}.${claims}`), this.o.serviceAccount.privateKey);
    return `${head}.${claims}.${b64url(sig)}`;
  }

  private async accessToken(): Promise<string> {
    if (this.cached !== null && this.now() < this.cached.until) return this.cached.token;
    const res = await this.fetch(this.o.serviceAccount.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: this.assertion(),
      }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new Refused('oauth');
    if (res.status !== 200 || typeof j?.access_token !== 'string') throw new Error('oauth');
    const life = typeof j.expires_in === 'number' ? j.expires_in : 3600;
    this.cached = { token: j.access_token, until: this.now() + Math.max(0, life - 60) * 1000 };
    return j.access_token;
  }

  private message(token: string, note: PushNote): unknown {
    const image =
      note.image !== undefined && pushImageAllowed(note.image, this.o.imageHosts ?? [])
        ? note.image
        : undefined;
    return {
      message: {
        token,
        notification: {
          title: note.title,
          body: note.body,
          ...(image !== undefined && { image }),
        },
        data: { n: note.data.n, firm: note.data.firm },
        android: {
          priority: note.marketing ? 'NORMAL' : 'HIGH',
          ttl: `${note.ttlSeconds}s`,
          collapse_key: note.data.n,
          // Ruling 459: one channel per group; Ruling 458: the app icon count.
          notification: {
            ...(note.channel !== undefined && { channel_id: note.channel }),
            ...(note.badge !== undefined && { notification_count: note.badge }),
          },
        },
      },
    };
  }

  async send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]> {
    const valid = (t: PushTarget) =>
      t.platform === 'android' && t.token !== undefined && FCM_TOKEN_RE.test(t.token);
    if (!targets.some(valid)) return targets.map(() => ({ status: 'gone' }));
    let bearer: string;
    try {
      bearer = await this.accessToken();
    } catch (err) {
      const o: PushOutcome =
        err instanceof Refused
          ? { status: 'failed', reason: 'credentials', refused: true }
          : { status: 'failed', reason: 'oauth' };
      return targets.map((t) => (valid(t) ? o : { status: 'gone' }));
    }
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      this.o.serviceAccount.projectId,
    )}/messages:send`;
    const out: PushOutcome[] = [];
    for (const t of targets) out.push(await this.one(url, bearer, t, note));
    return out;
  }

  private async one(
    url: string,
    bearer: string,
    t: PushTarget,
    note: PushNote,
  ): Promise<PushOutcome> {
    if (t.platform !== 'android' || t.token === undefined || !FCM_TOKEN_RE.test(t.token))
      return { status: 'gone' };
    let res: Response;
    try {
      res = await this.fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bearer}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(this.message(t.token, note)),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { status: 'failed', reason: 'network' };
    }
    const text = await res.text().catch(() => '');
    if (res.status === 200) return { status: 'ok' };
    // Ruling 332 (amends 330): a 404 is a dead token only when Google says UNREGISTERED.
    if (res.status === 404 && errorCode(text) === 'UNREGISTERED') return { status: 'gone' };
    if (res.status === 400 && namesToken(text)) return { status: 'gone' };
    if (res.status === 401 || res.status === 403) {
      this.cached = null;
      return { status: 'failed', reason: 'credentials', refused: true };
    }
    const after = retryAfterSeconds(res.headers.get('retry-after'), this.now());
    return {
      status: 'failed',
      reason: `http_${res.status}`,
      ...(after !== undefined && { retryAfterSeconds: after }),
    };
  }
}

/** The FCM error code in an error body's details (`google.firebase.fcm.v1.FcmError`), if any. */
function errorCode(text: string): string | null {
  try {
    const details = (JSON.parse(text) as { error?: { details?: unknown } } | null)?.error?.details;
    if (!Array.isArray(details)) return null;
    for (const d of details as { errorCode?: unknown }[])
      if (typeof d?.errorCode === 'string') return d.errorCode;
  } catch {
    return null;
  }
  return null;
}

/** A 400 whose error is about the token (INVALID_ARGUMENT on message.token, or UNREGISTERED). */
function namesToken(text: string): boolean {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return false;
  }
  const details = (j as { error?: { details?: unknown } } | null)?.error?.details;
  if (!Array.isArray(details)) return false;
  return details.some((d: unknown) => {
    const x = d as {
      errorCode?: unknown;
      fieldViolations?: { field?: unknown }[];
    } | null;
    if (x === null || typeof x !== 'object') return false;
    if (x.errorCode === 'UNREGISTERED') return true;
    return (
      Array.isArray(x.fieldViolations) &&
      x.fieldViolations.some((f) => f?.field === 'message.token')
    );
  });
}
