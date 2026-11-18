/**
 * GroNext's sign-in help number, for the web and the app (owner 18-11-2026: no WhatsApp
 * buttons in the UI; help is a call). TODO-owner: the number is not given yet. This is the
 * one place to set it; the web's `build:release` and the app's production build refuse the placeholder (release.ts).
 */
export const CONTACT = {
  /** tel: form. */
  phone: '+910000000000',
} as const;

export const callUrl = (): string => `tel:${CONTACT.phone}`;
