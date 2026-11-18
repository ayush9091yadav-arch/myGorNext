import { z } from 'zod';
import { withAsOf } from './asof.js';

export const HomeCredit = z.object({
  creditLimit: z.number(),
  outstanding: z.number(),
  overdue: z.number(),
});
export type HomeCredit = z.infer<typeof HomeCredit>;

export const HomeCreditResponse = withAsOf(HomeCredit);
export type HomeCreditResponse = z.infer<typeof HomeCreditResponse>;
