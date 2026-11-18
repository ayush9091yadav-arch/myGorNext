import { type DynamicModule, Module } from '@nestjs/common';
import type { Logger } from 'pino';
import type { AppConfig } from './config.js';
import { HealthController } from './health.controller.js';
import { CONFIG, Infra, LOGGER } from './infra.js';

@Module({})
export class AppModule {
  static register(cfg: AppConfig, log: Logger): DynamicModule {
    return {
      module: AppModule,
      global: true,
      controllers: [HealthController],
      providers: [{ provide: CONFIG, useValue: cfg }, { provide: LOGGER, useValue: log }, Infra],
      exports: [CONFIG, LOGGER, Infra],
    };
  }
}
