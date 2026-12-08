import {
  DEVICE_COOKIE,
  DEVICE_TOKEN_HEADER,
  LOGIN_COOKIE,
  LOGIN_FLOW_HEADER,
  type LoginClient,
  LoginCompleteBody,
  type LoginStep,
  OTP_LENGTH,
  OTP_RESEND_SECONDS,
  OtpRequestBody,
  type OtpRequestResponse,
  OtpVerifyBody,
  SESSION_COOKIE,
} from '@mygronext/shared';
import { BrandView } from '../scope/brand-view.js';
import { UsageEvents } from '../usage/usage-events.service.js';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppConfig } from '../config.js';
import { CONFIG, LOGGER } from '../infra.js';
import { PushRepo } from '../push/push.repo.js';
import { Public, RequirePermission } from '../scope/permission.decorator.js';
import { LOGIN_TICKET_TTL_S } from './login-ticket.store.js';
import { type LoginContext, type LoginResult, LoginService } from './login.service.js';
import { city, clientIp, country } from './request-context.js';
import { CLEAR_SESSION_COOKIE, CurrentSession, requestSid } from './session.guard.js';
import { SESSION_COOKIE_OPTIONS, type SessionData, SessionStore } from './session.store.js';

/** __Host- rules: Secure, Path=/, no Domain; never readable by page scripts. */
const HOST_COOKIE = SESSION_COOKIE_OPTIONS;
const DEVICE_COOKIE_MAX_AGE_S = 90 * 24 * 3600;

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.infer<S> {
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
  return r.data;
}

const single = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' ? v : undefined;

/** The login-flow secret: the web sends it as a cookie, the app as X-Login-Flow. */
function flowSecretOf(req: FastifyRequest, client: LoginClient): string | undefined {
  return client === 'web' ? req.cookies[LOGIN_COOKIE] : single(req.headers[LOGIN_FLOW_HEADER]);
}

/** The trusted-device token: the web sends it as a cookie, the app as X-Device-Token. */
function deviceTokenOf(req: FastifyRequest, client: LoginClient): string | undefined {
  return client === 'web' ? req.cookies[DEVICE_COOKIE] : single(req.headers[DEVICE_TOKEN_HEADER]);
}

const OTP_ACCEPTED = { resendAfterSeconds: OTP_RESEND_SECONDS, codeLength: OTP_LENGTH } as const;

/** Partner portal login (security design §2-§4). Every route but logout is public. */
@Controller('auth')
export class LoginController {
  constructor(
    @Inject(LoginService) private readonly login: LoginService,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(UsageEvents) private readonly usage: UsageEvents,
    @Inject(PushRepo) private readonly pushRepo: PushRepo,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private ctx(req: FastifyRequest): LoginContext {
    return {
      ip: clientIp(req, this.cfg.trustProxyHeader, this.cfg.trustedPeer),
      country: country(req, this.cfg.countryHeader, this.cfg.trustedPeer),
      city: city(req, this.cfg.cityHeader, this.cfg.trustedPeer),
      userAgent: single(req.headers['user-agent']),
      requestId: String(req.id),
    };
  }

  @Post('otp/request')
  @Public()
  @HttpCode(202)
  async request(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() raw: unknown,
  ): Promise<OtpRequestResponse> {
    const body = parse(OtpRequestBody, raw);
    const { flowSecret: flow, observed } = await this.login.requestOtp(
      body,
      deviceTokenOf(req, body.client),
      this.ctx(req),
    );
    // Ruling 533: in observe mode the app is told what its proof's check said.
    if (body.client === 'app')
      return {
        ...OTP_ACCEPTED,
        flowToken: flow,
        ...(observed !== undefined && { attest: observed }),
      };
    void reply.setCookie(LOGIN_COOKIE, flow, { ...HOST_COOKIE, maxAge: LOGIN_TICKET_TTL_S });
    return { ...OTP_ACCEPTED };
  }

  @Post('otp/verify')
  @Public()
  @HttpCode(200)
  async verify(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() raw: unknown,
  ): Promise<LoginStep> {
    const body = parse(OtpVerifyBody, raw);
    const flow = flowSecretOf(req, body.client);
    const result = await this.login.verifyOtp(
      body,
      flow,
      deviceTokenOf(req, body.client),
      this.ctx(req),
    );
    // Code M3: the ticket was just written with a fresh 10 minutes; the cookie gets the same,
    // so a slow privacy or firm step does not lose the cookie before the ticket.
    if (!result.done && body.client === 'web' && flow !== undefined)
      void reply.setCookie(LOGIN_COOKIE, flow, { ...HOST_COOKIE, maxAge: LOGIN_TICKET_TTL_S });
    return this.answer(result, req, reply);
  }

  @Post('complete')
  @Public()
  @HttpCode(200)
  async complete(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() raw: unknown,
  ): Promise<LoginStep> {
    const body = parse(LoginCompleteBody, raw);
    // The service checks that this matches the client that verified the code.
    const source: LoginClient = req.cookies[LOGIN_COOKIE] !== undefined ? 'web' : 'app';
    const result = await this.login.complete(
      body,
      flowSecretOf(req, source),
      source,
      deviceTokenOf(req, source),
      this.ctx(req),
    );
    return this.answer(result, req, reply);
  }

  @Post('logout')
  @RequirePermission('self.manage')
  @BrandView()
  @HttpCode(204)
  async logout(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const cred = requestSid(req);
    if (cred === null) return;
    await this.sessions.destroy(cred.sid);
    // Ruling 312: logging out switches push off on this device; never fails the logout.
    await this.pushRepo
      .removeDevice(s.personId, s.deviceId)
      .catch((err: unknown) =>
        this.log.warn(
          { reason: err instanceof Error ? err.constructor.name : 'unknown' },
          'push row not removed at logout',
        ),
      );
    if (cred.transport === 'cookie') void reply.header('set-cookie', CLEAR_SESSION_COOKIE);
  }

  /** Web: credentials as __Host- cookies, never in the body. App: in the body, no cookies. */
  private async answer(
    r: LoginResult,
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<LoginStep> {
    if (!r.done) return r.step;
    // Ruling 398: a successful login as a usage event (the session names person and device).
    void this.sessions.peek(r.sid).then(
      (sd) => {
        if (sd !== null) this.usage.record(sd, String(req.id), { kind: 'login' });
      },
      () => undefined,
    );
    // The sid rotates at login (§4): a session this browser still presents ends now.
    const old = req.cookies[SESSION_COOKIE];
    if (old !== undefined) await this.sessions.destroy(old);
    if (r.client === 'app')
      return {
        next: 'done',
        firm: r.firm,
        token: r.sid,
        ...(r.newDevice && r.deviceToken !== null && { deviceToken: r.deviceToken }),
      };
    void reply.setCookie(SESSION_COOKIE, r.sid, HOST_COOKIE);
    if (r.deviceToken !== null)
      void reply.setCookie(DEVICE_COOKIE, r.deviceToken, {
        ...HOST_COOKIE,
        maxAge: DEVICE_COOKIE_MAX_AGE_S,
      });
    void reply.setCookie(LOGIN_COOKIE, '', { ...HOST_COOKIE, maxAge: 0 });
    return { next: 'done', firm: r.firm };
  }
}
