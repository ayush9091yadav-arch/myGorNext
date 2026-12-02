import type { NotifyCategory, PushChannel, PushPlatform } from '@mygronext/shared';

/**
 * Push senders (plan 15, Rulings 321, 328, 330). One interface for the app (FCM and APNs,
 * straight to Google and Apple) and the web (VAPID). Nothing here ever logs or returns a token,
 * an endpoint or a key: outcomes carry fixed words only, and callers log subscription ids.
 */

export interface PushTarget {
  subscriptionId: string;
  platform: PushPlatform;
  /** The FCM registration token (android) or the APNs device token (ios). */
  token?: string;
  endpoint?: string;
  p256dh?: string;
  auth?: string;
}

export interface PushNote {
  title: string;
  body: string;
  data: { n: string; firm: string };
  /** Seconds until the notice's 24 hours end (1..86400). */
  ttlSeconds: number;
  marketing: boolean;
  /** Ruling 459: the notice's group; FCM's `channel_id` (the app makes one channel per group). */
  channel?: NotifyCategory;
  /** Ruling 458: the person's unread count for the firm (0-99); web push ignores it. */
  badge?: number;
  /**
   * Ruling 331: an optional picture (https, on a catalogue photo host). A sender drops one that
   * is not; the web never carries it. No notice sets it in plan 15.
   */
  image?: string;
}

export type PushOutcome =
  | { status: 'ok' }
  /** The token is dead: the caller deletes the subscription. */
  | { status: 'gone' }
  /** refused: credentials (raise push_sender_refused); retryAfterSeconds: never retry sooner. */
  | { status: 'failed'; reason: string; refused?: true; retryAfterSeconds?: number };

export interface PushSender {
  readonly channel: PushChannel;
  /** One outcome per target, in order. Never throws for one bad target. */
  send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]>;
}

/** A fixed reason word (the outbox stores `^[a-z_]{1,40}$`). */
export const reasonWord = (s: string): string =>
  s
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z_]/g, '_')
    .slice(0, 40) || 'error';

/** Seconds from a Retry-After header (seconds or an HTTP date), at most an hour; else undefined. */
export function retryAfterSeconds(v: string | null | undefined, now: number): number | undefined {
  if (v === null || v === undefined || v.trim() === '') return undefined;
  const t = v.trim();
  const s = /^\d{1,7}$/.test(t) ? Number(t) : Math.ceil((Date.parse(t) - now) / 1000);
  if (!Number.isFinite(s) || s <= 0) return undefined;
  return Math.min(s, 3600);
}

/** Ruling 331: true when the image is https on one of `hosts`, with no user part or port. */
export function pushImageAllowed(raw: string, hosts: readonly string[]): boolean {
  if (raw.length > 500) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username !== '' || u.password !== '' || u.port !== '') return false;
  return hosts.map((h) => h.toLowerCase()).includes(u.hostname.toLowerCase());
}

export interface FakePush {
  subscriptionId: string;
  platform: PushPlatform;
  title: string;
  body: string;
  data: { n: string; firm: string };
  image?: string;
  /** Ruling 459 and 458: what the app sender gets (the fake keeps them so tests can see them). */
  channel?: NotifyCategory;
  badge?: number;
  at: string;
}

/** In-memory sender for tests and local development (`/dev/push`; never in production). */
export class FakePushSender implements PushSender {
  readonly pushes: FakePush[] = [];
  private readonly outcomes = new Map<string, PushOutcome>();
  private throwing: Error | null = null;

  constructor(
    nodeEnv: string | undefined,
    readonly channel: PushChannel,
  ) {
    if (nodeEnv !== 'development' && nodeEnv !== 'test')
      throw new Error('FakePushSender is allowed only in development or test');
  }

  /** Sends to this subscription answer `outcome` (null: they work again). */
  failFor(subscriptionId: string, outcome: PushOutcome | null): void {
    if (outcome === null) this.outcomes.delete(subscriptionId);
    else this.outcomes.set(subscriptionId, outcome);
  }

  /** Every send throws `err` (null: it works again). */
  throwOnSend(err: Error | null): void {
    this.throwing = err;
  }

  /** The last `n` pushes, oldest first. */
  recent(n = 20): FakePush[] {
    return this.pushes.slice(-n);
  }

  send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]> {
    if (this.throwing !== null) return Promise.reject(this.throwing);
    return Promise.resolve(
      targets.map((t) => {
        const o = this.outcomes.get(t.subscriptionId);
        if (o !== undefined) return o;
        this.pushes.push({
          subscriptionId: t.subscriptionId,
          platform: t.platform,
          title: note.title,
          body: note.body,
          data: { ...note.data },
          ...(note.image !== undefined && { image: note.image }),
          ...(note.channel !== undefined && { channel: note.channel }),
          ...(note.badge !== undefined && { badge: note.badge }),
          at: new Date().toISOString(),
        });
        return { status: 'ok' as const };
      }),
    );
  }
}

/** The app channel: Android targets to FCM, iPhone targets to APNs, outcomes in order. */
export class DirectAppPushSender implements PushSender {
  readonly channel = 'app' as const;

  constructor(
    private readonly fcm: Pick<PushSender, 'send'>,
    private readonly apns: Pick<PushSender, 'send'>,
  ) {}

  async send(targets: readonly PushTarget[], note: PushNote): Promise<PushOutcome[]> {
    const out: PushOutcome[] = targets.map(() => ({ status: 'failed', reason: 'platform' }));
    const run = async (platform: 'android' | 'ios', s: Pick<PushSender, 'send'>) => {
      const idx = targets.flatMap((t, i) => (t.platform === platform ? [i] : []));
      if (idx.length === 0) return;
      let res: PushOutcome[];
      try {
        res = await s.send(
          idx.map((i) => targets[i] as PushTarget),
          note,
        );
      } catch {
        res = idx.map(() => ({ status: 'failed', reason: 'sender_error' }));
      }
      idx.forEach((i, k) => {
        out[i] = res[k] ?? { status: 'failed', reason: 'sender_error' };
      });
    };
    await Promise.all([run('android', this.fcm), run('ios', this.apns)]);
    return out;
  }
}
