import type { RouteTests } from './route-registry.js';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when `title` is the first argument of an it(...)/test(...) call in `source`. */
export function hasTestTitle(source: string, title: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return new RegExp(`\\b(?:it|test)\\(\\s*['"\`]${escapeRe(title)}['"\`]`).test(code);
}

/** Pure check: returns a list of human-readable problems (empty = gate passes). */
export function checkRouteCoverage(
  routes: readonly string[],
  registry: Readonly<Record<string, RouteTests>>,
  testSources: readonly string[],
): string[] {
  const problems: string[] = [];
  const exists = (t: string) => testSources.some((src) => hasTestTitle(src, t));
  for (const route of routes) {
    const entry = registry[route];
    if (!entry) {
      problems.push(`${route}: missing from ROUTE_TESTS`);
      continue;
    }
    if (entry.public) continue;
    if (!exists(entry.leakTest)) problems.push(`${route}: leak test not found: "${entry.leakTest}"`);
    if (!exists(entry.roleTest)) problems.push(`${route}: role test not found: "${entry.roleTest}"`);
  }
  for (const key of Object.keys(registry)) {
    if (!routes.includes(key)) problems.push(`${key}: stale ROUTE_TESTS entry, route no longer exists`);
  }
  return problems;
}
