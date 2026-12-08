import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Logger } from 'pino';
import { reasonOf } from '../notify/otp-dispatcher.js';
import { EVENT_ID, PROVISIONING_HEADERS as H } from '../provisioning/contract.js';
import { sign, verifySignature } from '../provisioning/signature.js';
import { BROADCAST_STATS_PATH, BroadcastStatsRequest, MAX_REQUEST_BYTES } from './contract.js';
import { buildBroadcastPeople, buildBroadcastStats } from './query.js';

export interface BroadcastStatsDeps {
  /** portal_sync */
  pool: pg.Pool;
  /** PARTNER_ACTIVITY_KEYS (the staff read key, shared with the activity read); empty: 404. */
  keys: Map<string, Buffer>;
  log: Logger;
  now?: () => number;
  /** Lookups per minute, in all (a form's Refresh button; the form also asks once when opened). */
  perMinute?: number;
}

/**
 * `POST /provisioning/v1/broadcast-stats` on the provisioning receiver (same source-IP check,
 * https and hooks). Signed with PARTNER_ACTIVITY_KEYS like the activity read (both are staff
 * reads of what stores did, Ruling 536); the answer is signed the same way. 404 until a key is
 * set. Each lookup writes one `broadcast_stats.lookup` audit event naming the asker.
 */
export function registerBroadcastStats(app: FastifyInstance, deps: BroadcastStatsDeps): void {
  const now = deps.now ?? Date.now;
  const limit = deps.perMinute ?? 120;
  let hits: number[] = [];

  app.post(BROADCAST_STATS_PATH, async (req, reply) => {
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
      deps.log.warn({ reason: verdict.reason }, 'broadcast stats request refused');
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (!EVENT_ID.test(eventId)) return reply.code(400).send({ error: 'invalid_event_id' });
    let parsed: ReturnType<typeof BroadcastStatsRequest.safeParse>;
    try {
      parsed = BroadcastStatsRequest.safeParse(JSON.parse(raw.toString('utf8')));
    } catch {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const q = parsed.data;
    const t = now();
    hits = hits.filter((h) => t - h < 60_000);
    if (hits.length >= limit) {
      deps.log.warn({ broadcastId: q.broadcastId }, 'broadcast stats rate limited');
      return reply.code(429).header('retry-after', '30').send({ error: 'rate_limited' });
    }
    hits.push(t);
    try {
      const key = deps.keys.get(verdict.keyId);
      if (key === undefined) return reply.code(401).send({ error: 'unauthorized' });
      // Opening the dialog and each Refresh are logged; paging the people table (offset > 0) is not.
      if (q.offset === 0)
        await deps.pool.query(`INSERT INTO audit.event (action, detail) VALUES ($1, $2)`, [
          'broadcast_stats.lookup',
          JSON.stringify({ broadcastId: q.broadcastId, requestedBy: q.requestedBy, view: q.view }),
        ]);
      const result =
        q.view === 'people'
          ? await buildBroadcastPeople(deps.pool, q.broadcastId, q, new Date(t))
          : await buildBroadcastStats(deps.pool, q.broadcastId, q.perStore, new Date(t));
      const body = JSON.stringify(result);
      const ts = String(Math.floor(t / 1000));
      const rid = randomUUID();
      reply
        .code(200)
        .header('content-type', 'application/json')
        .header(H.keyId, verdict.keyId)
        .header(H.timestamp, ts)
        .header(H.eventId, rid)
        .header(H.signature, sign(key, verdict.keyId, ts, rid, Buffer.from(body)));
      return reply.send(body);
    } catch (err) {
      deps.log.error({ reason: reasonOf(err) }, 'broadcast stats failed');
      return reply.code(500).send({ error: 'internal' });
    }
  });
}
