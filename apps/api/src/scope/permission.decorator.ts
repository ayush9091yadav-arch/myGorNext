import type { Permission } from '@mygronext/shared';
import { SetMetadata } from '@nestjs/common';
import type { RateBucketName } from '../auth/session-rate.js';

export const PUBLIC_KEY = 'mygronext:public';
export const PERMISSION_KEY = 'mygronext:permission';
export const RATE_BUCKET_KEY = 'mygronext:rate-bucket';
export const PREFETCH_KEY = 'mygronext:prefetchable';

/** Route (or controller) needs no session. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_KEY, true);

/** Session role must grant `p`, else 403 forbidden. Non-public routes without it are denied. */
export const RequirePermission = (p: Permission): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSION_KEY, p);

/** The per-session rate bucket the route spends (decision 113); routes without it: 'default'. */
export const RateBucket = (b: RateBucketName): MethodDecorator & ClassDecorator =>
  SetMetadata(RATE_BUCKET_KEY, b);

/**
 * Review P0 point 62: a GET the apps may fetch ahead. With `x-prefetch: 1` it spends the
 * 'prefetch' bucket instead of its own; without the header it is an ordinary request.
 */
export const Prefetchable = (): MethodDecorator => SetMetadata(PREFETCH_KEY, true);

export const INDIA_ONLY_KEY = 'mygronext:india-only';

/**
 * Ruling 514: a route a trusted device may not use while abroad (403 region_blocked, the session
 * stays). For changes to the account's security: never for reading, logging out or removing a
 * device. Login itself is India-only in LoginService.
 */
export const IndiaOnly = (): MethodDecorator & ClassDecorator => SetMetadata(INDIA_ONLY_KEY, true);

export const ROTATED_REPLAY_KEY = 'mygronext:rotated-replay';

/**
 * Ruling 543: the one route (the firm switch) that may be asked again with a sid the switch itself
 * just replaced, when its answer never reached the client. The guard then runs the request as the
 * live successor session and marks it `rotatedReplay`; the handler must answer only the switch
 * that already happened.
 */
export const RotatedReplay = (): MethodDecorator => SetMetadata(ROTATED_REPLAY_KEY, true);
