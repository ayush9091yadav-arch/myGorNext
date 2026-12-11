/**
 * The iOS pill's gliding highlight (owner 11-12-2026: "the swipe native-ness ... is not like Apple
 * iOS apps, the continuity is not there"). Pure parts, so node tests need no renderer.
 *
 * One highlight lives in the pill (not inside the open tab) at `index * step`. It moves on a
 * spring that starts from wherever it is, so a tap during a move carries on without a jump. The
 * finger can drag it along the bar; on release it settles on the tab it is thrown towards.
 */

/** The spring of the highlight: about 0.3 s, a hint of overshoot (damping ratio ~0.82). */
export const GLIDE_SPRING = { stiffness: 380, damping: 32, mass: 1 } as const;
/** The highlight grows a little while the finger holds it (the iOS 26 lens). */
export const GLIDE_HOLD_SCALE = 1.06;
/** Points moved sideways before a touch on the bar becomes a drag (a tap stays a tap). */
export const GLIDE_SLOP = 8;
/** How far ahead (ms) a release's speed throws the highlight when choosing its tab. */
export const GLIDE_THROW_MS = 90;

/** The highlight's offset kept inside the bar: 0 .. (n - 1) * step. */
export function clampGlide(x: number, step: number, n: number): number {
  return Math.min(Math.max(0, (n - 1) * step), Math.max(0, x));
}

/** The tab under the highlight at offset x. */
export function nearestTab(x: number, step: number, n: number): number {
  if (step <= 0 || n <= 0) return 0;
  return Math.round(clampGlide(x, step, n) / step);
}

/** The tab a release settles on: where the highlight would be after the throw (vx in pt/ms). */
export function glideTarget(x: number, vx: number, step: number, n: number): number {
  return nearestTab(x + vx * GLIDE_THROW_MS, step, n);
}

/** A touch on the bar becomes a drag once it moves sideways more than up or down. */
export function startsGlide(dx: number, dy: number): boolean {
  return Math.abs(dx) > GLIDE_SLOP && Math.abs(dx) > Math.abs(dy);
}

/**
 * How much tab i shows its "open" look with the highlight at x: 1 under it, fading to 0 one step
 * away, so colours change with the highlight as it passes instead of at once.
 */
export function openShare(x: number, i: number, step: number): number {
  if (step <= 0) return 0;
  return Math.max(0, 1 - Math.abs(x - i * step) / step);
}
