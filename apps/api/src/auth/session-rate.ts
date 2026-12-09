import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Infra } from '../infra.js';

/** Requests allowed per session per window (global constraints). */
export const SESSION_RATE_LIMIT = 120;
/**
 * Catalogue photos have their own per-session bucket (decision 113): one product list loads
 * 25-50 photos, so they would spend the 120 of every other route in two pages.
 */
export const PHOTO_RATE_LIMIT = 600;
/**
 * Ruling 398: POST /v1/events has its own small bucket (the apps send a batch every 30 seconds
 * or so), so usage events never spend the budget of the screens.
 */
export const EVENTS_RATE_LIMIT = 12;
/**
 * Review P0 point 62: a product page fetched ahead (the apps send `x-prefetch: 1`) spends its
 * own small bucket, so look-ahead never starves the pages the dealer opens. Only routes marked
 * @Prefetchable (the product page) honour the header; anywhere else it spends 'default'. The
 * default limit is unchanged; a look-ahead over this limit is simply refused (the apps ignore it).
 */
export const PREFETCH_RATE_LIMIT = 60;
/**
 * Finding M3: a product search is the one expensive read (a match over the whole catalogue plus
 * three facet counts), so it also spends its own per-session bucket, on top of the default one.
 * Words still being typed (`suggest=1`) have their own, larger bucket so the search box never
 * spends the budget of a real search.
 */
export const SEARCH_RATE_LIMIT = 30;
export const SUGGEST_RATE_LIMIT = 60;
const WINDOW_SECONDS = 60;

/** Which per-session counter a route spends (set with @RateBucket; default 'default'). */
export type RateBucketName = 'default' | 'photos' | 'events' | 'prefetch' | 'search' | 'suggest';
const BUCKETS: Readonly<Record<RateBucketName, { prefix: string; limit: number }>> = {
  default: { prefix: 'rate:sess:', limit: SESSION_RATE_LIMIT },
  photos: { prefix: 'rate:sess:photo:', limit: PHOTO_RATE_LIMIT },
  events: { prefix: 'rate:sess:events:', limit: EVENTS_RATE_LIMIT },
  prefetch: { prefix: 'rate:sess:prefetch:', limit: PREFETCH_RATE_LIMIT },
  search: { prefix: 'rate:sess:search:', limit: SEARCH_RATE_LIMIT },
  suggest: { prefix: 'rate:sess:suggest:', limit: SUGGEST_RATE_LIMIT },
};

/**
 * Deep review L1 (09-12-2026): the key of every per-session budget (rate buckets, screenshot
 * reports) is the person on this device, not the sid, so a firm switch or its replay (each a
 * new sid) does not start the budgets again. Ids only, never a sid or its hash.
 */
export const budgetKey = (s: { personId: string; deviceId: string }): string =>
  `${s.personId}:${s.deviceId}`;

/**
 * Per-session request budget over a fixed 60 s window (not sliding): a Redis counter that
 * starts with a 60 s expiry on the first request of the window. Worst case ~240 requests
 * across a window boundary; the edge's per-IP limit still applies. Keyed by `budgetKey`
 * (person and device), never by a sid.
 */
@Injectable()
export class SessionRate {
  constructor(@Inject(Infra) private readonly infra: Infra) {}

  async hit(
    key: string,
    bucket: RateBucketName = 'default',
  ): Promise<{ ok: boolean; retryAfterSeconds: number }> {
    return bucketHit(this.infra.redis, key, bucket);
  }
}

/** One hit on a session's named bucket (used directly by routes that spend a second bucket). */
export function bucketHit(
  redis: Redis,
  key: string,
  bucket: RateBucketName,
): Promise<{ ok: boolean; retryAfterSeconds: number }> {
  const { prefix, limit } = BUCKETS[bucket];
  return fixedWindowHit(redis, `${prefix}${key}`, limit, WINDOW_SECONDS);
}

/**
 * One request against a fixed-window Redis counter: the first hit of a window sets the key with
 * a `windowSeconds` expiry, every hit adds one. Over `limit`: not ok, with the seconds left in
 * the window (1..windowSeconds).
 */
export async function fixedWindowHit(
  redis: Redis,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ ok: boolean; retryAfterSeconds: number }> {
  const res = await redis
    .multi()
    .set(key, '0', 'EX', windowSeconds, 'NX')
    .incr(key)
    .pttl(key)
    .exec();
  if (res === null) throw new Error('redis transaction aborted');
  for (const [err] of res) if (err) throw err;
  const count = Number(res[1]?.[1]);
  const pttl = Number(res[2]?.[1]);
  if (count <= limit) return { ok: true, retryAfterSeconds: 0 };
  const wait = pttl > 0 ? Math.ceil(pttl / 1000) : windowSeconds;
  return { ok: false, retryAfterSeconds: Math.min(Math.max(wait, 1), windowSeconds) };
}
