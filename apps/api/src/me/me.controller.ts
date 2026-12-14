import {
  BRAND_VIEW_FIRM_ID,
  can,
  DEVICE_COOKIE,
  type DeviceList,
  Me,
  SCREEN_CAPTURE_HOURLY_CAP,
  ScreenCaptureBody,
  SESSION_COOKIE,
  SwitchFirmBody,
  SwitchFirmResponse,
} from '@mygronext/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { IdentityRepo } from '../auth/identity.repo.js';
import {
  CLEAR_SESSION_COOKIE,
  CurrentSession,
  requestSid,
  SessionRotatedException,
} from '../auth/session.guard.js';
import {
  SESSION_COOKIE_OPTIONS,
  type SessionData,
  ReplayRefusedError,
  SessionGoneError,
  SessionStore,
} from '../auth/session.store.js';
import { budgetKey } from '../auth/session-rate.js';
import { TrustedDeviceRepo } from '../auth/trusted-device.repo.js';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';
import { PushOfferService } from '../push/push-offer.service.js';
import { PushRepo } from '../push/push.repo.js';
import { IndiaOnly, RequirePermission, RotatedReplay } from '../scope/permission.decorator.js';
import { BrandView } from '../scope/brand-view.js';

const DeviceId = z.uuid();
const notFound = () => new NotFoundException({ code: 'not_found', message: 'Not found' });
const forbidden = () => new ForbiddenException({ code: 'forbidden', message: 'Forbidden' });
const unauthenticated = () =>
  new UnauthorizedException({ code: 'unauthenticated', message: 'Authentication required' });
const CLEARED = { ...SESSION_COOKIE_OPTIONS, maxAge: 0 } as const;
/** Ruling 221: the screenshot counter's window, one hour from the session's first report. */
const CAPTURE_WINDOW_SECONDS = 3600;
/** Ruling 455: how long a session's seen clear-cache value is kept, and how long the value is cached. */
const CACHE_SEEN_SECONDS = 40 * 24 * 3600;
const CACHE_EPOCH_MS = 30_000;

