import Fastify, { type FastifyInstance } from 'fastify';
import type { FakeIssueReceiver } from './issues/receiver.js';
import { PickupState, ScOrderState } from '@mygronext/shared';
import type { FakeOrderChannel } from './orders/channel.js';
import type { FakeNotifySender } from './notify/notify-sender.js';
import { type DevInboxSource, registerDevInbox } from './notify/dev-inbox.js';

export interface HealthChecks {
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
}

const CHECK_TIMEOUT_MS = 2000;

async function safe(check: () => Promise<boolean>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
    });
    return (await Promise.race([check(), timeout])) === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Plain Fastify. Always 200; the booleans say what is reachable. Caller binds 127.0.0.1 only.
 * `devInbox` (development with the fake sender only, see devInboxSource) adds `GET /dev/inbox`;
 * `devIssues` (development with ISSUE_PUSH=fake only) adds `GET /dev/issues`, the reports the fake
 * Sales Connect receiver got; `devNotify` (development with NOTIFY_WHATSAPP=fake only) adds
 * `GET /dev/notifications`, the message alerts the fake notification sender got; `devOrders`
 * (development with ORDER_PUSH=fake only) adds `GET /dev/orders`, the order and change requests
 * the fake Sales Connect got, and `POST /dev/orders/:id/state` (`{"state":"approved"}`), which sets
 * what the fake answers the next status pull with (to walk an order through its states locally).
 */
export function buildHealthServer(
  checks: HealthChecks,
  devInbox?: DevInboxSource,
  devIssues?: FakeIssueReceiver,
  devNotify?: FakeNotifySender,
  devOrders?: FakeOrderChannel,
): FastifyInstance {
  const app = Fastify({ logger: false });
  if (devInbox !== undefined) registerDevInbox(app, devInbox);
  if (devIssues !== undefined)
    app.get('/dev/issues', async () => ({ issues: devIssues.recent(20) }));
  if (devNotify !== undefined)
    app.get('/dev/notifications', async () => ({ messages: devNotify.recent(20) }));
  if (devOrders !== undefined) {
    app.get('/dev/orders', async () => ({ orders: devOrders.recent(20) }));
    app.post<{ Params: { id: string }; Body: unknown }>(
      '/dev/orders/:id/state',
      async (req, reply) => {
        const body = req.body as { state?: unknown; pickup?: unknown } | null;
        const state = ScOrderState.safeParse(body?.state);
        if (!state.success) return reply.code(400).send({ error: 'bad state' });
        // Ruling 402: `"pickup":"ready"` or `"collected"` marks a pushed pickup order too.
        const pickup = PickupState.optional().safeParse(body?.pickup);
        if (!pickup.success) return reply.code(400).send({ error: 'bad pickup' });
        if (!devOrders.setStatus(req.params.id, state.data, {}, pickup.data))
          return reply.code(404).send({ error: 'no such order' });
        return { ok: true };
      },
    );
  }
  app.get('/health', async () => {
    const [redis, db] = await Promise.all([safe(checks.checkRedis), safe(checks.checkDb)]);
    return { status: 'ok', redis, db };
  });
  return app;
}
