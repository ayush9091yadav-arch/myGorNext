import {
  type AttestChallengeResponse,
  type AttestProof,
  attestClientData,
} from '@mygronext/shared';

/**
 * App attestation for sign-in (Ruling 533): Apple App Attest on iPhone, Google Play Integrity
 * on Android, through the native module `@expo/app-integrity`. This file is the decision logic
 * only; everything it touches (the native module, the secure store, the API) is handed in, so it
 * runs in node tests. src/security/attest-native.ts wires the real ones.
 *
 * The rule that keeps everybody able to sign in: **any** doubt answers `null`, and the caller
 * then uses the Turnstile check exactly as before. No error from here ever reaches a screen.
 */

/** The part of `@expo/app-integrity` the app uses. */
export interface IntegrityNative {
  isSupported: boolean;
  generateKeyAsync(): Promise<string>;
  attestKeyAsync(keyId: string, challenge: string): Promise<string>;
  generateAssertionAsync(keyId: string, challenge: string): Promise<string>;
  prepareIntegrityTokenProviderAsync(cloudProjectNumber: string): Promise<void>;
  requestIntegrityCheckAsync(requestHash: string): Promise<string>;
}

export interface AttestDeps {
  /** 'ios', 'android', or anything else (the web build): no attestation. */
  platform: string;
  /** Null when the build has no native module (an older binary, Expo web). */
  native: IntegrityNative | null;
  /** The iPhone key record, a small JSON string in the secure store. */
  store: {
    get(): Promise<string | null>;
    set(value: string): Promise<void>;
    clear(): Promise<void>;
  };
  fetchChallenge(platform: 'ios' | 'android'): Promise<AttestChallengeResponse>;
  /** Android only: the Google Cloud project number built into the app (public). */
  cloudProjectNumber: string | undefined;
  /** base64url(SHA-256(utf8 text)), Play Integrity's requestHash. */
  sha256Base64Url(text: string): string;
  now(): number;
  /** Longest wait for one native or network step before giving up (to Turnstile). */
  stepTimeoutMs?: number;
}

/** What goes with the code request: the proof, and whether Turnstile must go too. */
export interface AttestPlan {
  mode: 'observe' | 'enforce';
  proof: AttestProof;
}

/** How the API took the proof: it stored/accepted it, refused it, or we cannot tell. */
export type AttestSettle = 'accepted' | 'rejected' | 'unknown';

const STEP_TIMEOUT_MS = 8_000;
/** A challenge is not used in its last 30 s (the request still has to reach the API). */
const CHALLENGE_MARGIN_MS = 30_000;
const SERVER_UNAVAILABLE = 'ERR_APP_INTEGRITY_SERVER_UNAVAILABLE';
const PROVIDER_INVALID = 'ERR_APP_INTEGRITY_PROVIDER_INVALID';

interface KeyRecord {
  keyId: string;
  /** True once the API has accepted this key's attestation. */
  attested: boolean;
}
interface Challenge {
  mode: 'observe' | 'enforce';
  challenge: string;
  until: number;
}

const codeOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';

function parseRecord(raw: string | null): KeyRecord | null {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<KeyRecord> | null;
    return v !== null && typeof v.keyId === 'string' && typeof v.attested === 'boolean'
      ? { keyId: v.keyId, attested: v.attested }
      : null;
  } catch {
    return null;
  }
}

export class Attestor {
  private pending: Promise<Challenge | null> | null = null;
  private prepared: Promise<boolean> | null = null;
  /** The iPhone key the last proof used, until the caller settles it. */
  private lastKey: KeyRecord | null = null;

  constructor(private readonly d: AttestDeps) {}

  /** The platform this phone can attest on, or null (then nothing here calls the API). */
  private platform(): 'ios' | 'android' | null {
    const { platform, native } = this.d;
    if (native === null) return null;
    if (platform === 'ios') return native.isSupported ? 'ios' : null;
    if (platform === 'android') return this.d.cloudProjectNumber !== undefined ? 'android' : null;
    return null;
  }

  private timed<T>(p: Promise<T>): Promise<T> {
    const ms = this.d.stepTimeoutMs ?? STEP_TIMEOUT_MS;
    return new Promise<T>((resolve, reject) => {
      const id = setTimeout(() => reject(new Error('attest timeout')), ms);
      p.then(
        (v) => {
          clearTimeout(id);
          resolve(v);
        },
        (e: unknown) => {
          clearTimeout(id);
          reject(e instanceof Error ? e : new Error('attest'));
        },
      );
    });
  }

