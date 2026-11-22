/**
 * Guards for the app-store review demo seed (scripts/review-demo-seed.ts, Ruling 230).
 * Pure: no I/O, nothing imported. The demo firm and person are synthetic; these checks keep the
 * seed from ever touching a real card code or a real mobile number.
 */

/** The reserved synthetic card-code shape: `C-REVIEW-` and four digits. */
export const REVIEW_CARD_CODE_RE = /^C-REVIEW-\d{4}$/;
/**
 * The dev test-number series (README: 98765 00xxx), allowed in development and test. 9100... is
 * a live Indian mobile series, so it is never used as "synthetic".
 */
export const REVIEW_MOBILE_RE = /^98765\d{5}$/;
/** Under the production override: a number GroNext holds, given explicitly with --mobile. */
export const HELD_MOBILE_RE = /^[6-9]\d{9}$/;

export const REVIEW_CARD_CODE = 'C-REVIEW-0001';
export const REVIEW_FIRM_NAME = 'Demo Partner';
export const REVIEW_DEFAULT_MOBILE = '9876500099';

/** Why the seed must refuse to run, or null when it may. Never echoes a secret. */
export function reviewDemoProblem(
  env: Readonly<Record<string, string | undefined>>,
  cardCode: string,
  mobile: string,
  mobileGiven = false,
): string | null {
  const nodeEnv = env['NODE_ENV'];
  const dev = nodeEnv === 'development' || nodeEnv === 'test';
  if (!dev && env['REVIEW_DEMO_ALLOW_PRODUCTION'] !== 'yes')
    return 'NODE_ENV must be development or test (or REVIEW_DEMO_ALLOW_PRODUCTION=yes)';
  if (!REVIEW_CARD_CODE_RE.test(cardCode)) return 'the card code must match C-REVIEW-nnnn';
  if (dev) {
    if (!REVIEW_MOBILE_RE.test(mobile))
      return 'the mobile must be a dev test number: 10 digits starting 98765';
  } else if (!mobileGiven || !HELD_MOBILE_RE.test(mobile))
    return 'outside development give --mobile: a 10-digit number GroNext holds for the review';
  return null;
}

/**
 * Card codes a development database may hold beside the review firm: the synthetic dev firms.
 * Used as a Postgres pattern (`card_code !~ $1`) and as a JavaScript one.
 */
export const SYNTHETIC_CARD_CODE = '^C-(DEV|REVIEW)-[0-9]{4}$';

/**
 * Ruling 234: NODE_ENV alone does not prove which database the URL points at. Without the
 * explicit override, the seed refuses a database that holds any firm outside the synthetic
 * codes: that is a copy of real data (or the real thing), reached by a wrong DATABASE_URL_SYNC.
 * `otherFirms` is how many such firms the database holds.
 */
export function reviewDatabaseProblem(
  env: Readonly<Record<string, string | undefined>>,
  otherFirms: number,
): string | null {
  if (env['REVIEW_DEMO_ALLOW_PRODUCTION'] === 'yes') return null;
  if (!Number.isInteger(otherFirms) || otherFirms !== 0)
    return 'this database holds firms that are not C-DEV or C-REVIEW: it is not a development database';
  return null;
}
