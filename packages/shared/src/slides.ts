/**
 * Rules for the login slides set by GroNext (Ruling 46, Task 12c). The API applies them when it
 * serves slides and the admin CLI when it stores them, so a bad row can never reach a partner.
 */

/** At most this many slides; their order is 1..MAX_LOGIN_SLIDES. */
export const MAX_LOGIN_SLIDES = 5;

const IMAGE_PATH = /\.(png|webp|jpe?g)$/i;

/**
 * Ruling 58: while the pilot is read-only, slides promise only what it has. Whole words (and
 * their usual forms), so "Borderless" or "Cartier" pass and "Reorder" does not.
 */
const PILOT_WORDS =
  /\b(?:re)?(?:order(?:s|ed|ing)?|carts?|baskets?|track(?:s|ed|ing)?|buy(?:s|ing)?|check-?out|check\s+out|deliver(?:y|ies|s|ed|ing)?|payments?|pa(?:y|ys|id|ying)|purchas(?:e|es|ed|ing)|shop(?:s|ped|ping)?)\b/i;

/** Why `url` cannot be a slide picture, or null. Only https PNG, WebP or JPEG on `cdnOrigin`. */
export function slideImageProblem(url: string, cdnOrigin: string | undefined): string | null {
  if (cdnOrigin === undefined)
    return 'no SLIDES_CDN_ORIGIN is configured, so no slide picture is allowed';
  if (!cdnOrigin.startsWith('https://')) return 'SLIDES_CDN_ORIGIN must use https';
  if (url.length > 2048) return 'the picture URL is longer than 2048 characters';
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f\\]/.test(url))
    return 'the picture URL has spaces or control characters';
  // The origin is exact (config checks it), so a plain prefix test is strict: no other scheme,
  // host, port or user:password@ can come before the first "/" of the path.
  if (!url.startsWith(`${cdnOrigin}/`)) return `the picture must be an https URL on ${cdnOrigin}`;
  const path = url.slice(cdnOrigin.length).split(/[?#]/)[0] ?? '';
  if (!IMAGE_PATH.test(path)) return 'the picture must be a .png, .webp, .jpg or .jpeg file';
  return null;
}

/** Why `alt` cannot be a slide's alt text (its headline for screen readers), or null. */
export function slideAltProblem(alt: string, pilotReadOnly: boolean): string | null {
  if (alt.trim() === '') return 'the alt text is required';
  if (alt.length > 200) return 'the alt text is longer than 200 characters';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(alt)) return 'the alt text must be one plain line';
  if (pilotReadOnly && PILOT_WORDS.test(alt))
    return 'the pilot is read-only: the alt text may not promise ordering, carts, tracking, delivery, payment or shopping (Ruling 58)';
  return null;
}

export interface SlideRules {
  cdnOrigin: string | undefined;
  pilotReadOnly: boolean;
}

/** Why a slide cannot be shown, or null. */
export function slideProblem(
  s: { image: string; alt: string; order: number },
  rules: SlideRules,
): string | null {
  if (!Number.isInteger(s.order) || s.order < 1 || s.order > MAX_LOGIN_SLIDES)
    return `the order must be a whole number from 1 to ${MAX_LOGIN_SLIDES}`;
  return slideImageProblem(s.image, rules.cdnOrigin) ?? slideAltProblem(s.alt, rules.pilotReadOnly);
}
