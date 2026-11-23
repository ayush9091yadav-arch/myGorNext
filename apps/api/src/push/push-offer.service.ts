import { PUSH_HEARTBEAT_STALE_MINUTES, type PushChannel } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { SessionData } from '../auth/session.store.js';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';

export interface PushOffer {
  offered: boolean;
  mode: 'live' | 'fake';
  vapidPublicKey: string | null;
}

const NOT_OFFERED: PushOffer = { offered: false, mode: 'live', vapidPublicKey: null };
const CACHE_MS = 30_000;

/**
 * Ruling 314: push is offered on a channel only while the API setting is on and the worker's
 * heartbeat (`core.push_channel`) is under 5 minutes old with mode `live` (or `fake` outside
 * production); a live web channel also needs the VAPID public key. Read through the auth pool,
 * cached 30 s; a failed read answers "not offered" and is tried again on the next call.
 */
@Injectable()
export class PushOfferService {
  private cache: { at: number; rows: Map<PushChannel, Row> } | null = null;

  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** The caller's own channel: a bearer session is the app, a cookie session the web. */
  channelOf(s: Pick<SessionData, 'transport'>): PushChannel {
    return s.transport === 'bearer' ? 'app' : 'web';
  }

  /** Forget the cached heartbeat (tests). */
  clear(): void {
    this.cache = null;
  }

  async for(channel: PushChannel): Promise<PushOffer> {
    if (!(channel === 'app' ? this.cfg.push.app : this.cfg.push.web)) return NOT_OFFERED;
    const rows = await this.rows();
    const r = rows?.get(channel);
    if (r === undefined || !r.fresh) return NOT_OFFERED;
    if (r.mode === 'fake') {
      if (!this.cfg.push.allowFake) return NOT_OFFERED;
      return {
        offered: true,
        mode: 'fake',
        vapidPublicKey: channel === 'web' ? r.publicKey : null,
      };
    }
    if (r.mode !== 'live') return NOT_OFFERED;
    if (channel === 'web' && r.publicKey === null) return NOT_OFFERED;
    return { offered: true, mode: 'live', vapidPublicKey: channel === 'web' ? r.publicKey : null };
  }

  /** True when push is offered on either channel (the alert settings answer then). */
  async anyOffered(): Promise<boolean> {
    return (await this.for('app')).offered || (await this.for('web')).offered;
  }

  private async rows(): Promise<Map<PushChannel, Row> | null> {
    const now = Date.now();
    if (this.cache !== null && now - this.cache.at < CACHE_MS) return this.cache.rows;
    try {
      const r = await this.infra.authPool.query<{
        channel: PushChannel;
        mode: 'off' | 'fake' | 'live';
        public_key: string | null;
        fresh: boolean;
      }>(
        `SELECT channel, mode, public_key,
                seen_at > now() - make_interval(mins => $1) AS fresh
           FROM core.push_channel`,
        [PUSH_HEARTBEAT_STALE_MINUTES],
      );
      const rows = new Map<PushChannel, Row>(
        r.rows.map((x) => [x.channel, { mode: x.mode, publicKey: x.public_key, fresh: x.fresh }]),
      );
      this.cache = { at: now, rows };
      return rows;
    } catch (err) {
      this.log.warn(
        { reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'push heartbeat read failed',
      );
      return null;
    }
  }
}

interface Row {
  mode: 'off' | 'fake' | 'live';
  publicKey: string | null;
  fresh: boolean;
}
