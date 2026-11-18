import type { RouteTests } from './route-registry.js';

// Plain TS with erasable types only: scripts/test-gate.mjs loads this with Node type stripping.

export interface RanTest {
  /** Titles of the enclosing describe blocks, outermost first. */
  describes: string[];
  title: string;
  /** Vitest result state: 'passed' | 'failed' | 'skipped' | 'pending'. */
  state: string;
}

/**
 * Runtime check (authoritative): every non-public route needs its leak and role
 * test collected under describe('<route key>') AND finished with state 'passed'.
 */
export function checkRuntimeCoverage(
  registry: Readonly<Record<string, RouteTests>>,
  ran: readonly RanTest[],
): string[] {
  const problems: string[] = [];
  for (const [route, entry] of Object.entries(registry)) {
    if (entry.public) continue;
    for (const [kind, title] of [
      ['leak', entry.leakTest],
      ['role', entry.roleTest],
    ] as const) {
      const hits = ran.filter((t) => t.title === title && t.describes.includes(route));
      if (!hits.some((t) => t.state === 'passed')) {
        const why =
          hits.length === 0 ? 'not collected' : `state ${hits.map((t) => t.state).join(',')}`;
        problems.push(`${route}: ${kind} test did not pass (${why}): "${title}"`);
      }
    }
  }
  return problems;
}
