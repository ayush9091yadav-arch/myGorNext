import { ApiError } from '../api/client';

/** `2 minutes`, `1 minute`, `45 seconds`. */
export function duration(seconds: number | undefined): string {
  const s = Math.max(1, Math.round(seconds ?? 0));
  if (s < 60) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  const m = Math.ceil(s / 60);
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}

const later = (s: number | undefined) =>
  s === undefined ? 'Try again later.' : `Try again in ${duration(s)}.`;

/** One plain sentence for the hint slot, in the design's voice. */
export function hintFor(err: unknown): string {
  if (!(err instanceof ApiError)) return 'The security check did not finish. Try again.';
  const retry = err.details?.retryAfterSeconds;
  switch (err.code) {
    case 'rate_limited':
      return `Too many requests from this connection. ${later(retry)}`;
    case 'login_locked':
      return `Too many tries, so sign-in is paused for this number. ${later(retry)}`;
    case 'login_paused':
      return `Sign-in is paused for now. ${later(retry)}`;
    case 'region_blocked':
      return 'Sign-in to the partner portal works only from India.';
    case 'turnstile_failed':
      return 'The security check did not pass. Try again.';
    case 'login_ticket_missing':
      return 'This sign-in has timed out. Enter your number again.';
    case 'network':
      return 'No internet connection. Nothing was sent. Check your connection and try again.';
    default:
      return 'Something went wrong on our side. Try again.';
  }
}
