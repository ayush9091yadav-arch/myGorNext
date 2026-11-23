import { type LoginWait, loginHint, loginWaitFor } from '@mygronext/shared';
import { ApiError } from '../api/client';

/** One plain sentence for the hint slot (wording in @mygronext/shared, shared with the app). */
export function hintFor(err: unknown): string {
  if (!(err instanceof ApiError)) return loginHint('turnstile');
  return loginHint(err.code, err.details?.retryAfterSeconds);
}

/** Ruling 391: the wait screen (locked, limited, paused) this error opens, or null for a hint. */
export function waitFor(err: unknown): LoginWait | null {
  if (!(err instanceof ApiError)) return null;
  return loginWaitFor(err.code, err.details?.retryAfterSeconds);
}
