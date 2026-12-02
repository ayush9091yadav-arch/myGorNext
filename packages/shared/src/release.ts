/**
 * Release checks shared by the web build (apps/web/vite.config.ts, `build:release`) and the app
 * build (apps/mobile/app.config.ts, EAS profile `production`; Task 14 Minor 1). Only `production`
 * is checked: check, staging, dev and test builds allow the placeholders.
 */

/**
 * The Help / "Call sales team" number (packages/shared/src/contact.ts). A release build refuses the
 * placeholder, so the portal never ships a help number nobody answers.
 */
export function contactProblem(mode: string, phone: string): string | null {
  if (mode !== 'production') return null;
  const digits = phone.replace(/[^\d+]/g, '');
  if (!/^\+91[1-9]\d{9}$/.test(digits))
    return /^\+910+$/.test(digits)
      ? 'CONTACT.phone is still the placeholder; set the real help number in packages/shared/src/contact.ts.'
      : 'CONTACT.phone must be an Indian number in +91 form (packages/shared/src/contact.ts).';
  return null;
}

/**
 * The privacy notice (PRIVACY_NOTICE in @mygronext/shared, the one place it is configured).
 * TODO-owner: the named data contact and the Gujarati and Hindi texts. A release build refuses
 * the notice until they are there, so the portal never ships a notice nobody can write to.
 */
export function privacyProblem(
  mode: string,
  notice: { gu: string; hi: string; dataContact: string },
): string | null {
  if (mode !== 'production') return null;
  if (!notice.dataContact.trim())
    return 'PRIVACY_NOTICE.dataContact is empty; the owner must name the data contact (packages/shared/src/auth.ts).';
  for (const k of ['gu', 'hi'] as const)
    if (!notice[k].trim())
      return `PRIVACY_NOTICE.${k} is empty; the ${k === 'gu' ? 'Gujarati' : 'Hindi'} text is needed (packages/shared/src/auth.ts).`;
  return null;
}
