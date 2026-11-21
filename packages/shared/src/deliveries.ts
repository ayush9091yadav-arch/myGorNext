import { z } from 'zod';
import { isoDate } from './account.js';
import { withAsOf } from './asof.js';

/**
 * Deliveries (Rulings 92-94). Only past facts: invoiced, dispatched (LR number or date on the
 * invoice), out for delivery (as reported, no time), delivered on a date. Never an ETA, an
 * expected date, a tracker of future steps, a transporter, a POD, serials or stock.
 */
export const DeliveryState = z.enum(['invoiced', 'dispatched', 'out_for_delivery', 'delivered']);
export type DeliveryState = z.infer<typeof DeliveryState>;

/** `OINV.U_LrNo` is typed text: shown only when it is a plain reference (Ruling 93). */
export const LR_NUMBER = /^[A-Za-z0-9/-]{1,30}$/;

/** No delivery contract may carry a key that reads as a promise (Ruling 92). */
export const NO_PROMISE_KEYS = /eta|expected|estimat|promise|arriv/i;

export const DeliveryRow = z.object({
  id: z.uuid(),
  number: z.string(),
  date: isoDate,
  state: DeliveryState,
  lrNumber: z.string().regex(LR_NUMBER).nullable(),
  lrDate: isoDate.nullable(),
  deliveredOn: isoDate.nullable(),
});
export type DeliveryRow = z.infer<typeof DeliveryRow>;

export const DeliveriesResponse = withAsOf(z.object({ items: z.array(DeliveryRow) }));
export type DeliveriesResponse = z.infer<typeof DeliveriesResponse>;

export const DeliveriesQuery = z.strictObject({ from: isoDate, to: isoDate });
export type DeliveriesQuery = z.infer<typeof DeliveriesQuery>;

/** At most this many invoices per feed call (docs/delivery-contract.md). */
export const DELIVERY_FEED_MAX_INVOICES = 200;

/** SC-3 v1 request, core -> Xcelerate (docs/delivery-contract.md). */
export const DeliveryFeedRequest = z.strictObject({
  v: z.literal(1),
  cardCode: z.string().min(1).max(50),
  invoices: z.array(z.number().int().positive()).min(1).max(DELIVERY_FEED_MAX_INVOICES),
});
export type DeliveryFeedRequest = z.infer<typeof DeliveryFeedRequest>;

/** SC-3 v1 answer. Unknown keys are dropped, so free text sent by mistake never gets through. */
export const DeliveryFeedResponse = z.object({
  v: z.literal(1),
  cardCode: z.string(),
  deliveries: z
    .array(
      z.object({
        invoiceDocEntry: z.number().int().positive(),
        status: z.enum(['pending', 'out_for_delivery', 'delivered', 'cancelled']),
        statusOn: isoDate.nullable(),
      }),
    )
    .max(DELIVERY_FEED_MAX_INVOICES),
});
export type DeliveryFeedResponse = z.infer<typeof DeliveryFeedResponse>;
