import Fastify, { type FastifyInstance } from 'fastify';
import type { FakeIssueReceiver } from './issues/receiver.js';
import { PickupState, ScOrderState } from '@mygronext/shared';
import type { FakeAccountDeletionChannel } from './account-deletion/channel.js';
import type { FakeOrderChannel } from './orders/channel.js';
import type { FakeNotifySender } from './notify/notify-sender.js';
import type { FakePushSender } from './notify/push-sender.js';
import { type DevInboxSource, registerDevInbox } from './notify/dev-inbox.js';

export interface HealthChecks {
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
  /**
   * Push review 09-12 (finding 6): false while a scheduled job's run has not ended past its
   * limit (the worker is up but not looping). Then /health answers 503, so Docker marks the
   * container unhealthy and the host watch (infra/monitor/worker-watch.py) e-mails.
   */
  checkJobs?: () => boolean;
  /** The port the server listens on: only Host 127.0.0.1:<port> or localhost:<port> is answered. */
  port?: number;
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
 * Plain Fastify. 200 unless a job loop has stalled (503 `stalled`, `checkJobs`) or neither the
 * database nor Redis answers (503 `down`, Ruling 549); the booleans say what is reachable (one of
 * the two down still answers 200: it passes, and the jobs retry). Caller binds 127.0.0.1 only.
 * `devInbox` (development with the fake sender only, see devInboxSource) adds `GET /dev/inbox`;
 * `devIssues` (development with ISSUE_PUSH=fake only) adds `GET /dev/issues`, the reports the fake
 * Sales Connect receiver got; `devNotify` (development with NOTIFY_WHATSAPP=fake only) adds
 * `GET /dev/notifications`, the message alerts the fake notification sender got; `devOrders`
 * (development with ORDER_PUSH=fake only) adds `GET /dev/orders`, the order and change requests
 * the fake Sales Connect got, and `POST /dev/orders/:id/state` (`{"state":"approved"}`), which sets
 * what the fake answers the next status pull with (to walk an order through its states locally).
 * With it come `GET /dev/order-issues` and `POST /dev/order-issues/:id/status`
 * (`{"status":"closed","replies":[{"id":"c1","text":"..."}]}`, Ruling 405).
 * `devAccountDeletions` (development with ACCOUNT_DELETION=fake only, Ruling 502) adds
 * `GET /dev/account-deletions`, the requests the fake Sales Connect got, and
 * `POST /dev/account-deletions/:id/decide` (`{"status":"in_review"|"approved"|"rejected","reason":"..."}`),
 * which sets what the fake answers the next status pull with (the Sales Manager and Credit Head).
 * `devPush` (development with a fake push sender only, Ruling 324) adds `GET /dev/push`: the last
 * pushes of the fakes (subscription id, platform, words, data, time; never a token).
 */
export function buildHealthServer(
  checks: HealthChecks,
  devInbox?: DevInboxSource,
  devIssues?: FakeIssueReceiver,
  devNotify?: FakeNotifySender,
  devOrders?: FakeOrderChannel,
  devPush?: readonly FakePushSender[],
  devAccountDeletions?: FakeAccountDeletionChannel,
): FastifyInstance {
  const app = Fastify({ logger: false });
  // Security review 30-11: DNS rebinding. A browser page on another name that resolves to
  // 127.0.0.1 sends that name as Host; everything else (the dev inbox has login codes) is 421.
  // Without a port given (tests by inject), any port of the two names.
  const allowed = (host: string | undefined): boolean => {
    const m = /^(127\.0\.0\.1|localhost):(\d{1,5})$/.exec(host ?? '');
    return m !== null && (checks.port === undefined || Number(m[2]) === checks.port);
  };
  app.addHook('onRequest', async (req, reply) => {
    if (!allowed(req.headers.host)) return reply.code(421).send({ error: 'misdirected request' });
  });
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
    // Ruling 405: requests for help the fake got, and a status (with replies) to answer them with.
    app.get('/dev/order-issues', async () => ({
      issues: devOrders.gotIssues.slice(-20).reverse(),
    }));
    app.post<{ Params: { id: string }; Body: unknown }>(
      '/dev/order-issues/:id/status',
      async (req, reply) => {
        const b = (req.body ?? {}) as { status?: unknown; replies?: unknown };
        const replies = Array.isArray(b.replies) ? b.replies : [];
        if (
          (b.status !== 'open' && b.status !== 'closed') ||
          !replies.every(
            (r: unknown) =>
              typeof (r as { id?: unknown }).id === 'string' &&
              typeof (r as { text?: unknown }).text === 'string',
          )
        )
          return reply.code(400).send({ error: 'bad status' });
        if (!devOrders.setIssue(req.params.id, b.status, replies as { id: string; text: string }[]))
          return reply.code(404).send({ error: 'no such issue' });
        return { ok: true };
      },
    );
  }
  if (devAccountDeletions !== undefined) {
    app.get('/dev/account-deletions', async () => ({
      requests: devAccountDeletions.recent(20),
    }));
    app.post<{ Params: { id: string }; Body: unknown }>(
      '/dev/account-deletions/:id/decide',
      async (req, reply) => {
        const b = (req.body ?? {}) as { status?: unknown; reason?: unknown };
        if (
          (b.status !== 'in_review' && b.status !== 'approved' && b.status !== 'rejected') ||
          (b.reason !== undefined && typeof b.reason !== 'string')
        )
          return reply.code(400).send({ error: 'bad decision' });
        if (!devAccountDeletions.decide(req.params.id, b.status, b.reason))
          return reply.code(404).send({ error: 'no such request' });
        return { ok: true };
      },
    );
  }
  if (devPush !== undefined && devPush.length > 0)
    app.get('/dev/push', async () => ({
      pushes: devPush
        .flatMap((s) => s.recent(20))
        .sort((a, b) => a.at.localeCompare(b.at))
        .slice(-20)
        .map((p) => ({
          subscriptionId: p.subscriptionId,
          platform: p.platform,
          title: p.title,
          body: p.body,
          data: p.data,
          at: p.at,
        })),
    }));
  app.get('/health', async (_req, reply) => {
    const [redis, db] = await Promise.all([safe(checks.checkRedis), safe(checks.checkDb)]);
    // Ruling 549 (worker review finding 9): with neither the database nor Redis reachable the
    // worker can do nothing at all: unhealthy (one of the two down still passes: jobs retry).
    if (!redis && !db) return reply.code(503).send({ status: 'down', redis, db });
    if (checks.checkJobs === undefined) return { status: 'ok', redis, db };
    let jobs = false;
    try {
      jobs = checks.checkJobs();
    } catch {
      jobs = false;
    }
    if (!jobs) return reply.code(503).send({ status: 'stalled', redis, db, jobs });
    return { status: 'ok', redis, db, jobs };
  });
  return app;
}
