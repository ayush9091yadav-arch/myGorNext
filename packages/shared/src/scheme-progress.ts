/**
 * The product page's scheme slot (owner 27-11-2026, Amazon's "Shop for ₹2,275 more, get ₹300 off"
 * bar): where GroNext schemes will show ("Buy 4 more for 1 free", "₹X more to the next slab").
 * Scheme data is not in myGroNext yet, so nothing feeds it: the block renders only when a real
 * source hands it one. Never made up from prices.
 */
export interface SchemeProgress {
  /** "Buy 4 more for 1 free". */
  title: string;
  /** How far along, 0 to 1; null: no bar (a flat price support has nothing to chase). */
  progress: number | null;
  /** "6 of 10 bought this month". */
  sub?: string | null;
  /** Where the › goes (the scheme's page); none: no link. */
  href?: string | null;
}

/** The progress held to 0..1 (NaN: 0). */
export const progressRatio = (p: number): number =>
  Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;

/** A scheme progress worth showing: a title and a real figure; else null (nothing renders). */
export function schemeProgressOf(s: SchemeProgress | null | undefined): SchemeProgress | null {
  if (!s || s.title.trim() === '') return null;
  if (s.progress !== null && !Number.isFinite(s.progress)) return null;
  return {
    ...s,
    title: s.title.trim(),
    progress: s.progress === null ? null : progressRatio(s.progress),
  };
}
