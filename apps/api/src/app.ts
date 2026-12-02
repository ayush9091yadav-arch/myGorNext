import 'reflect-metadata';
import { Transform } from 'node:stream';
import fastifyCookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyError, FastifyReply, FastifyRequest, preParsingHookHandler } from 'fastify';
import type { ModuleMetadata } from '@nestjs/common';
import type { DestinationStream } from 'pino';
import { ORDER_ISSUE_BODY_LIMIT } from '@mygronext/shared';
import { AppModule } from './app.module.js';
import { registerAppVersionHook } from './app-version.hook.js';
import type { AppConfig } from './config.js';
import { ErrorsFilter, sendError } from './errors.filter.js';
import { systemClock, type Clock } from './infra.js';
import { createLogger } from './logger.js';
import { registerEtagHook } from './etag.hook.js';
import { createRouteRecorder } from './routes.js';
import { resolveRequestId } from './request-id.js';
import { registerSecurityHooks } from './security.hooks.js';

export interface BuildOptions {
  logDestination?: DestinationStream;
  /** Time source for session/cache expiry; defaults to Date.now. */
  clock?: Clock;
  /** Extra Nest modules (tests register probe routes here). */
  imports?: ModuleMetadata['imports'];
}

const routesByApp = new WeakMap<object, string[]>();

/** The one route that needs the exact request bytes (X-Hub-Signature-256, Ruling 193). */
const RAW_BODY_ROUTE = '/v1/public/whatsapp';

/**
 * Security review 30-11: the raw body is kept for the WhatsApp webhook only (was every
 * request). The bytes pass through unchanged on their way to the JSON parser; the copy is
 * `req.rawBody` once the whole body has been read.
 */
const keepRawBody: preParsingHookHandler = (req, _reply, payload, done) => {
  const chunks: Buffer[] = [];
  const tee = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      chunks.push(chunk);
      cb(null, chunk);
    },
    flush(cb) {
      (req as FastifyRequest & { rawBody?: Buffer }).rawBody = Buffer.concat(chunks);
      cb();
    },
  });
  payload.on('error', (err) => tee.destroy(err));
  done(null, payload.pipe(tee));
};

/** Every `METHOD /url` the app registered (HEAD/OPTIONS dropped), sorted. */
export function listRoutes(app: NestFastifyApplication): string[] {
  return [...(routesByApp.get(app) ?? [])].sort();
}

export async function buildApp(
  cfg: AppConfig,
  opts: BuildOptions = {},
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
  // Must be registered before Nest registers its routes (during app.init()).
  const recorder = createRouteRecorder();
  adapter.getInstance().addHook('onRoute', recorder.onRoute);
  // Ruling 405: a request for help may carry up to 4 photos; only that route takes more than 1 MB.
  adapter.getInstance().addHook('onRoute', (route) => {
    if (route.method === 'POST' && route.url === '/v1/orders/:id/issues')
      route.bodyLimit = ORDER_ISSUE_BODY_LIMIT;
    if (route.method === 'POST' && route.url === RAW_BODY_ROUTE)
      route.preParsing = [
        ...(route.preParsing === undefined ? [] : [route.preParsing].flat()),
        keepRawBody,
      ];
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(cfg, log, opts.clock ?? systemClock, opts.imports),
    adapter,
    // No rawBody here: only the WhatsApp webhook keeps it (keepRawBody above).
    { logger: false },
  );
  routesByApp.set(app, recorder.routes);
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
  // Ruling 225: after the security hooks (request id, no-store), before every guard and route.
  registerAppVersionHook(fastify, cfg.minAppVersion);
  // Ruling 396: ETag and 304 on the read-only JSON reads the apps cache.
  registerEtagHook(fastify);
  // Parses the Cookie header for SessionGuard; no secret: the sid is unsigned random bits.
  await fastify.register(fastifyCookie);

  await app.init();
  await fastify.ready();
  return app;
}
