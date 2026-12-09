import { createHash, randomBytes } from 'node:crypto';
import { BRAND_VIEW_FIRM_ID, Role } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis, Result } from 'ioredis';
import { z } from 'zod';
import { type Clock, CLOCK, Infra } from '../infra.js';
import { type Transport, UA_FAMILIES, type UaFamily } from './request-context.js';

export type SessionKind = 'phone' | 'pc';

export interface SessionData {
  personId: string;
  firmId: string;
  role: Role;
  personVersion: number;
  kind: SessionKind;
  /** The device record this login belongs to; indexes `device-sess:<deviceId>`. */
  deviceId: string;
  /** Bound browser family (`app` for bearer); a change kills the session. */
  uaFamily: UaFamily;
  /** Country at login when the edge supplies one; must stay `IN`. */
  country: string | null;
  /** How the sid travels; a sid is only accepted on its own transport. */
  transport: Transport;
  /**
   * Ruling 525: started by the store reviewer's sign-in. Lives only while the Sales Connect
   * switch stays on (checked on every request); may be used from any country meanwhile.
   */
  review?: true;
  /**
   * Owner 08-12-2026: a brand login (no store). The brand codes the person may see; present only
   * then, and then `firmId` is BRAND_VIEW_FIRM_ID (no store has it) and `role` is `viewer`. The
   * guard lets such a session reach only the routes marked @BrandView (scope/brand-view.ts).
   */
  brands?: string[];
  createdAt: number;
  lastSeenAt: number;
}

declare module 'ioredis' {
  interface RedisCommander<Context> {
    /** Deletes every session listed in the set KEYS[1], their other index entries, and the set. */
    destroySessionSet(setKey: string): Result<number, Context>;
    /**
     * Replaces session KEYS[1] by KEYS[2] (data ARGV[1], PX ARGV[2]) and leaves the tombstone
     * KEYS[5] = ARGV[4] for ARGV[5] ms; 0 if KEYS[1] is gone.
     */
    rotateSession(
      oldKey: string,
      newKey: string,
      personSet: string,
      deviceSet: string,
      tombstone: string,
      data: string,
      px: number,
      setPx: number,
      successor: string,
      tombstonePx: number,
    ): Result<number, Context>;
  }
}

/**
 * One atomic step: a session created concurrently is either deleted here or indexed after
 * the set is gone (its own MULTI re-creates the set), never orphaned. Each member's JSON is
 * read so the session also leaves its other index (person or device) set.
 * Single-node Redis only: this script and ROTATE_SESSION touch keys not passed in KEYS (the
 * members and their other index set), which Redis Cluster does not allow.
 */
const DESTROY_SESSION_SET = `
local members = redis.call('SMEMBERS', KEYS[1])
for _, key in ipairs(members) do
  local raw = redis.call('GET', key)
  if raw then
    local ok, s = pcall(cjson.decode, raw)
    if ok and type(s) == 'table' then
      if type(s.personId) == 'string' then redis.call('SREM', 'person-sess:' .. s.personId, key) end
      if type(s.deviceId) == 'string' then redis.call('SREM', 'device-sess:' .. s.deviceId, key) end
    end
    redis.call('DEL', key)
  end
end
redis.call('DEL', KEYS[1])
return #members
`;

const ROTATE_SESSION = `
if redis.call('DEL', KEYS[1]) == 0 then return 0 end
redis.call('SREM', KEYS[3], KEYS[1])
redis.call('SREM', KEYS[4], KEYS[1])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[2])
redis.call('SADD', KEYS[3], KEYS[2])
redis.call('PEXPIRE', KEYS[3], ARGV[3])
redis.call('SADD', KEYS[4], KEYS[2])
redis.call('PEXPIRE', KEYS[4], ARGV[3])
redis.call('SET', KEYS[5], ARGV[4], 'PX', ARGV[5])
return 1
`;

/**
 * Ruling 543: how long a replaced sid is remembered as "replaced" (not "ended"). In this window a
 * late request with it is answered `session_rotated` (the guard), and the switch that replaced it
 * can be asked again when its answer was lost (`rotateSuccessor`). The tombstone holds hashes
 * only, never a sid, and gives the old sid no access to any data.
 */
export const ROTATED_TOMBSTONE_MS = 120_000;
/** A replaced sid may itself have been replaced again: how far the chain is followed. */
const ROTATED_HOPS = 8;

/** `rotate` found its session already gone (replaced by another switch, logged out, expired). */
export class SessionGoneError extends Error {
  constructor() {
    super('session to rotate is gone');
    this.name = 'SessionGoneError';
  }
}

function defineScripts(redis: Redis): void {
  if (typeof (redis as Partial<Redis>).destroySessionSet !== 'function')
    redis.defineCommand('destroySessionSet', { numberOfKeys: 1, lua: DESTROY_SESSION_SET });
  if (typeof (redis as Partial<Redis>).rotateSession !== 'function')
    redis.defineCommand('rotateSession', { numberOfKeys: 5, lua: ROTATE_SESSION });
}

