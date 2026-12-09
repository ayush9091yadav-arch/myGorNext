import { type DynamicModule, Module, type ModuleMetadata } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Logger } from 'pino';
import { AccountDeletionModule } from './account-deletion/account-deletion.module.js';
import { AccountModule } from './account/account.module.js';
import { AppUpdatesController } from './app-updates/app-updates.controller.js';
import { AnnouncementsController } from './announcements/announcements.controller.js';
import { CatalogueModule } from './catalogue/catalogue.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { SchemesModule } from './schemes/schemes.module.js';
import { TeamModule } from './team/team.module.js';
import { IdentityRepo } from './auth/identity.repo.js';
import { LoginTicketStore } from './auth/login-ticket.store.js';
import { LoginController } from './auth/login.controller.js';
import { LoginService } from './auth/login.service.js';
import { AbroadUse } from './auth/abroad-use.js';
import { PersonVersionCache } from './auth/person-version.cache.js';
import { ReviewLogin } from './auth/review-login.js';
import { DemoFirms } from './scope/demo-firms.js';
import { SessionRate } from './auth/session-rate.js';
import { SessionGuard } from './auth/session.guard.js';
import { SessionStore } from './auth/session.store.js';
import { TrustedDeviceRepo } from './auth/trusted-device.repo.js';
import {
  CloudflareTurnstileVerifier,
  FakeTurnstileVerifier,
  TURNSTILE,
  type TurnstileVerifier,
} from './auth/turnstile.js';
import { AttestController } from './auth/attest/attest.controller.js';
import { appleRootProvider, AttestService } from './auth/attest/attest.service.js';
import {
  GooglePlayIntegrityDecoder,
  NoPlayIntegrityDecoder,
  PLAY_DECODER,
  type PlayIntegrityDecoder,
} from './auth/attest/play-integrity.js';
import type { AppConfig } from './config.js';
import { HealthController } from './health.controller.js';
import { HomeController } from './home/home.controller.js';
import { MeController } from './me/me.controller.js';
import { ContactController } from './public/contact.controller.js';
import { SlidesController } from './public/slides.controller.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from './infra.js';
import { DealerDb } from './scope/dealer-db.service.js';
import { EventsController } from './usage/events.controller.js';
import { UsageEvents } from './usage/usage-events.service.js';
import { PushOfferService } from './push/push-offer.service.js';
import { PushModule } from './push/push.module.js';
import { PushRepo } from './push/push.repo.js';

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
      imports: [
        AccountDeletionModule,
        AccountModule,
        CatalogueModule,
        NotificationsModule,
        OrdersModule,
        PushModule,
        SchemesModule,
        TeamModule,
        ...(imports ?? []),
      ],
      controllers: [
        AnnouncementsController,
        AppUpdatesController,
        AttestController,
        EventsController,
        HealthController,
        HomeController,
        LoginController,
        MeController,
        ContactController,
        SlidesController,
      ],
      providers: [
        { provide: CONFIG, useValue: cfg },
        { provide: LOGGER, useValue: log },
        { provide: CLOCK, useValue: clock },
        Infra,
        SessionStore,
        SessionRate,
        PersonVersionCache,
        AbroadUse,
        ReviewLogin,
        DemoFirms,
        DealerDb,
        IdentityRepo,
        LoginTicketStore,
        TrustedDeviceRepo,
        LoginService,
        UsageEvents,
        PushOfferService,
        PushRepo,
        { provide: TURNSTILE, useValue: turnstileFor(cfg, log) },
        { provide: PLAY_DECODER, useValue: playDecoderFor(cfg) },
        appleRootProvider,
        AttestService,
        { provide: APP_GUARD, useClass: SessionGuard },
      ],
      exports: [
        CONFIG,
        LOGGER,
        CLOCK,
        Infra,
        SessionStore,
        PersonVersionCache,
        ReviewLogin,
        DemoFirms,
        DealerDb,
        TURNSTILE,
        UsageEvents,
        PushOfferService,
        PushRepo,
      ],
    };
  }
}

/** loadConfig already refuses `fake` outside development/test and cloudflare without a secret. */
function turnstileFor(cfg: AppConfig, log: Logger): TurnstileVerifier {
  const t = cfg.turnstile;
  if (t.mode === 'fake') return new FakeTurnstileVerifier();
  const v = new CloudflareTurnstileVerifier({
    secret: t.secret ?? '',
    hostnames: t.hostnames,
    log,
  });
  v.keepWarm();
  return v;
}

/** Ruling 533: Google's decoder when Play Integrity is set up, else one that always says "cannot ask". */
function playDecoderFor(cfg: AppConfig): PlayIntegrityDecoder {
  const a = cfg.attest.android;
  if (a === undefined) return new NoPlayIntegrityDecoder();
  return new GooglePlayIntegrityDecoder({ keyFile: a.keyFile, packageName: a.packageName });
}
