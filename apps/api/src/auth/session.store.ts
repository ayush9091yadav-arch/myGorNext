import { createHash, randomBytes } from 'node:crypto';
import { Role } from '@mygronext/shared';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { type Clock, CLOCK, Infra } from '../infra.js';

export type SessionKind = 'phone' | 'pc';

export interface SessionData {
  personId: string;
  firmId: string;
  role: Role;
  personVersion: number;
  kind: SessionKind;
  createdAt: number;
  lastSeenAt: number;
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

const Stored = z.object({
  personId: z.uuid(),
  firmId: z.uuid(),
  role: Role,
  personVersion: z.number().int(),
  kind: z.enum(['phone', 'pc']),
  createdAt: z.number(),
  lastSeenAt: z.number(),
});

const keyOf = (sid: string) => `sess:${createHash('sha256').update(sid).digest('hex')}`;
const personKey = (personId: string) => `person-sess:${personId}`;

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
  ) {}

  static isWellFormed(sid: string): boolean {
    return SID_FORMAT.test(sid);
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
      .exec()
      .then(failOnError);
    return sid;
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
      await this.destroyKey(key, s.personId);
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
    await this.destroyKey(key, parsed.success ? parsed.data.personId : undefined);
  }

  async destroyAllForPerson(personId: string): Promise<void> {
    const pk = personKey(personId);
    const keys = await this.redis().smembers(pk);
    await this.redis()
      .multi()
      .del(pk, ...keys)
      .exec()
      .then(failOnError);
  }

  private async destroyKey(key: string, personId: string | undefined): Promise<void> {
    const m = this.redis().multi().del(key);
    if (personId !== undefined) m.srem(personKey(personId), key);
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
