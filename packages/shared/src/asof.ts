import { z } from 'zod';

/** Wraps a payload with the ISO 8601 time the data was last synced/computed. */
export function withAsOf<T extends z.ZodTypeAny>(s: T) {
  return z.object({ data: s, asOf: z.iso.datetime() });
}