const H = 3_600_000;
const D = 24 * H;
/** Idle and absolute lifetimes (ms), security design §4. */
export const SESSION_LIFETIME: Readonly<Record<SessionKind, { idle: number; absolute: number }>> = {
  phone: { idle: 7 * D, absolute: 30 * D },
  pc: { idle: 2 * H, absolute: 12 * H },
};
const LONGEST_ABSOLUTE = Math.max(...Object.values(SESSION_LIFETIME).map((l) => l.absolute));

/** Attributes for reply.setCookie(SESSION_COOKIE, sid, ...): __Host- prefix rules, no Domain. */
export const SESSION_COOKIE_OPTIONS = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/',
} as const;

/** 32 random bytes in base64url, unpadded. */
const SID_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const Stored = z
  .object({
    personId: z.uuid(),
    firmId: z.uuid(),
    role: Role,
    personVersion: z.number().int(),
    kind: z.enum(['phone', 'pc']),
    deviceId: z.uuid(),
    uaFamily: z.enum(UA_FAMILIES),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    transport: z.enum(['cookie', 'bearer']),
    review: z.literal(true).optional(),
    brands: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
    createdAt: z.number(),
    lastSeenAt: z.number(),
  })
  // A brand session is store-less, and only a brand session is: an unreadable mix is no session.
  .refine((s) => (s.brands !== undefined) === (s.firmId === BRAND_VIEW_FIRM_ID))
  .refine((s) => s.brands === undefined || (s.role === 'viewer' && s.review === undefined));

const hashOf = (sid: string) => createHash('sha256').update(sid).digest('hex');
const keyOf = (sid: string) => `sess:${hashOf(sid)}`;
const personKey = (personId: string) => `person-sess:${personId}`;
const deviceKey = (deviceId: string) => `device-sess:${deviceId}`;
/** The tombstone of a replaced session, by the hash in its key (`sess:<hash>`). */
const tombstoneOf = (hash: string) => `rotated:${hash}`;
const HASH = /^[0-9a-f]{64}$/;

/**
 * Sessions in Redis. Only sha256(sid) is ever stored; the raw sid lives in the cookie alone.
 * Redis TTL tracks the nearer of the idle and absolute deadlines; get() re-checks both
 * against the injected clock, so expiry never depends on Redis timing alone.
 */
@Injectable()
export class SessionStore {
  constructor(
    @Inject(Infra) private readonly infra: Infra,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    defineScripts(infra.redis);
  }

  static isWellFormed(sid: string): boolean {
    return SID_FORMAT.test(sid);
  }

  /** sha256(sid) in hex: the only form of a sid that may be stored or used as a key. */
  static hashOf(sid: string): string {
    return hashOf(sid);
  }

  async create(d: Omit<SessionData, 'createdAt' | 'lastSeenAt'>): Promise<string> {
    const sid = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const data: SessionData = { ...d, createdAt: now, lastSeenAt: now };
    const key = keyOf(sid);
    await this.redis()
      .multi()
      .set(key, JSON.stringify(data), 'PX', SESSION_LIFETIME[d.kind].idle)
      .sadd(personKey(d.personId), key)
      .pexpire(personKey(d.personId), LONGEST_ABSOLUTE)
      .sadd(deviceKey(d.deviceId), key)
      .pexpire(deviceKey(d.deviceId), LONGEST_ABSOLUTE)
      .exec()
      .then(failOnError);
    return sid;
  }

  /**
   * Replaces the sid (login, firm switch): the old one stops working in the same atomic step
   * the new one starts. createdAt is kept, so rotation never extends the absolute lifetime.
   * Throws SessionGoneError if the old session is gone. Ruling 543: the same step leaves a
   * short tombstone for the old sid (ROTATED_TOMBSTONE_MS).
   */
  async rotate(sid: string, patch: Partial<Pick<SessionData, 'firmId' | 'role'>>): Promise<string> {
    const s = await this.get(sid);
    if (s === null) throw new SessionGoneError();
    return this.rotateKey(keyOf(sid), s, patch);
  }

  private async rotateKey(
    oldKey: string,
    s: SessionData,
    patch: Partial<Pick<SessionData, 'firmId' | 'role'>>,
  ): Promise<string> {
    const next = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const data: SessionData = { ...s, ...patch, lastSeenAt: now };
    const life = SESSION_LIFETIME[s.kind];
    const ttl = Math.min(life.idle, s.createdAt + life.absolute - now);
    const done = await this.redis().rotateSession(
      oldKey,
      keyOf(next),
      personKey(s.personId),
      deviceKey(s.deviceId),
      tombstoneOf(oldKey.slice('sess:'.length)),
      JSON.stringify(data),
      Math.max(ttl, 1),
      LONGEST_ABSOLUTE,
      hashOf(next),
      ROTATED_TOMBSTONE_MS,
    );
    if (done !== 1) throw new SessionGoneError();
    return next;
  }

