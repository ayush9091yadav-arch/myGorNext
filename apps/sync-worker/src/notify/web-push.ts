import webpush from 'web-push';
import { webPushEndpointProblem } from '@mygronext/shared';
import {
  type PushNote,
  type PushOutcome,
  type PushSender,
  type PushTarget,
  retryAfterSeconds,
} from './push-sender.js';

/**
 * Browser pushes with VAPID (Ruling 308): the `web-push` library encrypts the payload
 * (aes128gcm) and signs the VAPID header. The endpoint is checked again before every send
 * (Ruling 309): one that is not a known browser push service is never contacted and its
 * subscription goes. The library uses one https.request and follows no redirect, so a 3xx is a
 * failure like any other non-2xx answer. Its error objects carry the endpoint, so they are never
 * logged or kept: only the status code is read.
 */

export type WebPushTransport = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: webpush.RequestOptions,
) => Promise<{ statusCode: number }>;

export interface VapidOptions {
  publicKey: string;
  privateKey: string;
  subject: string;
  /** Mode fake allows the fake host (development and test only). */
  allowFake: boolean;
  transport?: WebPushTransport;
  now?: () => number;
}

export class VapidWebPushSender implements PushSender {
  readonly channel = 'web' as const;
  private readonly transport: WebPushTransport;
  private readonly now: () => number;

  constructor(private readonly o: VapidOptions) {
    this.transport = o.transport ?? ((s, p, opt) => webpush.sendNotification(s, p, opt));
    this.now = o.now ?? Date.now;
  }

  async send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]> {
    const out: PushOutcome[] = [];
    for (const t of targets) out.push(await this.one(t, note));
    return out;
  }

  private async one(t: PushTarget, note: PushNote): Promise<PushOutcome> {
    if (
      t.platform !== 'web' ||
      t.endpoint === undefined ||
      t.p256dh === undefined ||
      t.auth === undefined ||
      webPushEndpointProblem(t.endpoint, this.o.allowFake) !== null
    )
      return { status: 'gone' };
    // The image is never carried by a web push (Ruling 331).
    const payload = JSON.stringify({
      title: note.title,
      body: note.body,
      n: note.data.n,
      firm: note.data.firm,
    });
    let status: number | undefined;
    let retryAfter: string | undefined;
    try {
      status = (
        await this.transport(
          { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
          payload,
          {
            vapidDetails: {
              subject: this.o.subject,
              publicKey: this.o.publicKey,
              privateKey: this.o.privateKey,
            },
            TTL: note.ttlSeconds,
            urgency: note.marketing ? 'low' : 'normal',
            topic: note.data.n.replaceAll('-', ''),
            timeout: 10_000,
            contentEncoding: 'aes128gcm',
          },
        )
      ).statusCode;
    } catch (err) {
      const e = err as { statusCode?: unknown; headers?: Record<string, unknown> } | null;
      status = typeof e?.statusCode === 'number' ? e.statusCode : undefined;
      const ra = e?.headers?.['retry-after'];
      retryAfter = typeof ra === 'string' ? ra : undefined;
    }
    if (status === undefined) return { status: 'failed', reason: 'network' };
    if (status >= 200 && status <= 202) return { status: 'ok' };
    if (status === 404 || status === 410) return { status: 'gone' };
    if (status === 401 || status === 403)
      return { status: 'failed', reason: 'credentials', refused: true };
    const after = retryAfterSeconds(retryAfter, this.now());
    return {
      status: 'failed',
      reason: `http_${status}`,
      ...(after !== undefined && { retryAfterSeconds: after }),
    };
  }
}