/** The signed-in partner's own account: profile, devices, firm switch, log out everywhere. */
@Controller('me')
export class MeController {
  constructor(
    @Inject(IdentityRepo) private readonly identity: IdentityRepo,
    @Inject(TrustedDeviceRepo) private readonly devices: TrustedDeviceRepo,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(PushOfferService) private readonly push: PushOfferService,
    @Inject(PushRepo) private readonly pushRepo: PushRepo,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Get()
  @RequirePermission('self.manage')
  @BrandView()
  async me(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Me> {
    const fresh = await this.identity.loadFresh(s.personId);
    if (s.brands !== undefined) return this.brandMe(s, fresh, req, reply);
    const firm = fresh?.firms.find((f) => f.id === s.firmId);
    if (fresh === null || firm === undefined) {
      // Defence in depth: the guard's cache is cleared at once by a person or firm change (migration 069
      // makes a firm deactivation notify too), so this is only a backstop. End this session now,
      // like any guard 401.
      const cred = requestSid(req);
      if (cred !== null) await this.sessions.destroy(cred.sid);
      void reply.header('set-cookie', CLEAR_SESSION_COOKIE);
      throw unauthenticated();
    }
    const banner = await this.devices.newestUnacknowledged(s.personId, s.deviceId);
    // Ruling 314: the push switch only where the caller's own channel is offered.
    const push = (await this.push.for(this.push.channelOf(s))).offered;
    // Ruling 455: the admin's "clear everyone's cache", once for this session.
    const clearCache = await this.cacheClearDue(req);
    if (clearCache) void reply.header('clear-site-data', '"cache"');
    return Me.parse({
      displayName: fresh.person.displayName,
      mobileLast4: fresh.person.mobile.slice(-4),
      mobile: fresh.person.mobile,
      firm: { id: firm.id, name: firm.name, code: firm.code },
      role: firm.role,
      // Ruling 433 (Switch firm): the card code for the "Choose firm" rows (no city: no source)
      firms: fresh.firms.map(({ id, name, role, code }) => ({ id, name, role, code })),
      newDevice:
        banner === null
          ? null
          : { id: banner.id, label: banner.label, at: banner.createdAt.toISOString() },
      // Ruling 92: DELIVERIES_ENABLED; Ruling 190: NOTIFY_MESSAGES_ENABLED (both refused while
      // PILOT_READ_ONLY is true).
      features: {
        deliveries: this.cfg.features.deliveries,
        messages: this.cfg.features.messages,
        // Plan 13 (Ruling 260): ORDERING_ENABLED, shown only to the roles that may order.
        ordering: this.cfg.features.ordering && can(s.role, 'orders.place'),
        // Ruling 445: BUNDLES_ENABLED; sent only when on (off: no bundle word in any answer).
        ...(this.cfg.features.bundles ? { bundles: true } : {}),
        push,
      },
      ...(clearCache ? { clearCache: true } : {}),
    });
  }

  /**
   * Owner 08-12-2026: `/me` of a brand login. The placeholder store (no store has its id), no
   * stores, role viewer, every feature off, no new-device banner (its buttons are store routes),
   * and the brands it may see as the catalogue names them now (a code the catalogue does not list
   * is left out). A person no longer a brand login (blocked, past the last day) ends the session.
   */
  private async brandMe(
    s: SessionData,
    fresh: Awaited<ReturnType<IdentityRepo['loadFresh']>>,
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<Me> {
    if (fresh === null || fresh.brands === null || fresh.brands.length === 0) {
      const cred = requestSid(req);
      if (cred !== null) await this.sessions.destroy(cred.sid);
      void reply.header('set-cookie', CLEAR_SESSION_COOKIE);
      throw unauthenticated();
    }
    const r = await this.infra.apiPool.query<{ code: string; name: string; slug: string }>(
      'SELECT code, name, slug FROM catalogue.brand WHERE code = ANY($1::text[]) ORDER BY name, code',
      [fresh.brands],
    );
    const clearCache = await this.cacheClearDue(req);
    if (clearCache) void reply.header('clear-site-data', '"cache"');
    return Me.parse({
      displayName: fresh.person.displayName,
      mobileLast4: fresh.person.mobile.slice(-4),
      mobile: fresh.person.mobile,
      firm: {
        id: BRAND_VIEW_FIRM_ID,
        name: r.rows.map((b) => b.name).join(', ') || 'Brand view',
        code: 'BRAND',
      },
      role: 'viewer',
      firms: [],
      newDevice: null,
      features: { deliveries: false, messages: false, ordering: false, push: false },
      ...(clearCache ? { clearCache: true } : {}),
      brandView: { brands: r.rows, prices: this.cfg.features.brandPrices },
    });
  }

  private epoch: { at: number; value: number } | null = null;

  /**
   * Ruling 455: true when the admin raised `auth.login_control.cache_epoch` (`admin
   * cache:clear-everyone`) past what this session has seen; the session is then marked as having
   * seen it (Redis, keyed by sha256(sid), never the raw sid), so it is answered once. The value is
   * read through the auth pool and cached 30 s. Any failure answers false (nothing is cleared).
   */
  private async cacheClearDue(req: FastifyRequest): Promise<boolean> {
    try {
      const now = Date.now();
      if (this.epoch === null || now - this.epoch.at >= CACHE_EPOCH_MS) {
        const r = await this.infra.authPool.query<{ e: number }>(
          'SELECT cache_epoch AS e FROM auth.login_control WHERE id = 1',
        );
        this.epoch = { at: now, value: r.rows[0]?.e ?? 0 };
      }
      const e = this.epoch.value;
      if (e === 0) return false;
      const cred = requestSid(req);
      if (cred === null) return false;
      const key = `cache:seen:${SessionStore.hashOf(cred.sid)}`;
      const res = await this.infra.redis
        .multi()
        .getset(key, String(e))
        .expire(key, CACHE_SEEN_SECONDS)
        .exec();
      if (res === null) return false;
      const [err, prev] = res[0] ?? [];
      if (err) return false;
      return prev !== String(e);
    } catch (err) {
      this.log.warn(
        { reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'cache epoch not read',
      );
      return false;
    }
  }

  /** Forget the cached epoch (tests). */
  forgetCacheEpoch(): void {
    this.epoch = null;
  }

  /**
   * Rotates the sid: the old one stops working in the same step.
   *
   * Ruling 543 (amended 09-12-2026, deep review H1):
   * - asked again with the sid this switch replaced, for the same firm, within 30 s, while the
   *   new sid has not been used (the answer was lost on the way): the successor is replaced once
   *   more and returned, so the client is never left holding only a dead sid. Once only per
   *   switch. Any other firm, a second replay, or a new sid already in use: 401
   *   `session_rotated` (nothing changes);
   * - two switches racing on one sid: the loser gets 401 `session_rotated`, not a 500;
   * - the audit row is written after the rotation, so a lost race leaves no row for a switch
   *   that did not happen. If the row cannot be written the answer is a 500 and no sid is handed
   *   out; asking again (the replay above) returns one once the row is written.
   */
  @Post('firm')
  @RotatedReplay()
  @RequirePermission('self.manage')
  @HttpCode(200)
  async switchFirm(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() raw: unknown,
  ): Promise<SwitchFirmResponse> {
    const replay = req.rotatedReplay === true;
    const body = SwitchFirmBody.safeParse(raw);
    if (!body.success) {
      // A replay is only ever the same switch again; nothing else is answered to a replaced sid.
      if (replay) throw new SessionRotatedException();
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    }
    // On a replay `s` is the successor: it is already on the firm the lost answer was for.
    if (replay && s.firmId !== body.data.firmId) throw new SessionRotatedException();
    const fresh = await this.identity.loadFresh(s.personId);
    const firm = fresh?.firms.find((f) => f.id === body.data.firmId);
    if (firm === undefined) throw forbidden();
    const cred = requestSid(req);
    if (cred === null) throw unauthenticated();
    let sid: string;
    try {
      sid = replay
        ? await this.sessions.replaySwitch(cred.sid, firm.id)
        : await this.sessions.rotate(cred.sid, { firmId: firm.id, role: firm.role });
    } catch (err) {
      // Deep review H1: a replay that may not be answered (spent, another store, new sid in use).
      if (err instanceof ReplayRefusedError) throw new SessionRotatedException();
      if (!(err instanceof SessionGoneError)) throw err;
      // Lost a race: another switch replaced this sid first (not a sign-out), or it has ended.
      if ((await this.sessions.rotatedTo(cred.sid)) !== null) throw new SessionRotatedException();
      throw unauthenticated();
    }
    await this.audit(
      s,
      'firm.switch',
      { fromFirmId: s.firmId, toFirmId: firm.id, ...(replay && { replay: 'true' }) },
      req,
    );
    const out = SwitchFirmResponse.parse({
      firm: { id: firm.id, name: firm.name },
      role: firm.role,
    });
    if (cred.transport === 'bearer') return { ...out, token: sid };
    void reply.setCookie(SESSION_COOKIE, sid, SESSION_COOKIE_OPTIONS);
    return out;
  }

  @Get('devices')
  @RequirePermission('self.manage')
  async list(@CurrentSession() s: SessionData): Promise<DeviceList> {
    const rows = await this.devices.list(s.personId);
    return {
      devices: rows.map((d) => ({
        id: d.id,
        label: d.label,
        city: d.city,
        createdAt: d.createdAt.toISOString(),
        lastUsedAt: d.lastUsedAt.toISOString(),
        current: d.id === s.deviceId,
        // Ruling 433 (review point 61): how it signed in, for a device the label cannot name
        kind: d.app ? ('app' as const) : ('browser' as const),
      })),
    };
  }

  /** "Log out this device": forgets it and ends its sessions; its live codes are voided (004). */
  @Delete('devices/:id')
  @RequirePermission('self.manage')
  @HttpCode(204)
  async remove(
    @CurrentSession() s: SessionData,
    @Param('id') id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    if (!DeviceId.safeParse(id).success) throw notFound();
    if (!(await this.devices.remove(s.personId, id))) throw notFound();
    await this.sessions.destroyAllForDevice(id);
    await this.audit(s, 'device.removed', { deviceId: id }, req);
    if (id === s.deviceId && s.transport === 'cookie') {
      void reply.setCookie(SESSION_COOKIE, '', CLEARED);
      void reply.setCookie(DEVICE_COOKIE, '', CLEARED);
    }
  }

  /** Ruling 514: silences a security warning, so not from abroad (403 region_blocked). */
  @Post('devices/:id/ack')
  @RequirePermission('self.manage')
  @IndiaOnly()
  @HttpCode(204)
  async acknowledge(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<void> {
    if (!DeviceId.safeParse(id).success) throw notFound();
    if (!(await this.devices.acknowledge(s.personId, id, s.deviceId))) throw notFound();
  }

  /**
   * Ruling 555: the new-login notice went away by itself after about 8 s. Not India-only: it
   * silences nothing that matters (the device stays in You > Devices and can be logged out).
   */
  @Post('devices/:id/seen')
  @RequirePermission('self.manage')
  @HttpCode(204)
  async seen(@CurrentSession() s: SessionData, @Param('id') id: string): Promise<void> {
    if (!DeviceId.safeParse(id).success) throw notFound();
    if (!(await this.devices.markSeen(s.personId, id, s.deviceId))) throw notFound();
  }

  /** Ends every session of the person; trusted devices stay. */
  @Post('logout-all')
  @RequirePermission('self.manage')
  @BrandView()
  @HttpCode(204)
  async logoutAll(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.destroyAllForPerson(s.personId);
    await this.audit(s, 'sessions.logout_all', {}, req);
    // Ruling 312: log out everywhere switches push off on every device of the person.
    await this.pushRepo
      .removePerson(s.personId)
      .catch((err: unknown) =>
        this.log.warn(
          { reason: err instanceof Error ? err.constructor.name : 'unknown' },
          'push rows not removed at log out everywhere',
        ),
      );
    if (s.transport === 'cookie') void reply.setCookie(SESSION_COOKIE, '', CLEARED);
  }

  /**
   * Ruling 221: the app saw a screenshot on a protected screen. Writes `app.screenshot` (person,
   * firm, screen, platform, session device; nothing else), at most SCREEN_CAPTURE_HOURLY_CAP a
   * session per hour; above that it answers 204 and writes nothing. The partner is never told:
   * the watermark is the control. The body is never logged.
   */
  @Post('screen-capture')
  @RequirePermission('self.manage')
  @HttpCode(204)
  async screenCapture(
    @CurrentSession() s: SessionData,
    @Req() req: FastifyRequest,
    @Body() raw: unknown,
  ): Promise<void> {
    const body = ScreenCaptureBody.safeParse(raw);
    if (!body.success)
      throw new BadRequestException({ code: 'bad_request', message: 'Invalid request' });
    if (!(await this.takeCapture(budgetKey(s)))) return;
    await this.audit(
      s,
      'app.screenshot',
      { screen: body.data.screen, platform: body.data.platform },
      req,
    );
  }

  /**
   * One screenshot report from the hourly budget of the person on this device, as SessionRate
   * counts (deep review L1: `budgetKey`, so a firm switch does not start it again): a Redis
   * counter that starts a one-hour expiry on the first report. True while under the cap.
   */
  private async takeCapture(budget: string): Promise<boolean> {
    const key = `rate:shot:${budget}`;
    const res = await this.infra.redis
      .multi()
      .set(key, '0', 'EX', CAPTURE_WINDOW_SECONDS, 'NX')
      .incr(key)
      .exec();
    if (res === null) throw new Error('redis transaction aborted');
    for (const [err] of res) if (err) throw err;
    return Number(res[1]?.[1]) <= SCREEN_CAPTURE_HOURLY_CAP;
  }

  /** audit.event with ids only. */
  private async audit(
    s: SessionData,
    action: string,
    detail: Record<string, string>,
    req: FastifyRequest,
  ): Promise<void> {
    await this.infra.authPool.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        s.personId,
        s.brands !== undefined ? null : s.firmId,
        action,
        { ...detail, sessionDeviceId: s.deviceId },
        String(req.id),
      ],
    );
  }
}
