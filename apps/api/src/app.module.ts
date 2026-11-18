import { type DynamicModule, Module, type ModuleMetadata } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Logger } from 'pino';
import { PersonVersionCache } from './auth/person-version.cache.js';
import { SessionRate } from './auth/session-rate.js';
import { SessionGuard } from './auth/session.guard.js';
import { SessionStore } from './auth/session.store.js';
import {
  CloudflareTurnstileVerifier,
  FakeTurnstileVerifier,
  TURNSTILE,
  type TurnstileVerifier,
} from './auth/turnstile.js';
import type { AppConfig } from './config.js';
import { HealthController } from './health.controller.js';
import { HomeController } from './home/home.controller.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from './infra.js';
import { DealerDb } from './scope/dealer-db.service.js';

@Module({})
export class AppModule {
  static register(
    cfg: AppConfig,
    log: Logger,
    clock: Clock,
    imports: ModuleMetadata['imports'] = [],
  ): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports,
      controllers: [HealthController, HomeController],
      providers: [
        { provide: CONFIG, useValue: cfg },
        { provide: LOGGER, useValue: log },
        { provide: CLOCK, useValue: clock },
        Infra,
        SessionStore,
        SessionRate,
        PersonVersionCache,
        DealerDb,
        { provide: TURNSTILE, useValue: turnstileFor(cfg, log) },
        { provide: APP_GUARD, useClass: SessionGuard },
      ],
      exports: [
        CONFIG,
        LOGGER,
        CLOCK,
        Infra,
        SessionStore,
        PersonVersionCache,
        DealerDb,
        TURNSTILE,
      ],
    };
  }
}

/** loadConfig already refuses `fake` outside development/test and cloudflare without a secret. */
function turnstileFor(cfg: AppConfig, log: Logger): TurnstileVerifier {
  const t = cfg.turnstile;
  if (t.mode === 'fake') return new FakeTurnstileVerifier();
  return new CloudflareTurnstileVerifier({ secret: t.secret ?? '', hostnames: t.hostnames, log });
}
