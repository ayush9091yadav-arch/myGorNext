import { createHash } from 'node:crypto';
import {
  can,
  type Permission,
  PREFETCH_HEADER,
  SESSION_COOKIE,
  SESSION_ROTATED,
} from '@mygronext/shared';
import {
  BadRequestException,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';
import {
  INDIA_ONLY_KEY,
  PERMISSION_KEY,
  PREFETCH_KEY,
  PUBLIC_KEY,
  RATE_BUCKET_KEY,
  ROTATED_REPLAY_KEY,
} from '../scope/permission.decorator.js';
import { BRAND_VIEW_KEY } from '../scope/brand-view.js';
import { AbroadUse } from './abroad-use.js';
import { PersonVersionCache, type RevokeReason } from './person-version.cache.js';
import { ReviewLogin } from './review-login.js';
import { browserFamily, country, type Transport, type UaFamily } from './request-context.js';
import { budgetKey, type RateBucketName, SessionRate } from './session-rate.js';
import { type SessionData, SessionStore } from './session.store.js';

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionData;
    /** Ruling 543: the firm switch asked again with the sid it replaced; `session` is the successor. */
    rotatedReplay?: boolean;
    /** Ruling 514: the edge's country when a trusted device is used outside India. */
    abroad?: string;
  }
}

/** Sent with every 401 the guard raises: the browser drops a dead or stolen sid at once. */
export const CLEAR_SESSION_COOKIE = `${SESSION_COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`;

/**
 * The country a session is started in and normally used from (security design §4). Ruling 514:
 * a session started here on a trusted device may also be used abroad, with an audit event and a
 * notice to the partner; @IndiaOnly routes stay closed to it there.
 */
const ALLOWED_COUNTRY = 'IN';
const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/;

const unauthenticated = () =>
  new UnauthorizedException({ code: 'unauthenticated', message: 'Authentication required' });

const REVOKED_TEXT: Readonly<Record<RevokeReason, string>> = {
  role_changed: 'Your role in this store changed',
  store_blocked: 'Access to this store was stopped',
};
const revoked = (code: RevokeReason) =>
  new UnauthorizedException({ code, message: REVOKED_TEXT[code] });

/**
 * Ruling 543: the sid was replaced by a firm switch moments ago and its successor is live. Not a
 * sign-out: the session cookie is NOT cleared with it (a late answer to a request that left with
 * the old cookie would otherwise delete the new cookie the switch has just set).
 */
export class SessionRotatedException extends UnauthorizedException {
  constructor() {
    super({ code: SESSION_ROTATED, message: 'Session replaced' });
  }
}

const deviceTag = (deviceId: string): string =>
  createHash('sha256').update(deviceId).digest('hex').slice(0, 8);

type Credential = { sid: string; transport: Transport } | 'none' | 'malformed';

