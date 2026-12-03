import { z } from 'zod';

/**
 * The Sales Connect contact feed, v1 (Ruling 525): GET
 * `/api/method/sales_connect.portal.contact_feed?v=1`, signed like the catalogue feed
 * (X-Catalogue-* headers, CATALOGUE_KEYS). Strict: an extra or missing key refuses the document.
 *
 * - `phone`: GroNext's public contact number (E.164, +91), or null when none is set.
 * - `reviewLogin`: the owner's "Allow app store reviewer login" switch in Sales Connect Settings
 *   (myGroNext section). Sales Connect sends `enabled` = switch on AND `until` >= today (IST);
 *   the API checks both again, and treats a row older than 30 minutes as off.
 */
export const CONTACT_FEED_VERSION = 1;

/** A +91 Indian mobile or landline in E.164 (10 digits after +91, not starting 0). */
export const ContactPhone = z.string().regex(/^\+91[1-9]\d{9}$/);

/** A real calendar date, YYYY-MM-DD. */
const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }, 'not a calendar date');

export const ContactFeed = z.strictObject({
  v: z.literal(CONTACT_FEED_VERSION),
  phone: ContactPhone.nullable(),
  reviewLogin: z.strictObject({
    enabled: z.boolean(),
    until: IsoDate.nullable(),
  }),
});
export type ContactFeed = z.infer<typeof ContactFeed>;

/** How long a stored feed may be relied on for the reviewer sign-in (older = off). */
export const REVIEW_GATE_FRESH_SECONDS = 30 * 60;
