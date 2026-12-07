import { isIP } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Logger } from 'pino';
import { clientIp, type TrustedPeer } from './auth/request-context.js';

/** Routes that the load balancer and monitoring call: they say nothing about real visitors. */
const IGNORED_ROUTES = new Set(['/v1/health', '/v1/ready']);
const FLUSH_MS = 30_000;
/** Most minutes held in memory while the database is away; older ones are dropped. */
const MAX_BUCKETS = 120;

const PRIVATE_V4: readonly [number, number][] = [
  [0x0a000000, 8],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0x7f000000, 8],
];

function stripZone(ip: string): string {
  const i = ip.indexOf('%');
  return i === -1 ? ip : ip.slice(0, i);
}

function v4Int(ip: string): number {
  return ip.split('.').reduce((acc, p) => acc * 256 + Number(p), 0);
}

/**
 * True when `ip` is not from the office network: not 10/8, 172.16/12, 192.168/16, 127/8, and for
 * IPv6 not loopback, unique-local (fc00::/7) or link-local. An address that is not an IP at all
 * counts as inside, so garbage never makes the count look healthy. `::ffff:a.b.c.d` is a v4.
 */
export function isOutsideAddress(raw: string): boolean {
  const ip = stripZone(raw).toLowerCase();
  const kind = isIP(ip);
  if (kind === 0) return false;
  if (kind === 4) {
    const n = v4Int(ip);
    return !PRIVATE_V4.some(([base, bits]) => n >>> (32 - bits) === base >>> (32 - bits));
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped?.[1] !== undefined) return isOutsideAddress(mapped[1]);
  if (ip === '::1' || ip === '::') return false;
  const first = Number.parseInt(ip.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10
  return true;
}

/**
 * Counts the requests that came from outside the office, per minute, in memory, and adds them to
 * audit.outside_traffic about every 30 seconds. The worker alerts when the count stays at 0 in
 * business hours after traffic earlier in the day (docs/operations/monitoring-and-alerts.md).
 * The count never decides anything about a request, so a failure here is only logged.
 */
export class OutsideTraffic {
  private readonly buckets = new Map<number, number>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly pool: pg.Pool,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  record(): void {
    const minute = Math.floor(this.now() / 60_000);
    this.buckets.set(minute, (this.buckets.get(minute) ?? 0) + 1);
    if (this.buckets.size > MAX_BUCKETS) {
      const oldest = Math.min(...this.buckets.keys());
      this.buckets.delete(oldest);
    }
  }

  start(): void {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  /** Adds the held counts to the table; counts that fail to save stay for the next try. */
  async flush(): Promise<void> {
    for (const [minute, n] of [...this.buckets]) {
      try {
        await this.pool.query(
          `INSERT INTO audit.outside_traffic (minute, n) VALUES (to_timestamp($1), $2)
           ON CONFLICT (minute) DO UPDATE SET n = audit.outside_traffic.n + EXCLUDED.n`,
          [minute * 60, n],
        );
      } catch (err) {
        this.log.warn(
          { reason: err instanceof Error ? err.constructor.name : 'unknown' },
          'outside traffic count not saved',
        );
        return;
      }
      const left = (this.buckets.get(minute) ?? 0) - n;
      if (left > 0) this.buckets.set(minute, left);
      else this.buckets.delete(minute);
    }
  }
}

/**
 * Counts each request whose client address (derived exactly as for the rate limits: the trusted
 * proxy header only from a trusted peer) is outside the office network. Health and readiness
 * routes are not counted. Register early, so refused requests (426, 400) count too.
 */
export function registerOutsideTrafficHook(
  fastify: FastifyInstance,
  counter: OutsideTraffic,
  trustHeader: string | undefined,
  trusted: TrustedPeer,
): void {
  fastify.addHook('onRequest', (req, _reply, done) => {
    try {
      const route = req.routeOptions.url;
      if (route === undefined || !IGNORED_ROUTES.has(route)) {
        if (isOutsideAddress(clientIp(req, trustHeader, trusted))) counter.record();
      }
    } catch {
      // counting must never fail a request
    }
    done();
  });
  fastify.addHook('onClose', async () => {
    await counter.stop();
  });
}
