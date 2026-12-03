import { z } from 'zod';

/**
 * GroNext's ONE contact number for the web and the app (owner 03-12-2026). It is set in Sales
 * Connect and reaches the portal through the signed contact feed (the worker stores it); the API
 * hands it out, before sign-in too, at GET /v1/public/contact. Every "Call GroNext" button reads
 * it from there. No number known, no button: a call button is never shown dead.
 */
export const PUBLIC_CONTACT_PATH = '/public/contact';

/** +91 and ten digits, the form the feed and the API both use. */
export const CONTACT_PHONE = /^\+91[1-9]\d{9}$/;

export const PublicContact = z.strictObject({
  phone: z.string().regex(CONTACT_PHONE).nullable(),
});
export type PublicContact = z.infer<typeof PublicContact>;

/** `tel:` link for a known number, null for none (the caller then renders no button). */
export const callUrl = (phone: string | null | undefined): string | null =>
  phone && CONTACT_PHONE.test(phone) ? `tel:${phone}` : null;
