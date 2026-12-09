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
  /**
   * Ruling 543 (amended 09-12-2026, deep review H1): set on the session a firm switch has just
   * made, and dropped by the first request that presents it (`get`). While it is set nobody has
   * used the new sid yet, so the switch's answer may really have been lost: only then may the
   * switch be asked again with the old sid (`replaySwitch`).
   */
  unclaimed?: true;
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
    /**
     * The one replay of a lost switch answer: if the tombstone KEYS[1] still reads ARGV[1] and
     * the successor KEYS[2] still reads ARGV[2] (nobody has used it), the successor is replaced
     * by KEYS[3] (data ARGV[3], PX ARGV[4]), KEYS[1] becomes ARGV[6] (spent, same expiry) and
     * KEYS[6] = ARGV[7] for ARGV[8] ms. 0 (nothing changed) otherwise.
     */
    replaySession(
      oldTombstone: string,
      successorKey: string,
      newKey: string,
      personSet: string,
      deviceSet: string,
      successorTombstone: string,
      expectTombstone: string,
      expectSuccessor: string,
      data: string,
      px: number,
      setPx: number,
      spentTombstone: string,
      successorTombstoneValue: string,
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
 * Ruling 543 amended (deep review H1): one compare-and-swap step, so two replays of the same
 * tombstone can never both succeed, and a successor that was used meanwhile is never replaced.
 */
const REPLAY_SESSION = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[2] then return 0 end
local left = redis.call('PTTL', KEYS[1])
if left <= 0 then return 0 end
redis.call('SET', KEYS[1], ARGV[6], 'PX', left)
redis.call('DEL', KEYS[2])
redis.call('SREM', KEYS[4], KEYS[2])
redis.call('SREM', KEYS[5], KEYS[2])
redis.call('SET', KEYS[3], ARGV[3], 'PX', ARGV[4])
redis.call('SADD', KEYS[4], KEYS[3])
redis.call('PEXPIRE', KEYS[4], ARGV[5])
redis.call('SADD', KEYS[5], KEYS[3])
redis.call('PEXPIRE', KEYS[5], ARGV[5])
redis.call('SET', KEYS[6], ARGV[7], 'PX', ARGV[8])
return 1
`;

/**
 * Ruling 543: how long a replaced sid is remembered as "replaced" (not "ended"). In this window a
 * late request with it is answered `session_rotated` (the guard), and the switch that replaced it
 * can be asked again ONCE when its answer was lost (`replaySwitch`). The tombstone holds the
 * successor's hash, the store it was switched to and whether the one replay is still open
 * (`<hash>|<firmId>|r`, or `|x` once spent or not offered); never a sid, and it gives the old sid
 * no access to any data. Amended 09-12-2026 (deep review H1): 30 s, was 120 s.
 */
export const ROTATED_TOMBSTONE_MS = 30_000;
/** A replaced sid may itself have been replaced again: how far the chain is followed. */
const ROTATED_HOPS = 8;

/** `rotate` found its session already gone (replaced by another switch, logged out, expired). */
export class SessionGoneError extends Error {
  constructor() {
    super('session to rotate is gone');
    this.name = 'SessionGoneError';
  }
}

/**
 * `replaySwitch` refused: the one replay is spent, the switch was for another store, or the new
 * session has been used already (the answer was not lost). Nothing was changed.
 */
export class ReplayRefusedError extends Error {
  constructor() {
    super('switch replay refused');
    this.name = 'ReplayRefusedError';
  }
}

const HASH = /^[0-9a-f]{64}$/;

/** A tombstone's value: the successor, the store of the switch, and whether a replay is open. */
interface Tombstone {
  hash: string;
  firmId: string | null;
  replayable: boolean;
}

function parseTombstone(raw: string | null): Tombstone | null {
  if (raw === null) return null;
  const [hash, firmId, flag] = raw.split('|');
  if (hash === undefined || !HASH.test(hash)) return null;
  // A bare hash (written by 781c6ce1, gone 120 s after the deploy): "replaced", never replayable.
  return { hash, firmId: firmId ?? null, replayable: flag === 'r' && firmId !== undefined };
}

const tombstoneValue = (hash: string, firmId: string, replayable: boolean): string =>
  `${hash}|${firmId}|${replayable ? 'r' : 'x'}`;

function defineScripts(redis: Redis): void {
  if (typeof (redis as Partial<Redis>).destroySessionSet !== 'function')
    redis.defineCommand('destroySessionSet', { numberOfKeys: 1, lua: DESTROY_SESSION_SET });
  if (typeof (redis as Partial<Redis>).rotateSession !== 'function')
    redis.defineCommand('rotateSession', { numberOfKeys: 5, lua: ROTATE_SESSION });
  if (typeof (redis as Partial<Redis>).replaySession !== 'function')
    redis.defineCommand('replaySession', { numberOfKeys: 6, lua: REPLAY_SESSION });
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
    unclaimed: z.literal(true).optional(),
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
   * short tombstone for the old sid (ROTATED_TOMBSTONE_MS) naming the store switched to, with its
   * one replay open; the new session is `unclaimed` until a request presents it.
   */
  async rotate(
    sid: string,
    patch: Pick<SessionData, 'firmId'> & Partial<Pick<SessionData, 'role'>>,
  ): Promise<string> {
    const s = await this.get(sid);
    if (s === null) throw new SessionGoneError();
    const n = this.successor(s, patch);
    const done = await this.redis().rotateSession(
      keyOf(sid),
      keyOf(n.sid),
      personKey(s.personId),
      deviceKey(s.deviceId),
      tombstoneOf(hashOf(sid)),
      n.data,
      n.px,
      LONGEST_ABSOLUTE,
      tombstoneValue(hashOf(n.sid), patch.firmId, true),
      ROTATED_TOMBSTONE_MS,
    );
    if (done !== 1) throw new SessionGoneError();
    return n.sid;
  }

  /** A new sid for `s` (with `patch`), unclaimed; createdAt kept. */
  private successor(
    s: SessionData,
    patch: Partial<Pick<SessionData, 'firmId' | 'role'>>,
  ): { sid: string; data: string; px: number } {
    const sid = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const data: SessionData = { ...s, ...patch, lastSeenAt: now, unclaimed: true };
    const life = SESSION_LIFETIME[s.kind];
    const ttl = Math.min(life.idle, s.createdAt + life.absolute - now);
    return { sid, data: JSON.stringify(data), px: Math.max(ttl, 1) };
  }

  /**
   * Ruling 543 amended (deep review H1, M2): the session that replaced `sid` directly (one hop),
   * while its tombstone lasts and it is live, with its key (so the guard can end THAT session on
   * a theft signal). Reads only. Null otherwise.
   */
  async replacedBy(sid: string): Promise<{ key: string; session: SessionData } | null> {
    const hop = await this.directSuccessor(sid);
    return hop === null ? null : { key: hop.key, session: hop.session };
  }

  private async directSuccessor(sid: string): Promise<{
    tombKey: string;
    tombRaw: string;
    tomb: Tombstone;
    key: string;
    raw: string;
    session: SessionData;
  } | null> {
    if (!SessionStore.isWellFormed(sid)) return null;
    const tombKey = tombstoneOf(hashOf(sid));
    const tombRaw = await this.redis().get(tombKey);
    const tomb = parseTombstone(tombRaw);
    if (tombRaw === null || tomb === null) return null;
    const key = `sess:${tomb.hash}`;
    const raw = await this.redis().get(key);
    const parsed = Stored.safeParse(safeJson(raw));
    if (raw === null || !parsed.success || !this.live(parsed.data)) return null;
    return { tombKey, tombRaw, tomb, key, raw, session: parsed.data };
  }

  private live(s: SessionData): boolean {
    const life = SESSION_LIFETIME[s.kind];
    const now = this.clock.now();
    return now - s.lastSeenAt < life.idle && s.createdAt + life.absolute - now > 0;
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
      const t = parseTombstone(await this.redis().get(tombstoneOf(hash)));
      if (t === null) return null;
      const key = `sess:${t.hash}`;
      const parsed = Stored.safeParse(safeJson(await this.redis().get(key)));
      if (parsed.success) return this.live(parsed.data) ? { key, session: parsed.data } : null;
      hash = t.hash; // replaced again: follow on
    }
    return null;
  }

  /** True while `sid` names a live session, or was replaced moments ago by one that is live. */
  async alive(sid: string): Promise<boolean> {
    return (await this.peek(sid)) !== null || (await this.rotatedTo(sid)) !== null;
  }

  /**
   * Ruling 543, amended 09-12-2026 (deep review H1): the firm switch asked again with the sid it
   * replaced, because its answer was lost on the way to the phone. The successor is replaced once
   * more and that new sid returned, so the raw successor never has to be stored. Only:
   * - the session the switch made directly (one hop, never the end of a later chain);
   * - for the same store as that switch (`firmId`);
   * - once per tombstone (spent in the same atomic step as the replacement);
   * - while nobody has used the successor (`unclaimed`): once the phone has the answer and uses
   *   it, a copy of the old sid can no longer push it out.
   * The session the replay makes cannot itself be replayed. Throws SessionGoneError when there is
   * no live successor, ReplayRefusedError for anything else.
   */
  async replaySwitch(sid: string, firmId: string): Promise<string> {
    const hop = await this.directSuccessor(sid);
    if (hop === null) throw new SessionGoneError();
    const { tomb, session: s } = hop;
    if (!tomb.replayable || tomb.firmId !== firmId || s.unclaimed !== true)
      throw new ReplayRefusedError();
    const n = this.successor(s, {});
    const done = await this.redis().replaySession(
      hop.tombKey,
      hop.key,
      keyOf(n.sid),
      personKey(s.personId),
      deviceKey(s.deviceId),
      tombstoneOf(tomb.hash),
      hop.tombRaw,
      hop.raw,
      n.data,
      n.px,
      LONGEST_ABSOLUTE,
      tombstoneValue(tomb.hash, firmId, false),
      tombstoneValue(hashOf(n.sid), firmId, false),
      ROTATED_TOMBSTONE_MS,
    );
    if (done !== 1) throw new ReplayRefusedError();
    return n.sid;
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
    // Deep review H1: the first request that presents a new session claims it (no replay after).
    const touched: SessionData = { ...s, lastSeenAt: now };
    delete touched.unclaimed;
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
    await this.destroyStored(keyOf(sid));
  }

  /**
   * Ends the session stored under `key` (`sess:<hash>`, as `replacedBy` returns it). Deep review
   * M2: a theft signal on a replaced sid ends the live session it was judged against.
   */
  async destroyStored(key: string): Promise<void> {
    if (!/^sess:[0-9a-f]{64}$/.test(key)) return;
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
