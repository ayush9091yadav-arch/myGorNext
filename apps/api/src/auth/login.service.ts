import { createHash, randomBytes } from 'node:crypto';
import {
  type AttestPlatform,
  type AuthErrorCode,
  type FirmChoice,
  type LoginClient,
  type LoginCompleteBody,
  type LoginStep,
  type OtpRequestBody,
  type OtpVerifyBody,
  BRAND_VIEW_FIRM_ID,
  PRIVACY_NOTICE,
  toE164,
} from '@mygronext/shared';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../config.js';
import type { Logger } from 'pino';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from '../infra.js';
import { type FreshIdentity, IdentityRepo } from './identity.repo.js';
import { type LoginTicket, LoginTicketStore } from './login-ticket.store.js';
import { PersonVersionCache } from './person-version.cache.js';
import { ReviewLogin } from './review-login.js';
import {
  browserFamily,
  deviceLabel,
  ipKeys,
  sessionKindFor,
  type Transport,
} from './request-context.js';
import { fixedWindowHit } from './session-rate.js';
import { SessionStore } from './session.store.js';
import {
  deviceTokenHash,
  MAX_TRUSTED_DEVICES,
  REVIEW_MAX_TRUSTED_DEVICES,
  TrustedDeviceRepo,
} from './trusted-device.repo.js';
import { TURNSTILE, type TurnstileVerifier } from './turnstile.js';
import { AttestService } from './attest/attest.service.js';

/** Facts about the HTTP request a login step runs in (filled by the controller). */
export interface LoginContext {
  ip: string;
  /** From the configured edge header; null when none is configured or sent. */
  country: string | null;
  city: string | null;
  userAgent: string | undefined;
  requestId: string;
}

/** A step to show next, or a finished login with the credentials to hand over. */
export type LoginResult =
  | { done: false; step: Extract<LoginStep, { next: 'privacy' | 'pick_firm' }> }
  | {
      done: true;
      firm: FirmChoice;
      client: LoginClient;
      sid: string;
      /** New token for a new device, the presented one to renew for a trusted device, or null. */
      deviceToken: string | null;
      newDevice: boolean;
    };

/** The only country login may run from (security design §4). */
const ALLOWED_COUNTRY = 'IN';
const FLOW_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Security review 30-11: verify and complete are public, so the per-session limiter never sees
 * them. Each login flow gets 5 verifies in its 10 minutes (3 tries per code, plus slack), and
 * each IP (IPv6 /64) 60 verifies and 60 completes a minute; over that, 429 before the database.
 * Only real flows (well-formed, asked for by the same client) count toward the IP's budget, so
 * made-up ones from a shared CGNAT address cannot use up a dealer's (L3).
 */
export const VERIFY_TRIES_PER_FLOW = 5;
const FLOW_WINDOW_S = 600;
export const LOGIN_STEPS_PER_IP_MINUTE = 60;

export function loginError(
  status: number,
  code: AuthErrorCode,
  message: string,
  details?: { triesLeft?: number; retryAfterSeconds?: number },
): HttpException {
  return new HttpException({ code, message, ...(details !== undefined && { details }) }, status);
}

const retry = (s: number | null) => (s === null ? undefined : { retryAfterSeconds: s });
const rateLimited = (s: number | null) =>
  loginError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', 'Too many requests', retry(s));
const locked = (s: number | null = null) =>
  loginError(
    HttpStatus.TOO_MANY_REQUESTS,
    'login_locked',
    'Login is locked for this number for now',
    retry(s),
  );
const paused = (s: number | null = null) =>
  loginError(HttpStatus.SERVICE_UNAVAILABLE, 'login_paused', 'Login is paused for now', retry(s));
const expired = () =>
  loginError(HttpStatus.UNAUTHORIZED, 'otp_expired', 'The code has expired; ask for a new one');
const ticketMissing = () =>
  loginError(HttpStatus.UNAUTHORIZED, 'login_ticket_missing', 'Start the login again');
const firmRequired = () =>
  loginError(HttpStatus.BAD_REQUEST, 'firm_required', 'Choose one of your stores');
const privacyRequired = () =>
  loginError(HttpStatus.BAD_REQUEST, 'privacy_required', 'Accept the current privacy notice');

/**
 * May this identity finish a sign-in: a store person with an active store, or (owner 08-12-2026)
 * a brand login with at least one brand (loadFresh already left out one past its last day).
 */
