import 'reflect-metadata';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { DestinationStream } from 'pino';
import { AppModule } from './app.module.js';
import type { AppConfig } from './config.js';
import { ErrorsFilter, sendError } from './errors.filter.js';
import { createLogger } from './logger.js';
import { resolveRequestId } from './request-id.js';
import { registerSecurityHooks } from './security.hooks.js';

export async function buildApp(
  cfg: AppConfig,
  opts: { logDestination?: DestinationStream } = {},
): Promise<NestFastifyApplication> {
  const log = createLogger(opts.logDestination, process.env['LOG_LEVEL'] ?? 'info');
  const adapter = new FastifyAdapter({
    loggerInstance: log,
    bodyLimit: 1_048_576,
    // Bad URL / bad content type are raised before hooks run: keep the envelope.
    frameworkErrors: (err: FastifyError, req: FastifyRequest, reply: FastifyReply) =>
      sendError(err, req, reply, log),
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
      resolveRequestId(req.headers['x-request-id']),
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(cfg, log),
    adapter,
    { logger: false },
  );
  app.setGlobalPrefix('v1');
  app.useGlobalFilters(new ErrorsFilter(log));

  const fastify = adapter.getInstance();
  await fastify.register(helmet, {
    global: true,
    hsts: { maxAge: 31536000, includeSubDomains: true },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });
  registerSecurityHooks(fastify, cfg.portalOrigins);

  await app.init();
  await fastify.ready();
  return app;
}
