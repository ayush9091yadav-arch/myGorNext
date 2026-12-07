import { createHash, randomBytes } from 'node:crypto';
import {
  ATTEST_CHALLENGE_TTL_SECONDS,
  attestClientData,
  type AttestChallengeResponse,
  type AttestMode,
  type AttestPlatform,
  type AttestProof,
  appVersionBelow,
} from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { AppConfig } from '../../config.js';
import { type Clock, CLOCK, CONFIG, Infra, LOGGER } from '../../infra.js';
import { ipKeys } from '../request-context.js';
import { fixedWindowHit } from '../session-rate.js';
import { APPLE_APP_ATTEST_ROOT_PEM } from './apple-root.js';
import { fromBase64, verifyAssertion, verifyAttestation } from './app-attest.js';
import { PLAY_DECODER, type PlayIntegrityDecoder, playVerdictProblem } from './play-integrity.js';

/** The root an iPhone attestation must chain to; a test swaps in its own test root. */
export const APPLE_ROOT_PEM = Symbol('APPLE_ROOT_PEM');
export const appleRootProvider = { provide: APPLE_ROOT_PEM, useValue: APPLE_APP_ATTEST_ROOT_PEM };

/** Challenges one IP (IPv6 /64) may ask for in an hour; each proof spends one. */
export const ATTEST_CHALLENGES_PER_IP_HOUR = 30;
/** Uses of one iPhone key in a day above which it is logged as a possible farm. */
export const ATTEST_KEY_BUSY_PER_DAY = 50;
/** An iPhone key not used for this long is deleted; the phone attests a new one. */
export const ATTEST_KEY_RETENTION_DAYS = 180;

/**
 * pass: genuine app on a genuine phone. fail: the proof was checked and refused.
 * unavailable: it could not be checked (Google or Redis not reachable, platform not set up).
 * challenge_invalid: the challenge is unknown, used or expired.
 */
export type AttestOutcome =
  | { result: 'pass' }
  | { result: 'fail'; reason: string }
  | { result: 'unavailable'; reason: string }
  | { result: 'challenge_invalid' };

const sha256 = (v: string | Buffer): Buffer => createHash('sha256').update(v).digest();
const challengeKey = (challenge: string) => `attest:ch:${sha256(challenge).toString('hex')}`;

export class AttestRateLimited extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('attest challenge rate limited');
  }
}

/**
 * Ruling 533: app attestation for app sign-in. Issues single-use challenges and verifies the
 * proof an app sends with its code request. Never logs a challenge, a token or a key id; a log
 * line names the platform, the outcome and a fixed reason word only.
 */