  /**
   * Ruling 543: the live session that replaced `sid` in the last ROTATED_TOMBSTONE_MS, or null
   * (never replaced, the window is over, or its successor has ended: logged out, expired,
   * revoked). Reads only; the successor is not touched and the old sid gets nothing from it.
   */
  async rotatedTo(sid: string): Promise<{ key: string; session: SessionData } | null> {
    if (!SessionStore.isWellFormed(sid)) return null;
    let hash = hashOf(sid);
    for (let hop = 0; hop < ROTATED_HOPS; hop++) {
      const next = await this.redis().get(tombstoneOf(hash));
      if (next === null || !HASH.test(next)) return null;
      const key = `sess:${next}`;
      const parsed = Stored.safeParse(safeJson(await this.redis().get(key)));
      if (parsed.success) {
        const s = parsed.data;
        const life = SESSION_LIFETIME[s.kind];
        const now = this.clock.now();
        if (now - s.lastSeenAt >= life.idle || s.createdAt + life.absolute - now <= 0) return null;
        return { key, session: s };
      }
      hash = next; // replaced again: follow on
    }
    return null;
  }

  /** True while `sid` names a live session, or was replaced moments ago by one that is live. */
  async alive(sid: string): Promise<boolean> {
    return (await this.peek(sid)) !== null || (await this.rotatedTo(sid)) !== null;
  }

  /**
   * Ruling 543: the firm switch asked again with the sid it replaced (its answer was lost on the
   * way to the phone). The live successor is replaced once more and that new sid returned, so the
   * raw successor never has to be stored. Throws SessionGoneError when there is none.
   */
  async rotateSuccessor(sid: string): Promise<string> {
    const live = await this.rotatedTo(sid);
    if (live === null) throw new SessionGoneError();
    return this.rotateKey(live.key, live.session, {});
  }

  /**
   * The session as stored, without touching it (Ruling 398: the usage writer names the person
   * and device of a login that was just made). Null when missing or unreadable.
   */
  async peek(sid: string): Promise<SessionData | null> {
    if (!SessionStore.isWellFormed(sid)) return null;
    const parsed = Stored.safeParse(safeJson(await this.redis().get(keyOf(sid))));
    return parsed.success ? parsed.data : null;
  }

  /** Returns the live session and extends its idle window, or null (and deletes it if expired). */
  async get(sid: string): Promise<SessionData | null> {
    if (!SessionStore.isWellFormed(sid)) return null;
    const key = keyOf(sid);
    const raw = await this.redis().get(key);
    if (raw === null) return null;
    const parsed = Stored.safeParse(safeJson(raw));
    if (!parsed.success) {
      await this.redis().del(key);
      return null;
    }
    const s = parsed.data;
    const life = SESSION_LIFETIME[s.kind];
    const now = this.clock.now();
    const absoluteLeft = s.createdAt + life.absolute - now;
    if (now - s.lastSeenAt >= life.idle || absoluteLeft <= 0) {
      await this.destroyKey(key, s);
      return null;
    }
    const touched: SessionData = { ...s, lastSeenAt: now };
    // XX: never resurrect a session destroyed meanwhile; if it was, the session is gone.
    const kept = await this.redis().set(
      key,
      JSON.stringify(touched),
      'PX',
      Math.min(life.idle, absoluteLeft),
      'XX',
    );
    return kept === null ? null : touched;
  }

  async destroy(sid: string): Promise<void> {
    if (!SessionStore.isWellFormed(sid)) return;
    const key = keyOf(sid);
    const parsed = Stored.safeParse(safeJson(await this.redis().get(key)));
    await this.destroyKey(key, parsed.success ? parsed.data : undefined);
  }

  /** Every session of the person, atomically (one Lua script). */
  async destroyAllForPerson(personId: string): Promise<void> {
    await this.redis().destroySessionSet(personKey(personId));
  }

  /** Every session of one device (logout this device, eviction, purge), atomically. */
  async destroyAllForDevice(deviceId: string): Promise<void> {
    await this.redis().destroySessionSet(deviceKey(deviceId));
  }

  private async destroyKey(
    key: string,
    s: Pick<SessionData, 'personId' | 'deviceId'> | undefined,
  ): Promise<void> {
    const m = this.redis().multi().del(key);
    if (s !== undefined) m.srem(personKey(s.personId), key).srem(deviceKey(s.deviceId), key);
    await m.exec().then(failOnError);
  }

  private redis() {
    return this.infra.redis;
  }
}

function safeJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function failOnError(res: [Error | null, unknown][] | null): void {
  if (res === null) throw new Error('redis transaction aborted');
  for (const [err] of res) if (err) throw err;
}
