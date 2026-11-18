import { z } from 'zod';
import { withAsOf } from './asof.js';

/** Partners never see a credit limit or available credit (owner decision). Strict: unknown keys fail. */
export const HomeCredit = z.strictObject({
  outstanding: z.number(),
  overdue: z.number(),
});
export type HomeCredit = z.infer<typeof HomeCredit>;

export const HomeCreditResponse = withAsOf(HomeCredit);
export type HomeCreditResponse = z.infer<typeof HomeCreditResponse>;