@Injectable()
export class AttestService {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(PLAY_DECODER) private readonly play: PlayIntegrityDecoder,
    @Inject(APPLE_ROOT_PEM) private readonly appleRoot: string,
  ) {}

  /** The mode for one platform: `off` when the switch is off or the platform is not set up. */
  modeFor(platform: AttestPlatform): AttestMode {
    const a = this.cfg.attest;
    return (platform === 'ios' ? a.ios : a.android) === undefined ? 'off' : a.mode;
  }

  /**
   * A new single-use challenge (5 minutes), or `{ mode: 'off' }` with none when attestation is
   * off for this platform or the app is older than ATTEST_MIN_APP_VERSION. 30 an hour per IP.
   */
  async challenge(
    platform: AttestPlatform,
    appVersion: unknown,
    ip: string,
  ): Promise<AttestChallengeResponse> {
    const mode = this.modeFor(platform);
    if (mode === 'off' || appVersionBelow(appVersion, this.cfg.attest.minAppVersion))
      return { mode: 'off' };
    const hit = await fixedWindowHit(
      this.infra.redis,
      `rate:attest:challenge:${ipKeys(ip).ipKey}`,
      ATTEST_CHALLENGES_PER_IP_HOUR,
      3600,
    );
    if (!hit.ok) throw new AttestRateLimited(hit.retryAfterSeconds);
    const challenge = randomBytes(32).toString('base64url');
    await this.infra.redis.set(
      challengeKey(challenge),
      platform,
      'EX',
      ATTEST_CHALLENGE_TTL_SECONDS,
    );
    return { mode, challenge, expiresInSeconds: ATTEST_CHALLENGE_TTL_SECONDS };
  }

  /** Verifies one proof for one number; logs `attest.result`. Never throws. */
  async verify(proof: AttestProof, mobile10: string): Promise<AttestOutcome> {
    const started = this.clock.now();
    let out: AttestOutcome;
    try {
      out = await this.check(proof, mobile10);
    } catch (err) {
      // Redis, Postgres or Google could not be asked: never a pass, never a refusal of the phone.
      // Only our own fixed words are logged (decode_timeout, key_file_invalid, ...); a driver's
      // message may name hosts or values.
      const word =
        err instanceof Error && /^[a-z0-9_]{1,40}$/.test(err.message) ? err.message : 'error';
      out = { result: 'unavailable', reason: word };
    }
    this.log.info(
      {
        platform: proof.platform,
        kind: proof.kind,
        result: out.result,
        ...('reason' in out && { reason: out.reason }),
        mode: this.cfg.attest.mode,
        ms: this.clock.now() - started,
      },
      'attest.result',
    );
    return out;
  }

  private async check(proof: AttestProof, mobile10: string): Promise<AttestOutcome> {
    // Single use: the challenge is gone whatever the proof turns out to be.
    const issuedFor = await this.infra.redis.getdel(challengeKey(proof.challenge));
    if (issuedFor !== proof.platform) return { result: 'challenge_invalid' };
    const clientDataHash = sha256(attestClientData(proof.challenge, mobile10));
    // A Play Integrity token goes to Google as it came; only Apple's object is decoded here.
    if (proof.platform === 'android') return this.checkPlay(proof.data, clientDataHash);
    const data = fromBase64(proof.data);
    if (data === null) return { result: 'fail', reason: 'malformed' };
    return this.checkApple(proof, data, clientDataHash);
  }

  private async checkApple(
    proof: Extract<AttestProof, { platform: 'ios' }>,
    data: Buffer,
    clientDataHash: Buffer,
  ): Promise<AttestOutcome> {
    const ios = this.cfg.attest.ios;
    if (ios === undefined) return { result: 'unavailable', reason: 'not_configured' };
    const keyId = Buffer.from(proof.keyId, 'base64');
    const keyHash = sha256(keyId);
    const db = this.infra.authPool;
    if (proof.kind === 'attestation') {
      const r = verifyAttestation({
        attestation: data,
        keyId,
        clientDataHash,
        appId: ios.appId,
        env: this.cfg.attest.env,
        rootPem: this.appleRoot,
        now: this.clock.now(),
      });
      if (!r.ok) return { result: 'fail', reason: r.reason };
      // A key is attested once; the same key a second time is a replay of its attestation.
      const ins = await db.query(
        `INSERT INTO auth.app_attest_key (key_id_hash, public_key, receipt, env)
         VALUES ($1, $2, $3, $4) ON CONFLICT (key_id_hash) DO NOTHING`,
        [keyHash, r.publicKey, r.receipt, r.env],
      );
      if (ins.rowCount !== 1) return { result: 'fail', reason: 'key_known' };
      await db.query(
        `DELETE FROM auth.app_attest_key
          WHERE last_used_at < now() - make_interval(days => $1)`,
        [ATTEST_KEY_RETENTION_DAYS],
      );
      return { result: 'pass' };
    }
    const row = (
      await db.query<{ public_key: Buffer; counter: string }>(
        'SELECT public_key, counter FROM auth.app_attest_key WHERE key_id_hash = $1',
        [keyHash],
      )
    ).rows[0];
    // The app drops a key the server does not know and attests a new one next time.
    if (row === undefined) return { result: 'fail', reason: 'key_unknown' };
    const r = verifyAssertion({
      assertion: data,
      clientDataHash,
      publicKey: row.public_key,
      storedCounter: Number(row.counter),
      appId: ios.appId,
    });
    if (!r.ok) return { result: 'fail', reason: r.reason };
    // Two assertions racing with the same counter: only one row update wins.
    const up = await db.query(
      `UPDATE auth.app_attest_key SET counter = $2, last_used_at = now()
        WHERE key_id_hash = $1 AND counter < $2`,
      [keyHash, r.counter],
    );
    if (up.rowCount !== 1) return { result: 'fail', reason: 'counter' };
    await this.noteKeyUse(keyHash);
    return { result: 'pass' };
  }

  /** One device asking for many codes a day looks like a farm: logged, never refused here. */
  private async noteKeyUse(keyHash: Buffer): Promise<void> {
    try {
      const hit = await fixedWindowHit(
        this.infra.redis,
        `attest:uses:${keyHash.toString('hex')}`,
        ATTEST_KEY_BUSY_PER_DAY,
        86_400,
      );
      if (!hit.ok) this.log.warn({ platform: 'ios' }, 'attest.key_busy');
    } catch {
      // a signal only
    }
  }

  private async checkPlay(token: string, clientDataHash: Buffer): Promise<AttestOutcome> {
    const android = this.cfg.attest.android;
    if (android === undefined) return { result: 'unavailable', reason: 'not_configured' };
    const verdict = await this.play.decode(token);
    const problem = playVerdictProblem(verdict, {
      packageName: android.packageName,
      requestHash: clientDataHash.toString('base64url'),
      certSha256Hex: android.certSha256Hex,
      minVersionCode: android.minVersionCode,
      now: this.clock.now(),
    });
    return problem === null ? { result: 'pass' } : { result: 'fail', reason: problem };
  }
}