/**
 * Global guard: credential → session → transport and binding → rate limit → revocation
 * check → permission. Deny by default: a non-public route must declare @RequirePermission.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(PersonVersionCache) private readonly access: PersonVersionCache,
    @Inject(SessionRate) private readonly rate: SessionRate,
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(AbroadUse) private readonly abroad: AbroadUse,
    @Inject(ReviewLogin) private readonly review: ReviewLogin,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const http = ctx.switchToHttp();
    const req = http.getRequest<FastifyRequest>();
    try {
      // Review P0 point 62: a look-ahead of a prefetchable GET spends its own bucket.
      const ahead =
        req.method === 'GET' &&
        req.headers[PREFETCH_HEADER] === '1' &&
        this.reflector.getAllAndOverride<boolean>(PREFETCH_KEY, targets) === true;
      const bucket: RateBucketName = ahead
        ? 'prefetch'
        : (this.reflector.getAllAndOverride<RateBucketName | undefined>(RATE_BUCKET_KEY, targets) ??
          'default');
      const replay = this.reflector.get<boolean | undefined>(ROTATED_REPLAY_KEY, ctx.getHandler());
      req.session = await this.authenticate(req, bucket, replay === true);
      // Bug hunt 09-12-2026 (L3): the request log lines could not be told apart by phone, so an
      // incident could not be traced. `dev` is the first 8 hex of sha256(trusted device id):
      // not a secret, never a session id or a token, and the same on every request of a device.
      // (the reply holds its own logger: the "request completed" line is written with it)
      const tagged = req.log.child({ dev: deviceTag(req.session.deviceId) });
      req.log = tagged;
      http.getResponse<FastifyReply>().log = tagged;
    } catch (err) {
      if (err instanceof UnauthorizedException && !(err instanceof SessionRotatedException))
        void http.getResponse<FastifyReply>().header('set-cookie', CLEAR_SESSION_COOKIE);
      throw err;
    }

    // Owner 08-12-2026: a brand login reaches only the handlers marked @BrandView (an allow-list,
    // read from the handler alone, never from a controller); every other route is 403 before
    // its handler runs. The permission check below applies to it as well.
    if (
      req.session.brands !== undefined &&
      this.reflector.get<boolean | undefined>(BRAND_VIEW_KEY, ctx.getHandler()) !== true
    ) {
      req.session = undefined;
      throw new ForbiddenException({ code: 'forbidden', message: 'Forbidden' });
    }
    const p = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, targets);
    if (p === undefined || !can(req.session.role, p)) {
      req.session = undefined;
      throw new ForbiddenException({ code: 'forbidden', message: 'Forbidden' });
    }
    if (
      req.abroad !== undefined &&
      this.reflector.getAllAndOverride<boolean>(INDIA_ONLY_KEY, targets) === true
    ) {
      req.session = undefined;
      throw new ForbiddenException({
        code: 'region_blocked',
        message: 'This change can only be made from India',
      });
    }
    return true;
  }

  private async authenticate(
    req: FastifyRequest,
    bucket: RateBucketName,
    replayable: boolean,
  ): Promise<SessionData> {
    const cred = credentialOf(req);
    if (cred === 'none' || cred === 'malformed') throw unauthenticated();
    const { sid, transport } = cred;
    const own = await this.sessions.get(sid);
    const replay = own === null ? await this.replaced(req, sid, replayable) : null;
    const s = own ?? replay?.session;
    if (s === undefined) throw unauthenticated();
    // Deep review M2: every check below judges the session `s`, so a failure ends THAT session:
    // on a replay it is the live successor (the old key is already gone).
    const end = () =>
      replay === null ? this.sessions.destroy(sid) : this.sessions.destroyStored(replay.key);
    // Ruling 525: a store reviewer's session ends as soon as the switch is off (or the feed is
    // stale); while it is on, the country is not checked (the reviewer is outside India).
    const review = s.review === true;
    if (review && !(await this.review.open())) {
      await end();
      throw unauthenticated();
    }
    const abroad = review ? null : this.abroadCountry(req, s);
    const reason = this.bindingBroken(req, s, transport, abroad !== null || review);
    if (reason !== null) {
      await end();
      await this.alertBindingKilled(s, reason);
      throw unauthenticated();
    }

    // Deep review L1: the budgets belong to the person on this device, not to one sid, so a
    // switch (a new sid) or its replay does not start them again.
    const hit = await this.rate.hit(budgetKey(s), bucket);
    if (!hit.ok)
      throw new HttpException(
        {
          code: 'rate_limited',
          message: 'Too many requests',
          details: { retryAfterSeconds: hit.retryAfterSeconds },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const verdict = await this.access.verdict(
      s.personId,
      s.firmId,
      s.personVersion,
      s.role,
      s.deviceId,
      s.brands,
    );
    if (verdict !== 'ok') {
      if (verdict === 'revoke_person') await this.sessions.destroyAllForPerson(s.personId);
      await end();
      // Review 09-12 L2: a role change or a block says so (still a sign-out: 401, cookie cleared).
      const why = await this.access.revokeReason(s.personId, s.firmId, s.role, s.brands);
      throw why === null ? unauthenticated() : revoked(why);
    }
    if (abroad !== null) {
      // Ruling 514: only a device still trusted (not removed, used within 90 days) goes abroad.
      if (!(await this.abroad.deviceTrusted(s))) {
        await end();
        await this.alertBindingKilled(s, 'country');
        throw unauthenticated();
      }
      await this.abroad.record(s, abroad, String(req.id));
      req.abroad = abroad;
    }
    return s;
  }

  /**
   * Ruling 543: a sid with no session. Replaced by a firm switch moments ago (live successor):
   * 401 `session_rotated`, which is not a sign-out; on the switch route itself the request goes
   * on as the session that switch made (one hop only: deep review H1), so a switch whose answer
   * was lost can be answered again (the store decides whether it may be: `replaySwitch`). Every
   * check in `authenticate` then runs on that session, and a failure ends it (M2). Anything
   * else: 401 as always.
   */
  private async replaced(
    req: FastifyRequest,
    sid: string,
    replayable: boolean,
  ): Promise<{ key: string; session: SessionData }> {
    if (replayable) {
      const direct = await this.sessions.replacedBy(sid);
      if (direct !== null) {
        req.rotatedReplay = true;
        return direct;
      }
    }
    if ((await this.sessions.rotatedTo(sid)) === null) throw unauthenticated();
    throw new SessionRotatedException();
  }

  /**
   * Ruling 514: the foreign country of a request that may continue a session abroad, else null.
   * Only a session started in India (so on a device trusted there) qualifies; a missing or
   * malformed country never does (fail closed, as before).
   */
  private abroadCountry(req: FastifyRequest, s: SessionData): string | null {
    if (this.cfg.countryHeader === undefined || s.country !== ALLOWED_COUNTRY) return null;
    const c = country(req, this.cfg.countryHeader, this.cfg.trustedPeer);
    return c !== null && c !== ALLOWED_COUNTRY ? c : null;
  }

  /**
   * Transport (a sid on the other transport has left its container: theft), browser family
   * (bearer = app) and, when the edge supplies it, the country must hold. `abroad`: a trusted
   * device's session from India used abroad (Ruling 514), checked after the access verdict.
   */
  private bindingBroken(
    req: FastifyRequest,
    s: SessionData,
    transport: Transport,
    abroad: boolean,
  ): 'transport' | 'ua_family' | 'country' | null {
    if (s.transport !== transport) return 'transport';
    const family: UaFamily =
      transport === 'bearer' ? 'app' : browserFamily(req.headers['user-agent']);
    if (family !== s.uaFamily) return 'ua_family';
    if (this.cfg.countryHeader !== undefined && !abroad) {
      const c = country(req, this.cfg.countryHeader, this.cfg.trustedPeer);
      if (c !== ALLOWED_COUNTRY || (s.country !== null && s.country !== c)) return 'country';
    }
    return null;
  }

  /** Severity 1, ids only: never a sid, its hash, a mobile or a header value. */
  private async alertBindingKilled(s: SessionData, reason: string): Promise<void> {
    try {
      await this.infra.apiPool.query(
        `INSERT INTO audit.alert (severity, code, detail) VALUES (1, 'session_binding_killed', $1)`,
        [{ personId: s.personId, firmId: s.firmId, deviceId: s.deviceId, reason }],
      );
    } catch (err) {
      // The session is already dead; a lost alert must not turn the 401 into a 500.
      this.log.error({ err, reason }, 'could not record session_binding_killed alert');
    }
  }
}

function credentialOf(req: FastifyRequest): Credential {
  const cookieSid = req.cookies[SESSION_COOKIE];
  const auth = req.headers.authorization;
  if (cookieSid !== undefined && auth !== undefined)
    throw new BadRequestException({
      code: 'ambiguous_credentials',
      message: 'Send either the session cookie or a bearer token, not both',
    });
  if (auth !== undefined) {
    const m = BEARER.exec(auth);
    return m?.[1] !== undefined ? { sid: m[1], transport: 'bearer' } : 'malformed';
  }
  if (cookieSid === undefined) return 'none';
  return SessionStore.isWellFormed(cookieSid)
    ? { sid: cookieSid, transport: 'cookie' }
    : 'malformed';
}

/** The raw sid and its transport on a request the guard already accepted, else null. */
export function requestSid(req: FastifyRequest): { sid: string; transport: Transport } | null {
  const cred = credentialOf(req);
  return typeof cred === 'object' ? cred : null;
}

/** The guarded request's session; only valid on routes behind SessionGuard. */
export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const s = ctx.switchToHttp().getRequest<FastifyRequest>().session;
  if (s === undefined) throw unauthenticated();
  return s;
});