const maySignIn = (f: FreshIdentity): boolean =>
  f.brands !== null ? f.brands.length > 0 : f.firms.length > 0;
const brandAppOnly = () =>
  loginError(
    HttpStatus.FORBIDDEN,
    'brand_app_only',
    'This number signs in through the myGroNext app',
  );

const transportOf = (c: LoginClient): Transport => (c === 'app' ? 'bearer' : 'cookie');
const isAppFamily = (family: string): boolean => family === 'app';

/**
 * OTP login: request, verify, then privacy acceptance and firm choice, then a session.
 * Never logs or stores a code, flow secret, sid or device token; the DB sees only hashes.
 */
@Injectable()
export class LoginService {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IdentityRepo) private readonly identity: IdentityRepo,
    @Inject(LoginTicketStore) private readonly tickets: LoginTicketStore,
    @Inject(TrustedDeviceRepo) private readonly devices: TrustedDeviceRepo,
    @Inject(SessionStore) private readonly sessions: SessionStore,
    @Inject(PersonVersionCache) private readonly cache: PersonVersionCache,
    @Inject(TURNSTILE) private readonly turnstile: TurnstileVerifier,
    @Inject(ReviewLogin) private readonly review: ReviewLogin,
    @Inject(AttestService) private readonly attest: AttestService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /**
   * Ruling 533: the check that a code request comes from a person's browser or the genuine app,
   * before anything is counted or sent. The web, an app before 1.1.0 and the fallback: Turnstile.
   * An app proof (App Attest, Play Integrity) by ATTEST_MODE: `off` ignored; `observe` verified
   * and logged while Turnstile still decides; `enforce` a pass is enough, and anything else is
   * answered attest_failed / attest_unavailable / attest_challenge_invalid, on which the app
   * asks again with Turnstile. Returns the platform that passed in enforce mode, and in observe
   * mode what the proof's check said (told to the app, so it knows whether its key was stored).
   */
  private async securityCheck(
    body: OtpRequestBody,
    ctx: LoginContext,
  ): Promise<{ attested: AttestPlatform | null; observed?: string; turnstileMs?: number }> {
    const proof = body.client === 'app' ? body.attest : undefined;
    const mode = proof === undefined ? 'off' : this.attest.modeFor(proof.platform);
    if (proof !== undefined && mode === 'enforce') {
      const r = await this.attest.verify(proof, body.mobile);
      switch (r.result) {
        case 'pass':
          return { attested: proof.platform };
        case 'fail':
          throw loginError(HttpStatus.FORBIDDEN, 'attest_failed', 'The device check failed');
        case 'unavailable':
          throw loginError(
            HttpStatus.SERVICE_UNAVAILABLE,
            'attest_unavailable',
            'The device check is not available; use the security check',
          );
        case 'challenge_invalid':
          throw loginError(
            HttpStatus.BAD_REQUEST,
            'attest_challenge_invalid',
            'The device check has expired; try again',
          );
      }
    }
    const t0 = performance.now();
    const passed =
      body.turnstileToken !== undefined &&
      (await this.turnstile.verify(body.turnstileToken, ctx.ip));
    const turnstileMs = Math.round(performance.now() - t0);
    if (!passed)
      throw loginError(HttpStatus.FORBIDDEN, 'turnstile_failed', 'The security check failed');
    // Observe: only after Turnstile has passed, so a refused request stores no key and the
    // phone and the server never disagree about which key is known.
    const observed =
      proof !== undefined && mode === 'observe'
        ? (await this.attest.verify(proof, body.mobile)).result
        : undefined;
    return { attested: null, turnstileMs, ...(observed !== undefined && { observed }) };
  }

  /**
   * Sign-in speed (09-12-2026): tell the worker a code may follow, so it opens its connection to
   * WhatsApp while Cloudflare checks the token (a cold connection from the R440 measured 0.3 s
   * typically and up to several seconds on a bad line). Nothing is counted, created or sent; the
   * worker only makes one request with no credential, at most once every few seconds. Fire and
   * forget: a failure here changes nothing. Review 09-12 L7: sent once the security check has
   * passed (it still runs ahead of request_otp and the worker's send).
   */
  private warmSender(): void {
    this.infra.authPool
      .query("SELECT pg_catalog.pg_notify('otp_warm', '')")
      .catch((err: unknown) =>
        this.log.debug({ reason: err instanceof Error ? err.name : 'unknown' }, 'otp warm failed'),
      );
  }

  /** India only, when the edge supplies a country (production always does). */
  private assertRegion(ctx: LoginContext): void {
    if (this.cfg.countryHeader !== undefined && ctx.country !== ALLOWED_COUNTRY)
      throw loginError(HttpStatus.FORBIDDEN, 'region_blocked', 'Login is available in India only');
  }

  /** Security review 30-11: 60 verifies (or completes) of real flows a minute per IP, else 429. */
  private async ipBudget(step: 'verify' | 'complete', ctx: LoginContext): Promise<void> {
    const { ipKey } = ipKeys(ctx.ip);
    const hit = await fixedWindowHit(
      this.infra.redis,
      `rate:login:ip:${step}:${ipKey}`,
      LOGIN_STEPS_PER_IP_MINUTE,
      60,
    );
    if (!hit.ok) throw rateLimited(hit.retryAfterSeconds);
  }

  /**
   * sha256 of the device token, only when it belongs to a device of the same client type
   * (Ruling 47): a web `__Host-tdid` sent as X-Device-Token, or an app token sent as the
   * cookie, counts as no device and goes on the new-device lane.
   */
  private async deviceHashFor(
    token: string | undefined,
    client: LoginClient,
  ): Promise<Buffer | null> {
    const hash = deviceTokenHash(token);
    if (hash === null) return null;
    const family = await this.devices.familyOf(hash);
    if (family === null) return null;
    return isAppFamily(family) === (client === 'app') ? hash : null;
  }

  /**
   * India check, then Turnstile, then request_otp. Every number, registered or not, gets the
   * same outcome here; returns the new login-flow secret. Ruling 525: for the store reviewer's
   * number while its gate is open, no India check and no Turnstile, and nothing is sent; the
   * same limits apply (request_review_otp runs request_otp).
   */
  async requestOtp(
    body: OtpRequestBody,
    deviceToken: string | undefined,
    ctx: LoginContext,
  ): Promise<{ flowSecret: string; observed?: string }> {
    const mobile = toE164(body.mobile);
    const review = await this.review.activeFor(mobile);
    const failed = () =>
      loginError(HttpStatus.FORBIDDEN, 'turnstile_failed', 'The security check failed');
    let attested: AttestPlatform | null = null;
    let observed: string | undefined;
    let turnstileMs: number | undefined;
    const started = performance.now();
    if (!review) {
      this.assertRegion(ctx);
      ({ attested, observed, turnstileMs } = await this.securityCheck(body, ctx));
      // Review 09-12 L7: only after the security check passed, so an anonymous request that
      // fails it causes no database write at all.
      this.warmSender();
    }
    const flowSecret = randomBytes(32).toString('base64url');
    const { ipKey, netKey } = ipKeys(ctx.ip);
    const deviceHash = await this.deviceHashFor(deviceToken, body.client);
    const dbStart = performance.now();
    const row = review
      ? await this.review.request(mobile, ipKey, netKey, sha256(flowSecret), deviceHash)
      : (
          await this.infra.authPool.query<{ outcome: string; retry_after_s: number | null }>(
            'SELECT outcome, retry_after_s FROM auth.request_otp($1, $2, $3, $4, $5)',
            [mobile, ipKey, netKey, sha256(flowSecret), deviceHash],
          )
        ).rows[0];
    const dbMs = Math.round(performance.now() - dbStart);
    // Login speed (07-12-2026): where the request's time went. Milliseconds and the outcome
    // only: no number, code, token or address.
    this.log.info(
      {
        outcome: row?.outcome ?? 'unknown',
        client: body.client,
        totalMs: Math.round(performance.now() - started),
        ...(turnstileMs !== undefined && { turnstileMs }),
        dbMs,
      },
      'otp.request timing',
    );
    switch (row?.outcome) {
      // Ruling 525: the gate shut between the check and the request; nothing was recorded.
      case 'closed':
        throw failed();
      case 'accepted':
        await this.tickets.recordFlow(flowSecret, body.client, attested);
        return { flowSecret, ...(observed !== undefined && { observed }) };
      case 'limited':
        throw rateLimited(row.retry_after_s);
      case 'locked':
        throw locked(row.retry_after_s);
      case 'paused':
        throw paused(row.retry_after_s);
      default:
        throw new Error('request_otp returned an unknown outcome');
    }
  }

  /** verify_otp with the flow secret of the same browser or app; on success, the next step. */
  async verifyOtp(
    body: OtpVerifyBody,
    flowSecret: string | undefined,
    deviceToken: string | undefined,
    ctx: LoginContext,
  ): Promise<LoginResult> {
    const mobile = toE164(body.mobile);
    const review = await this.review.activeFor(mobile);
    if (!review) this.assertRegion(ctx);
    // No flow secret: no challenge can match, the same answer verify_otp would give.
    if (flowSecret === undefined || !FLOW_FORMAT.test(flowSecret)) throw expired();
    // Ruling 47: the secret must come back through the transport of the client that asked.
    const flow = await this.tickets.flow(flowSecret);
    if (flow?.client !== body.client) throw expired();
    const attested = flow.attest;
    // Security review 30-11: a few verifies per flow, counted before verify_otp_login's lock.
    const tries = await fixedWindowHit(
      this.infra.redis,
      `rate:login:flow:${sha256(flowSecret).toString('hex')}`,
      VERIFY_TRIES_PER_FLOW,
      FLOW_WINDOW_S,
    );
    if (!tries.ok) throw rateLimited(tries.retryAfterSeconds);
    await this.ipBudget('verify', ctx);
    // Ruling 525: the fixed code is set on this flow's challenge only when it matches the hash;
    // verify_otp_login below then checks it (tries, locks) exactly as any code.
    if (review) await this.review.armIfMatches(mobile, sha256(flowSecret), body.code);
    const deviceHash = await this.deviceHashFor(deviceToken, body.client);
    const r = await this.infra.authPool.query<{
      outcome: string;
      person_id: string | null;
      tries_left: number | null;
      device_id: string | null;
      retry_after_s: number | null;
    }>(
      `SELECT outcome, person_id, tries_left, device_id, retry_after_s
         FROM auth.verify_otp_login($1, $2, $3, $4)`,
      [mobile, sha256(flowSecret), body.code, deviceHash],
    );
    const row = r.rows[0];
    switch (row?.outcome) {
      case 'ok':
        break;
      case 'wrong':
        throw loginError(HttpStatus.UNAUTHORIZED, 'otp_wrong', 'Wrong code', {
          triesLeft: row.tries_left ?? 0,
        });
      case 'expired':
        throw expired();
      // Security review 30-11 (072): the code's network is paused, as request_otp answers it.
      case 'limited':
        throw rateLimited(row.retry_after_s);
      case 'locked':
        throw locked(row.retry_after_s);
      case 'paused':
        throw paused(row.retry_after_s);
      default:
        throw new Error('verify_otp returned an unknown outcome');
    }
    const personId = row.person_id;
    if (personId === null) throw expired();
    const fresh = await this.identity.loadFresh(personId);
    if (fresh === null || !maySignIn(fresh)) throw expired();
    // Owner 08-12-2026: a brand login has no web screens; told only after a right code.
    if (fresh.brands !== null && body.client !== 'app') throw brandAppOnly();
    // Security I1: the number changed between verify_otp and this read (014 covers the rest).
    if (fresh.person.mobile !== mobile) throw expired();
    const ticket: LoginTicket = {
      personId,
      // The lane fixed when the code was requested, never the token sent now.
      deviceId: row.device_id,
      client: body.client,
      uaFamily: body.client === 'app' ? 'app' : browserFamily(ctx.userAgent),
      country: ctx.country,
      kind: sessionKindFor(ctx.userAgent, transportOf(body.client)),
      city: ctx.city,
      label: deviceLabel(ctx.userAgent),
      version: fresh.person.version,
      ...(review && { review: true as const }),
      ...(attested !== null && { attest: attested }),
    };
    await this.tickets.put(flowSecret, ticket);
    return this.advance(flowSecret, fresh, undefined, false, deviceToken, ctx);
  }

  /**
   * Accepts privacy and/or a firm for a verified login. `source` is where the flow secret
   * came from (cookie = web, header = app); it must match the client that verified.
   */
  async complete(
    body: LoginCompleteBody,
    flowSecret: string | undefined,
    source: LoginClient,
    deviceToken: string | undefined,
    ctx: LoginContext,
  ): Promise<LoginResult> {
    const wellFormed = flowSecret !== undefined && FLOW_FORMAT.test(flowSecret);
    const ticket = wellFormed ? await this.tickets.peek(flowSecret) : null;
    // Ruling 525: a reviewer's verified login may finish abroad while the gate is still open.
    if (!(ticket?.review === true && (await this.review.open()))) this.assertRegion(ctx);
    if (!wellFormed || ticket === null || ticket.client !== source) throw ticketMissing();
    await this.ipBudget('complete', ctx);
    const fresh = await this.identity.loadFresh(ticket.personId);
    // Security I1: a person changed since verify (new number, block, role) starts again.
    if (fresh === null || !maySignIn(fresh) || fresh.person.version !== ticket.version) {
      await this.tickets.take(flowSecret);
      throw ticketMissing();
    }
    const accept = body.acceptPrivacyVersion;
    if (accept !== undefined) {
      if (accept !== PRIVACY_NOTICE.version) throw privacyRequired();
      if (fresh.person.privacyVersion !== accept) {
        await this.infra.authPool.query(
          `UPDATE auth.person SET privacy_version = $2, privacy_accepted_at = now() WHERE id = $1`,
          [ticket.personId, accept],
        );
        fresh.person.privacyVersion = accept;
      }
    } else if (fresh.person.privacyVersion !== PRIVACY_NOTICE.version) {
      throw privacyRequired();
    }
    // A call that only accepted privacy may get pick_firm next; one that did not must name a firm.
    return this.advance(flowSecret, fresh, body.firmId, accept === undefined, deviceToken, ctx);
  }

  private async advance(
    flowSecret: string,
    fresh: FreshIdentity,
    firmId: string | undefined,
    mustNameFirm: boolean,
    deviceToken: string | undefined,
    ctx: LoginContext,
  ): Promise<LoginResult> {
    if (fresh.person.privacyVersion !== PRIVACY_NOTICE.version)
      return { done: false, step: { next: 'privacy', privacy: PRIVACY_NOTICE } };
    // Owner 08-12-2026: a brand login has no store to choose.
    if (fresh.brands !== null) {
      const ticket = await this.tickets.take(flowSecret);
      if (ticket === null || ticket.client !== 'app') throw ticketMissing();
      return this.finish(ticket, BRAND_VIEW_FIRM_ID, deviceToken, ctx);
    }
    let firm = fresh.firms[0];
    if (firmId !== undefined) {
      firm = fresh.firms.find((f) => f.id === firmId);
      if (firm === undefined) throw firmRequired();
    } else if (fresh.firms.length >= 2) {
      if (mustNameFirm) throw firmRequired();
      return {
        done: false,
        step: { next: 'pick_firm', firms: fresh.firms.map(({ id, name }) => ({ id, name })) },
      };
    }
    if (firm === undefined) throw ticketMissing();
    // Single use: a second complete with the same flow secret finds no ticket.
    const ticket = await this.tickets.take(flowSecret);
    if (ticket === null) throw ticketMissing();
    return this.finish(ticket, firm.id, deviceToken, ctx);
  }

  /**
   * Ends a verified login: enrols a new device (keeping at most 3) with a login alert, audits,
   * stamps last_login_at, then creates the session from a fresh read of person and firm.
   */
  async finish(
    ticket: LoginTicket,
    firmId: string,
    presentedDeviceToken: string | undefined,
    ctx: LoginContext,
  ): Promise<LoginResult> {
    const db = await this.infra.authPool.connect();
    let fresh: FreshIdentity | null;
    let deviceId = ticket.deviceId;
    let newToken: string | null = null;
    let evicted: string[] = [];
    try {
      await db.query('BEGIN');
      fresh = await this.identity.loadFresh(ticket.personId, db);
      const brand = fresh?.brands !== null && fresh?.brands !== undefined;
      if (
        fresh === null ||
        fresh.person.version !== ticket.version ||
        (brand
          ? firmId !== BRAND_VIEW_FIRM_ID || !maySignIn(fresh) || ticket.client !== 'app'
          : !fresh.firms.some((f) => f.id === firmId))
      ) {
        await db.query('ROLLBACK');
        throw ticketMissing();
      }
      // A trusted device removed since the code was verified is enrolled afresh.
      if (deviceId !== null && !(await this.devices.touch(deviceId, db))) deviceId = null;
      if (deviceId === null) {
        const d = await this.devices.enrol(
          ticket.personId,
          ticket.label,
          ticket.uaFamily,
          ticket.city,
          db,
          // Ruling 562: the demo number is shared by up to 20 phones at a presentation; with the
          // usual 3, every 4th phone signed the least recently used one out.
          ticket.review === true ? REVIEW_MAX_TRUSTED_DEVICES : MAX_TRUSTED_DEVICES,
        );
        deviceId = d.id;
        newToken = d.token;
        evicted = d.evicted;
        // Security I2: through the capped, sanitising function (014); no plain outbox INSERT.
        // Ruling 525: the store reviewer's new-device alert goes nowhere (nobody real to tell).
        if (ticket.review !== true)
          await db.query('SELECT auth.queue_login_alert($1, $2, $3, $4)', [
            ticket.personId,
            ticket.label,
            ticket.city,
            new Date(this.clock.now()).toISOString(),
          ]);
        for (const old of evicted) {
          await this.audit(db, ticket.personId, firmId, 'device.evicted', { deviceId: old }, ctx);
          // Ruling 43: the 4th trusted device drops the least recently used one, with an alert.
          await db.query(
            `INSERT INTO audit.alert (severity, code, detail)
             VALUES (2, 'trusted_device_evicted', $1)`,
            [{ personId: ticket.personId, deviceId: old }],
          );
        }
      }
      await this.audit(
        db,
        ticket.personId,
        firmId,
        newToken === null ? 'login.ok' : 'login.new_device',
        // Ruling 533: a sign-in whose code request passed the device check names the platform.
        { deviceId, ...(ticket.attest !== undefined && { attest: ticket.attest }) },
        ctx,
      );
      // Owner 08-12-2026: a brand login's sign-in is marked too, with the brands it may see.
      if (brand && fresh.brands !== null)
        await this.audit(
          db,
          ticket.personId,
          null,
          'login.brand',
          {
            deviceId,
            brands: fresh.brands.join(','),
          },
          ctx,
        );
      // Ruling 525: every store reviewer sign-in carries its own marker beside the normal event.
      if (ticket.review === true)
        await this.audit(db, ticket.personId, firmId, 'login.review', { deviceId }, ctx);
      await db.query('UPDATE auth.person SET last_login_at = now() WHERE id = $1', [
        ticket.personId,
      ]);
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      db.release();
    }
    for (const old of evicted) await this.sessions.destroyAllForDevice(old);
    // Security review 30-11: signing in again on a trusted device ends that device's older
    // sessions, so a token left behind (an old app install, a copied bearer) stops working.
    if (newToken === null) await this.sessions.destroyAllForDevice(deviceId);
    const brands = fresh.brands;
    const firm =
      brands !== null
        ? { id: BRAND_VIEW_FIRM_ID, name: 'Brand view', role: 'viewer' as const }
        : fresh.firms.find((f) => f.id === firmId);
    if (firm === undefined) throw ticketMissing();
    this.cache.evict(ticket.personId);
    const sid = await this.sessions.create({
      personId: ticket.personId,
      firmId: firm.id,
      role: firm.role,
      personVersion: fresh.person.version,
      kind: ticket.kind,
      deviceId,
      uaFamily: ticket.uaFamily,
      country: ticket.country,
      transport: transportOf(ticket.client),
      ...(ticket.review === true && { review: true as const }),
      // Owner 08-12-2026: a brand login's session names its brands (and no store).
      ...(brands !== null && { brands }),
    });
    // Renew the trusted-device cookie only with the token that really is this device's.
    let renew: string | null = null;
    const presented = await this.deviceHashFor(presentedDeviceToken, ticket.client);
    if (newToken === null && presented !== null && presentedDeviceToken !== undefined) {
      const owner = await this.devices.findByToken(ticket.personId, presented);
      if (owner === deviceId) renew = presentedDeviceToken;
    }
    return {
      done: true,
      firm: { id: firm.id, name: firm.name },
      client: ticket.client,
      sid,
      deviceToken: newToken ?? renew,
      newDevice: newToken !== null,
    };
  }

  /** audit.event with ids only (never a mobile, code, token or label). */
  private async audit(
    db: { query: (sql: string, args: unknown[]) => Promise<unknown> },
    personId: string,
    firmId: string | null,
    action: string,
    detail: Record<string, string | null>,
    ctx: LoginContext,
  ): Promise<void> {
    await db.query(
      `INSERT INTO audit.event (actor_person_id, firm_id, action, detail, request_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [personId, firmId === BRAND_VIEW_FIRM_ID ? null : firmId, action, detail, ctx.requestId],
    );
  }
}
