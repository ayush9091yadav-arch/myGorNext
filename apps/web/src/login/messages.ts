import { loginHint } from '@mygronext/shared';
import { ApiError } from '../api/client';

export { duration } from '@mygronext/shared';

/** One plain sentence for the hint slot (wording in @mygronext/shared, shared with the app). */
export function hintFor(err: unknown): string {
  if (!(err instanceof ApiError)) return loginHint('turnstile');
  return loginHint(err.code, err.details?.retryAfterSeconds);
}
