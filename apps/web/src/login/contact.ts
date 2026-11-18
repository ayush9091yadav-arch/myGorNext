/**
 * GroNext's sign-in help number (owner 18-11-2026: no WhatsApp buttons in the UI; help is a call).
 * TODO-owner: the owner has not given the number yet; this is a placeholder until then, and
 * `pnpm build:release` refuses it (release-checks.ts).
 */
export const CONTACT = {
  /** tel: form. */
  phone: '+910000000000',
} as const;

export const callUrl = (): string => `tel:${CONTACT.phone}`;
