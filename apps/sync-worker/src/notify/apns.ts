import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, constants, type ClientHttp2Session } from 'node:http2';
import { APNS_TOKEN_RE } from '@mygronext/shared';
import {
  type PushNote,
  type PushOutcome,
  type PushTarget,
  pushImageAllowed,
  retryAfterSeconds,
} from './push-sender.js';

/**
 * iPhone pushes straight to Apple (Ruling 328): APNs over HTTP/2 with a provider JWT (ES256,
 * the `.p8` key) renewed every 50 minutes (Apple refuses one older than an hour). HTTP/2 never
 * follows a redirect. Dead tokens come back in the answer (Ruling 330): 410 Unregistered, 400
 * BadDeviceToken or DeviceTokenNotForTopic.
 */

export const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
} as const;
const JWT_LIFE_MS = 50 * 60_000;
const TIMEOUT_MS = 10_000;

export interface ApnsRequest {
  authority: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}
export interface ApnsResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}
export type ApnsTransport = (r: ApnsRequest) => Promise<ApnsResponse>;

export interface ApnsOptions {
  keyPem: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  env: 'production' | 'sandbox';
  imageHosts?: readonly string[];
  transport?: ApnsTransport;
  now?: () => number;
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export class ApnsSender {
  private readonly key: KeyObject;
  private readonly transport: ApnsTransport;
  private readonly now: () => number;
  private jwt: { token: string; at: number } | null = null;

  constructor(private readonly o: ApnsOptions) {
    this.key = createPrivateKey(o.keyPem);
    this.transport = o.transport ?? http2Transport();
    this.now = o.now ?? Date.now;
  }

  /** The provider token, made again after 50 minutes (exported for tests). */
  providerToken(): string {
    const now = this.now();
    if (this.jwt !== null && now - this.jwt.at < JWT_LIFE_MS) return this.jwt.token;
    const head = b64url(JSON.stringify({ alg: 'ES256', kid: this.o.keyId }));
    const claims = b64url(JSON.stringify({ iss: this.o.teamId, iat: Math.floor(now / 1000) }));
    const sig = sign('sha256', Buffer.from(`${head}.${claims}`), {
      key: this.key,
      dsaEncoding: 'ieee-p1363',
    });
    this.jwt = { token: `${head}.${claims}.${b64url(sig)}`, at: now };
    return this.jwt.token;
  }

  private payload(note: PushNote): string {
    const image =
      note.image !== undefined && pushImageAllowed(note.image, this.o.imageHosts ?? [])
        ? note.image
        : undefined;
    return JSON.stringify({
      aps: {
        alert: { title: note.title, body: note.body },
        sound: 'default',
        ...(image !== undefined && { 'mutable-content': 1 }),
      },
      n: note.data.n,
      firm: note.data.firm,
      ...(image !== undefined && { image }),
    });
  }

  async send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]> {
    const body = this.payload(note);
    const out: PushOutcome[] = [];
    for (const t of targets) out.push(await this.one(t, note, body));
    return out;
  }

  private async one(t: PushTarget, note: PushNote, body: string): Promise<PushOutcome> {
    if (t.platform !== 'ios' || t.token === undefined || !APNS_TOKEN_RE.test(t.token))
      return { status: 'gone' };
    let res: ApnsResponse;
    try {
      res = await this.transport({
        authority: APNS_HOSTS[this.o.env],
        path: `/3/device/${t.token}`,
        headers: {
          authorization: `bearer ${this.providerToken()}`,
          'apns-topic': this.o.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': note.marketing ? '5' : '10',
          'apns-expiration': String(Math.floor(this.now() / 1000) + note.ttlSeconds),
          'apns-collapse-id': note.data.n,
          'content-type': 'application/json',
        },
        body,
      });
    } catch {
      return { status: 'failed', reason: 'network' };
    }
    if (res.status === 200) return { status: 'ok' };
    const reason = apnsReason(res.body);
    if (res.status === 410) return { status: 'gone' };
    if (res.status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))
      return { status: 'gone' };
    if (res.status === 401 || res.status === 403) {
      this.jwt = null;
      return { status: 'failed', reason: 'credentials', refused: true };
    }
    const after = retryAfterSeconds(res.headers['retry-after'], this.now());
    return {
      status: 'failed',
      reason: `http_${res.status}`,
      ...(after !== undefined && { retryAfterSeconds: after }),
    };
  }
}

function apnsReason(body: string): string | null {
  try {
    const r = (JSON.parse(body) as { reason?: unknown }).reason;
    return typeof r === 'string' ? r : null;
  } catch {
    return null;
  }
}

/**
 * The real transport: one HTTP/2 session per Apple host, opened again when it closes. Only the
 * two Apple hosts are ever contacted.
 */
export function http2Transport(): ApnsTransport {
  const sessions = new Map<string, ClientHttp2Session>();
  const session = (authority: string): ClientHttp2Session => {
    const s = sessions.get(authority);
    if (s !== undefined && !s.closed && !s.destroyed) return s;
    const c = connect(authority);
    c.on('error', () => sessions.delete(authority));
    c.on('close', () => sessions.delete(authority));
    c.on('goaway', () => sessions.delete(authority));
    c.unref();
    sessions.set(authority, c);
    return c;
  };
  return (r) =>
    new Promise<ApnsResponse>((resolve, reject) => {
      if (!(Object.values(APNS_HOSTS) as string[]).includes(r.authority)) {
        reject(new Error('not an APNs host'));
        return;
      }
      let req;
      try {
        req = session(r.authority).request({
          [constants.HTTP2_HEADER_METHOD]: 'POST',
          [constants.HTTP2_HEADER_PATH]: r.path,
          ...r.headers,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error('http2'));
        return;
      }
      req.setTimeout(TIMEOUT_MS, () => req.close(constants.NGHTTP2_CANCEL));
      let status = 0;
      const headers: Record<string, string | undefined> = {};
      let text = '';
      req.on('response', (h) => {
        status = Number(h[constants.HTTP2_HEADER_STATUS] ?? 0);
        const ra = h['retry-after'];
        if (typeof ra === 'string') headers['retry-after'] = ra;
      });
      req.setEncoding('utf8');
      req.on('data', (c: string) => {
        if (text.length < 4096) text += c;
      });
      req.on('end', () => {
        if (status === 0) reject(new Error('no answer'));
        else resolve({ status, headers, body: text });
      });
      req.on('error', () => reject(new Error('http2')));
      req.end(r.body);
    });
}
