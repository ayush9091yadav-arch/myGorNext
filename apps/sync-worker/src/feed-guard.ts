/**
 * Ruling 549 (worker review 09-12, finding 4): the shrink guard every Sales Connect feed shares
 * (the catalogue's, decision 104, made common).
 *
 * A feed run that would leave NO record where records are stored now, or fewer than
 * FEED_SHRINK_FLOOR of them when at least FEED_SHRINK_MIN_BEFORE are stored, is held back: nothing
 * is written, the last good data stays on every screen, and the feed's `<feed>_feed_rejected` alert
 * (reason `shrunk`, the two counts) is raised at most once a day. The next run tries again with
 * whatever Sales Connect sends then.
 *
 * Two ways through:
 * - the feed says so itself: `emptyConfirmed: true` in the document lets an EMPTY set through
 *   (Sales Connect really has nothing to show), never a shrunken one;
 * - CATALOGUE_ALLOW_SHRINK=true on the worker (a deliberate clear-out, for one run, then unset)
 *   switches the guard off for every feed.
 *
 * `before` must count only what the new set would keep if Sales Connect still sent it (an offer
 * whose dates are over is not counted), so natural expiry never trips the guard.
 */
export const FEED_SHRINK_FLOOR = 0.5;
/** Under this many stored records the "half" rule does not apply (only "to none" does). */
export const FEED_SHRINK_MIN_BEFORE = 4;

export interface ShrinkInput {
  /** Records stored now that the new set would still keep (see above). */
  before: number;
  /** Records the new set keeps. */
  kept: number;
  /** The document's own `emptyConfirmed: true`. */
  emptyConfirmed?: boolean;
  /** CATALOGUE_ALLOW_SHRINK=true. */
  allowShrink?: boolean;
}

/** True when the run must be held back (reason `shrunk`). */
export function feedShrinks(i: ShrinkInput): boolean {
  if (i.allowShrink === true) return false;
  if (i.kept === 0) return i.before > 0 && i.emptyConfirmed !== true;
  return i.before >= FEED_SHRINK_MIN_BEFORE && i.kept < i.before * FEED_SHRINK_FLOOR;
}
