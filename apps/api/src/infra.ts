import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import pg from 'pg';
import type { Logger } from 'pino';
import type { AppConfig } from './config.js';

export const CONFIG = Symbol('CONFIG');
export const LOGGER = Symbol('LOGGER');
export const CLOCK = Symbol('CLOCK');

/** Injectable time source (ms since epoch) so expiry logic is testable with fake timers. */
export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };

/** Shared connections: one pool per DB role, plus Redis. Later tasks reuse these. */
@Injectable()
export class Infra implements OnModuleDestroy {
  readonly apiPool: pg.Pool;
  readonly authPool: pg.Pool;
  readonly redis: Redis;

  constructor(@Inject(CONFIG) cfg: AppConfig, @Inject(LOGGER) log: Logger) {
    const mk = (name: string, url: string) => {
      const p = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 2000 });
      p.on('error', (err) => log.error({ err, pool: name }, 'idle pg client error'));
      return p;
    };
    this.apiPool = mk('api', cfg.databaseUrlApi);
    this.authPool = mk('auth', cfg.databaseUrlAuth);
    // Security review 30-11: a Redis that stops answering fails each command after 1 s
    // instead of holding the request.
    this.redis = new Redis(cfg.redisUrl, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      commandTimeout: 1000,
    });
    this.redis.on('error', (err: Error) => log.error({ err }, 'redis error'));
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.apiPool.end(), this.authPool.end()]);
    this.redis.disconnect();
  }
}
