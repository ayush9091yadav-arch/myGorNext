import { HttpException, HttpStatus } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { clientIp, ipKeys } from '../auth/request-context.js';
import { fixedWindowHit } from '../auth/session-rate.js';
import type { AppConfig } from '../config.js';
import type { Infra } from '../infra.js';

/**
 * Review 09-12 L12: requests a minute per client address to the public routes (contact number,
 * login slides, the app update manifest), together. nginx's own per-address zone (60 a minute, burst 120) is
 * the first line; this one keeps a cap when the API is reached without it. Generous, because
 * one office's phones share an address and an app update is a handful of files.
 */
export const PUBLIC_PER_IP_MINUTE = 300;

/**
 * Counts one public request of the client address, or throws 429 `rate_limited`. The address is
 * the trusted proxy header only from a trusted peer (TRUST_PROXY_HEADER, TRUSTED_PROXY_CIDRS:
 * Traefik's x-client-ip as passed on by nginx), else the socket address; IPv6 counts per /64.
 */
export async function publicIpLimit(
  infra: Infra,
  cfg: AppConfig,
  req: FastifyRequest,
): Promise<void> {
  const { ipKey } = ipKeys(clientIp(req, cfg.trustProxyHeader, cfg.trustedPeer));
  const hit = await fixedWindowHit(
    infra.redis,
    `rate:public:ip:${ipKey}`,
    PUBLIC_PER_IP_MINUTE,
    60,
  );
  if (!hit.ok)
    throw new HttpException(
      {
        code: 'rate_limited',
        message: 'Too many requests',
        details: { retryAfterSeconds: hit.retryAfterSeconds },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
}
