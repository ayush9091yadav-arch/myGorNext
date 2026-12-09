import { createHash } from 'node:crypto';
import {
  FAKE_APP_TOKEN_PREFIX,
  PushStateResponse,
  PushSubscriptionBody,
  PushSyncBody,
  pushTokenOf,
  webPushEndpointProblem,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { CurrentSession, requestSid } from '../auth/session.guard.js';
import { type SessionData, SessionStore } from '../auth/session.store.js';
import { Infra, LOGGER } from '../infra.js';
import { RequirePermission } from '../scope/permission.decorator.js';
import { type PushOffer, PushOfferService } from './push-offer.service.js';
import { PushRepo } from './push.repo.js';

const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });
const badRequest = () =>
  new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
const unsupported = () =>
  new UnprocessableEntityException({
    code: 'push_unsupported',
    message: 'This browser cannot get notifications',
  });
const hashOf = (b: PushSubscriptionBody): Buffer =>
  createHash('sha256').update(pushTokenOf(b)).digest();
/** Ruling 309: one alert a day per unknown host. */
/** One key for the code (Ruling 334). */
export const UNKNOWN_HOST_KEY = 'push-unknown-host';
const UNKNOWN_HOST_SECONDS = 86_400;

/**
 * Push on this device (plan 15, Rulings 309, 311-314). Every route answers 404 unless push is
 * offered on the caller's own channel (a bearer session is the app, a cookie session the web).
 * A row is tied to the session's trusted device. The body, the token and its hash are never
 * logged and never answered.
 */
@Controller('push')
export class PushController {
  constructor(
    @Inject(PushRepo) private readonly repo: PushRepo,
    @Inject(PushOfferService) private readonly offer: PushOfferService,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private async gate(s: SessionData): Promise<PushOffer> {
    const o = await this.offer.for(this.offer.channelOf(s));
    if (!o.offered) throw notFound();
    return o;
  }

  @Get('subscription')
  @RequirePermission('notifications.view')
  async state(@CurrentSession() s: SessionData): Promise<PushStateResponse> {
    const o = await this.gate(s);
    return PushStateResponse.parse({
      data: {
        on: await this.repo.hasDevice(s.personId, s.deviceId),
        mode: o.mode,
        vapidPublicKey: o.vapidPublicKey,
      },
    });
  }

  @Put('subscription')
  @RequirePermission('notifications.view')
  @HttpCode(200)
  async put(
    @CurrentSession() s: SessionData,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
  ): Promise<PushStateResponse> {
    const o = await this.gate(s);
    const parsed = PushSubscriptionBody.safeParse(raw);
    if (!parsed.success) throw badRequest();
    const b = parsed.data;
    await this.check(s, o, b);
    await this.repo.put(s.personId, s.deviceId, b, hashOf(b));
    // Ruling 312 (bug hunt 09-12-2026, M3): a log out (this device, or everywhere) that ran while
    // this registration was on its way removed the push rows before this one was written. A
    // device with no live session must not keep getting pushes: take the row out again. A sid
    // replaced by a firm switch is still the same live session (Ruling 543).
    const cred = requestSid(req);
    if (cred === null || !(await this.sessions.alive(cred.sid))) {
      await this.repo.removeDevice(s.personId, s.deviceId);
      throw new UnauthorizedException({
        code: 'unauthenticated',
        message: 'Authentication required',
      });
    }
    await this.audit(s, 'push.on', { platform: b.platform }, req);
    return PushStateResponse.parse({
      data: { on: true, mode: o.mode, vapidPublicKey: o.vapidPublicKey },
    });
  }

  /** Ruling 313: what the device holds now; never creates a row. */
  @Post('subscription/sync')
  @RequirePermission('notifications.view')
  @HttpCode(200)
  async sync(@CurrentSession() s: SessionData, @Body() raw: unknown): Promise<PushStateResponse> {
    const o = await this.gate(s);
    const parsed = PushSyncBody.safeParse(raw);
    if (!parsed.success) throw badRequest();
    const b = 'none' in parsed.data ? null : parsed.data;
    if (b !== null) await this.check(s, o, b);
    const on = await this.repo.sync(s.personId, s.deviceId, b, b === null ? null : hashOf(b));
    return PushStateResponse.parse({
      data: { on, mode: o.mode, vapidPublicKey: o.vapidPublicKey },
    });
  }

  @Delete('subscription')
  @RequirePermission('notifications.view')
  @HttpCode(204)
  async remove(@CurrentSession() s: SessionData, @Req() req: FastifyRequest): Promise<void> {
    await this.gate(s);
    if (await this.repo.removeDevice(s.personId, s.deviceId))
      await this.audit(s, 'push.off', {}, req);
  }

  /** The platform matches the transport; a web endpoint names a known push service (309). */
  private async check(s: SessionData, o: PushOffer, b: PushSubscriptionBody): Promise<void> {
    if ((b.platform === 'web') !== (s.transport === 'cookie')) throw badRequest();
    if (b.platform === 'web') {
      const problem = webPushEndpointProblem(b.endpoint, o.mode === 'fake');
      if (problem === 'host') await this.unknownHost(b.endpoint);
      if (problem !== null) throw unsupported();
      return;
    }
    // A fake token works only against the fake sender, and never reaches Google or Apple.
    if (b.token.startsWith(FAKE_APP_TOKEN_PREFIX) !== (o.mode === 'fake')) throw badRequest();
  }

  /**
   * The host name only, never the path; at most once a day in total (Ruling 334), whatever the
   * host, so a signed-in caller cannot flood the alert recipients with made-up hosts. The first
   * host of the day is the one named.
   */
  private async unknownHost(endpoint: string): Promise<void> {
    const host = /^[^:]+:\/\/([^/?#]*)/.exec(endpoint)?.[1]?.toLowerCase().slice(0, 253) ?? '';
    if (!/^[a-z0-9.-]+$/.test(host)) return;
    try {
      const first = await this.infra.redis.set(
        UNKNOWN_HOST_KEY,
        '1',
        'EX',
        UNKNOWN_HOST_SECONDS,
        'NX',
      );
      if (first !== 'OK') return;
      await this.infra.authPool.query(
        `INSERT INTO audit.alert (severity, code, detail) VALUES (3, 'push_unknown_host', $1)`,
        [{ host }],
      );
    } catch (err) {
      this.log.warn(
        { reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'push host alert failed',
      );
    }
  }

  private async audit(
    s: SessionData,
    action: string,
    detail: Record<string, string>,
    req: FastifyRequest,
  ): Promise<void> {
    await this.infra.authPool.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [s.personId, s.firmId, action, { ...detail, sessionDeviceId: s.deviceId }, String(req.id)],
    );
  }
}