  private async loadChallenge(platform: 'ios' | 'android'): Promise<Challenge | null> {
    try {
      const r = await this.timed(this.d.fetchChallenge(platform));
      if ((r.mode !== 'observe' && r.mode !== 'enforce') || !r.challenge) return null;
      const life = (r.expiresInSeconds ?? 300) * 1000;
      return {
        mode: r.mode,
        challenge: r.challenge,
        until: this.d.now() + life - CHALLENGE_MARGIN_MS,
      };
    } catch {
      // An older API (404), no network, a busy server: Turnstile.
      return null;
    }
  }

  /** Android: Google asks for the token provider to be prepared ahead of the request. */
  private prepare(): Promise<boolean> {
    const { native, cloudProjectNumber } = this.d;
    if (native === null || cloudProjectNumber === undefined) return Promise.resolve(false);
    this.prepared ??= this.timed(
      native.prepareIntegrityTokenProviderAsync(cloudProjectNumber),
    ).then(
      () => true,
      () => {
        this.prepared = null;
        return false;
      },
    );
    return this.prepared;
  }

  /**
   * Call when a sign-in step appears: fetches a challenge (and prepares Play Integrity) in the
   * background so the tap does not wait. Safe to call often; never throws.
   */
  warm(): void {
    const platform = this.platform();
    if (platform === null) return;
    this.pending ??= this.loadChallenge(platform);
    if (platform === 'android') void this.prepare();
  }

  /**
   * The proof for one code request for this number, or null: use Turnstile alone. Each call
   * spends one challenge. Never throws.
   */
  async proofFor(mobile10: string): Promise<AttestPlan | null> {
    this.lastKey = null;
    const platform = this.platform();
    if (platform === null) return null;
    try {
      let ch = await (this.pending ?? this.loadChallenge(platform));
      this.pending = null;
      if (ch !== null && this.d.now() >= ch.until) ch = await this.loadChallenge(platform);
      if (ch === null) return null;
      const clientData = attestClientData(ch.challenge, mobile10);
      const proof =
        platform === 'ios'
          ? await this.appleProof(ch.challenge, clientData)
          : await this.playProof(ch.challenge, clientData);
      return proof === null ? null : { mode: ch.mode, proof };
    } catch {
      return null;
    }
  }

  private async appleProof(challenge: string, clientData: string): Promise<AttestProof | null> {
    const native = this.d.native;
    if (native === null) return null;
    let rec = parseRecord(await this.d.store.get());
    try {
      if (rec === null) {
        rec = { keyId: await this.timed(native.generateKeyAsync()), attested: false };
        await this.d.store.set(JSON.stringify(rec));
      }
      // The module hashes the string itself (SHA-256) into App Attest's clientDataHash.
      const data = rec.attested
        ? await this.timed(native.generateAssertionAsync(rec.keyId, clientData))
        : await this.timed(native.attestKeyAsync(rec.keyId, clientData));
      this.lastKey = rec;
      return {
        platform: 'ios',
        kind: rec.attested ? 'assertion' : 'attestation',
        keyId: rec.keyId,
        data,
        challenge,
      };
    } catch (err) {
      // Apple's servers could not be reached: the key is fine, try again next time. Anything
      // else (a key the phone no longer has, one already attested): start over with a new key.
      if (codeOf(err) !== SERVER_UNAVAILABLE) await this.d.store.clear().catch(() => undefined);
      return null;
    }
  }

  private async playProof(challenge: string, clientData: string): Promise<AttestProof | null> {
    const native = this.d.native;
    if (native === null || !(await this.prepare())) return null;
    try {
      const data = await this.timed(
        native.requestIntegrityCheckAsync(this.d.sha256Base64Url(clientData)),
      );
      return { platform: 'android', kind: 'play', data, challenge };
    } catch (err) {
      // The provider went stale (Google says to prepare again); the next step re-prepares it.
      if (codeOf(err) === PROVIDER_INVALID) this.prepared = null;
      return null;
    }
  }

  /**
   * Tell the attestor how the API took the last proof. iPhone: an accepted attestation makes
   * the key the one to assert with from now on; a refused proof drops the key (a new one is
   * attested next time). Android keeps no state. Never throws.
   */
  async settle(outcome: AttestSettle): Promise<void> {
    const key = this.lastKey;
    this.lastKey = null;
    if (key === null) return;
    try {
      if (outcome === 'rejected') await this.d.store.clear();
      else if (outcome === 'accepted' && !key.attested)
        await this.d.store.set(JSON.stringify({ keyId: key.keyId, attested: true }));
    } catch {
      // the next sign-in sorts it out
    }
  }
}
