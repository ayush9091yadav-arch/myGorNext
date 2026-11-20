import { z } from 'zod';

export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z
      .strictObject({
        triesLeft: z.number().int().min(0).optional(),
        retryAfterSeconds: z.number().int().min(0).optional(),
        /** data_stale: when the partner's account data was last synced. */
        asOf: z.iso.datetime().optional(),
      })
      .optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
