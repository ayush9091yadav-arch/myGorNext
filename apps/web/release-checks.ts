/**
 * Release checks run by vite.config.ts at build time.
 *
 * The Cloudflare Turnstile site key (security design §2), used by
 * vite.config.ts. Fails closed:
 * - `production` (pnpm build:release): a real key is required, and Cloudflare's test keys are
 *   refused, because they pass every visitor;
 * - `check` (pnpm build, the gate): only a test key, from the committed .env.check, so a gate
 *   build can never be mistaken for a release;
 * - any other mode (dev, test): nothing needed; the page sends `fake-pass` in dev.
 */
const TEST_KEY = /^[123]x0{20}A[AB]$/;

export function turnstileKeyProblem(mode: string, key: string | undefined): string | null {
  if (mode === 'production') {
    if (!key) return 'VITE_TURNSTILE_SITE_KEY is not set; a release build needs the real site key.';
    if (TEST_KEY.test(key))
      return 'VITE_TURNSTILE_SITE_KEY is a Cloudflare test key; use the real one.';
    return null;
  }
  if (mode === 'check') {
    if (!key || !TEST_KEY.test(key))
      return 'The check build must use a Cloudflare test key (apps/web/.env.check).';
    return null;
  }
  return null;
}

/**
 * The Help / "Call sales team" number (src/login/contact.ts). A release build refuses the
 * placeholder, so the portal never ships a help number nobody answers.
 */
export function contactProblem(mode: string, phone: string): string | null {
  if (mode !== 'production') return null;
  const digits = phone.replace(/[^\d+]/g, '');
  if (!/^\+91[1-9]\d{9}$/.test(digits))
    return /^\+910+$/.test(digits)
      ? 'CONTACT.phone is still the placeholder; set the real help number in src/login/contact.ts.'
      : 'CONTACT.phone must be an Indian number in +91 form (src/login/contact.ts).';
  return null;
}
