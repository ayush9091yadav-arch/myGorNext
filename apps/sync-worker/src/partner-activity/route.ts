import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Logger } from 'pino';
import { reasonOf } from '../notify/otp-dispatcher.js';
import { EVENT_ID, PROVISIONING_HEADERS as H } from '../provisioning/contract.js';
import { sign, verifySignature } from '../provisioning/signature.js';
import { ACTIVITY_PATH, ActivityRequest, MAX_REQUEST_BYTES } from './contract.js';
import { UnknownStoreError, buildActivity } from './query.js';

export interface PartnerActivityDeps {
  /** portal_sync */
  pool: pg.Pool;
  /** PARTNER_ACTIVITY_KEYS; empty: the route answers 404. */
  keys: Map<string, Buffer>;
  log: Logger;
  now?: () => number;
  /** Lookups per minute: per Sales Connect user, and in all. One open panel refreshes twice a minute. */
  perUserPerMinute?: number;
  totalPerMinute?: number;
}

/** A sliding one-minute window of timestamps per key. */
class Window {
  private readonly hits = new Map<string, number[]>();
  allow(key: string, now: number, limit: number): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 500)
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= 60_000)) this.hits.delete(k);
    return true;
  }
}

/**
 * `POST /provisioning/v1/activity` on the provisioning receiver (same source-IP check, same
 * https, hooks of that server). Signed with PARTNER_ACTIVITY_KEYS (its own); the answer is signed
 * the same way. 404 until a key is set. Every lookup writes one `partner_activity.lookup` audit
 * event naming who asked (a Sales Connect user) and the Partner User asked about.
 */
export function registerPartnerActivity(app: FastifyInstance, deps: PartnerActivityDeps): void {
  const now = deps.now ?? Date.now;
  const users = new Window();
  const all = new Window();
  const perUser = deps.perUserPerMinute ?? 20;
  const total = deps.totalPerMinute ?? 120;

  app.post(ACTIVITY_PATH, async (req, reply) => {
    if (deps.keys.size === 0) return reply.code(404).send({ error: 'not_found' });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (raw.length > MAX_REQUEST_BYTES) return reply.code(413).send({ error: 'too_large' });
    const header = (name: string): string => {
      const v = req.headers[name];
      return typeof v === 'string' ? v : '';
    };
    const eventId = header(H.eventId);
    const verdict = verifySignature(
      {
        keyId: header(H.keyId),
        timestamp: header(H.timestamp),
        eventId,
        signature: header(H.signature),
      },
      raw,
      deps.keys,
      now(),
    );
    if (!verdict.ok) {
      deps.log.warn({ reason: verdict.reason }, 'partner activity request refused');
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (!EVENT_ID.test(eventId)) return reply.code(400).send({ error: 'invalid_event_id' });
    let parsed: ReturnType<typeof ActivityRequest.safeParse>;
    try {
      parsed = ActivityRequest.safeParse(JSON.parse(raw.toString('utf8')));
    } catch {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const q = parsed.data;
    const t = now();
    if (!all.allow('*', t, total) || !users.allow(q.requestedBy, t, perUser)) {
      deps.log.warn({ personRef: q.personRef }, 'partner activity rate limited');
      return reply.code(429).header('retry-after', '30').send({ error: 'rate_limited' });
    }
    try {
      const key = deps.keys.get(verdict.keyId);
      if (key === undefined) return reply.code(401).send({ error: 'unauthorized' });
      // Auto-refreshes (`since`) are not logged one by one: only the opening and each older page.
      if (q.since === undefined)
        await deps.pool.query(`INSERT INTO audit.event (action, detail) VALUES ($1, $2)`, [
          'partner_activity.lookup',
          JSON.stringify({
            personRef: q.personRef,
            requestedBy: q.requestedBy,
            ...(q.store !== undefined && { store: q.store }),
            type: q.type,
            older: q.before !== undefined,
          }),
        ]);
      const result = await buildActivity(deps.pool, q, new Date(t));
      const body = JSON.stringify(result);
      const ts = String(Math.floor(t / 1000));
      const rid = randomUUID();
      reply
        .code(result.found ? 200 : 404)
        .header('content-type', 'application/json')
        .header(H.keyId, verdict.keyId)
        .header(H.timestamp, ts)
        .header(H.eventId, rid)
        .header(H.signature, sign(key, verdict.keyId, ts, rid, Buffer.from(body)));
      return reply.send(body);
    } catch (err) {
      if (err instanceof UnknownStoreError) return reply.code(422).send({ error: 'unknown_store' });
      deps.log.error({ reason: reasonOf(err) }, 'partner activity failed');
      return reply.code(500).send({ error: 'internal' });
    }
  });
}
