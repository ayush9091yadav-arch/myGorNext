import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Logger } from 'pino';
import { reasonOf } from '../notify/otp-dispatcher.js';
import { applyEvent, recordInvalidEvent } from './apply.js';
import {
  EVENT_ID,
  MAX_BODY_BYTES,
  PROVISIONING_HEADERS as H,
  ProvisioningEvent,
} from './contract.js';
import type { FirmSap } from '../firm/sap-firm.js';
import { registerBroadcastStats } from '../broadcast-stats/route.js';
import { registerPartnerActivity } from '../partner-activity/route.js';
import { verifySignature } from './signature.js';
import { type ProvisioningTls, TLS_MIN_VERSION } from './tls.js';

export interface ProvisioningServerDeps {
  /** Read-only SAP: a store's first approved login activates it (owner 04-12-2026). */
  sap?: FirmSap;
  /** portal_sync */
  pool: pg.Pool;
  keys: Map<string, Buffer>;
  /** PARTNER_ACTIVITY_KEYS: the staff activity read (empty or absent: 404). */
  activityKeys?: Map<string, Buffer>;
  /** Xcelerate's source addresses (PROVISIONING_ALLOWED_IPS). */
  allowedIps: string[];
  log: Logger;
  limits: { dailyNewUsers: number; dailyContactChanges: number; holdHours?: number };
  now?: () => number;
  /** Serve https with this certificate and key (TLS 1.2+); absent: plain http as before. */
  tls?: ProvisioningTls;
}

/** `::ffff:10.0.0.7` (an IPv4 client on a dual-stack socket) is `10.0.0.7`. */
const normalise = (ip: string): string =>
  ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').toLowerCase();

/**
 * `POST /provisioning/v1/events` on portal-core (the core VM address, never published through
 * Cloudflare). Order: source IP (403, before the body is read), signature (401, nothing
 * recorded), then the event. Every handled event answers 200 with `{ outcome, reason? }`;
 * a contract violation is 400 and final; a server fault is 500 and Sales Connect retries with
 * the same event id, which comes back `duplicate` if it had in fact been applied.
 */
export function buildProvisioningServer(deps: ProvisioningServerDeps): FastifyInstance {
  const now = deps.now ?? Date.now;
  const allowed = new Set(deps.allowedIps.map(normalise));
  // Same routes, hooks and limits either way; only the transport differs. The cast keeps one
  // instance type for callers (https and http Fastify instances differ only in the raw server).
  const app = (deps.tls === undefined
    ? Fastify({ logger: false, bodyLimit: MAX_BODY_BYTES })
    : Fastify({
        logger: false,
        bodyLimit: MAX_BODY_BYTES,
        https: { cert: deps.tls.cert, key: deps.tls.key, minVersion: TLS_MIN_VERSION },
      })) as unknown as FastifyInstance;

  app.addHook('onRequest', async (req, reply) => {
    if (!allowed.has(normalise(req.socket.remoteAddress ?? ''))) {
      deps.log.warn(
        { ip: req.socket.remoteAddress },
        'provisioning request from a non-allowed address',
      );
      return reply.code(403).send({ error: 'forbidden' });
    }
  });

  // The signature covers the exact bytes: keep the raw body, parse only after verifying.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    '*',
    { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post('/provisioning/v1/events', async (req, reply) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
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
      deps.log.warn({ reason: verdict.reason }, 'provisioning event refused');
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (!EVENT_ID.test(eventId)) return reply.code(400).send({ error: 'invalid_event_id' });

    let parsed: ReturnType<typeof ProvisioningEvent.safeParse> | null = null;
    try {
      parsed = ProvisioningEvent.safeParse(JSON.parse(raw.toString('utf8')));
    } catch {
      parsed = null;
    }
    try {
      if (parsed === null || !parsed.success) {
        const fresh = await recordInvalidEvent(deps.pool, eventId, verdict.keyId, new Date(now()));
        deps.log.warn({ eventId }, 'provisioning event breaks the contract');
        if (!fresh) return reply.code(200).send({ outcome: 'duplicate' });
        return reply.code(400).send({ error: 'invalid_event' });
      }
      const ev = parsed.data;
      const db = await deps.pool.connect();
      try {
        const res = await applyEvent(db, eventId, ev, new Date(now()), {
          keyId: verdict.keyId,
          ...deps.limits,
          ...(deps.sap !== undefined && { sap: deps.sap }),
        });
        deps.log.info(
          { eventId, type: ev.type, personRef: 'personRef' in ev ? ev.personRef : null, ...res },
          'provisioning event',
        );
        return reply.code(200).send(res);
      } finally {
        db.release();
      }
    } catch (err) {
      deps.log.error({ eventId, reason: reasonOf(err) }, 'provisioning event failed');
      return reply.code(500).send({ error: 'internal' });
    }
  });

  registerPartnerActivity(app, {
    pool: deps.pool,
    keys: deps.activityKeys ?? new Map(),
    log: deps.log,
    now,
  });

  registerBroadcastStats(app, {
    pool: deps.pool,
    keys: deps.activityKeys ?? new Map(),
    log: deps.log,
    now,
  });

  return app;
}
