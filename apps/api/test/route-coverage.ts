import ts from 'typescript';
import type { RouteTests } from './route-registry.js';

interface FoundTest {
  describes: string[];
  title: string;
}

const titleOf = (n: ts.Expression | undefined): string | undefined =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;

/**
 * Active tests in a source file: plain `it`/`test` calls that are statements
 * directly inside plain `describe` callbacks (or top level). Anything else
 * (.skip/.only/.todo/.skipIf/.runIf, xit, conditionals, nested functions,
 * comments, strings) is never visited, so it never counts.
 */
function activeTests(source: string): FoundTest[] {
  const sf = ts.createSourceFile('t.test.ts', source, ts.ScriptTarget.Latest, true);
  const found: FoundTest[] = [];
  const walk = (statements: readonly ts.Statement[], describes: string[]): void => {
    for (const st of statements) {
      if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
      const call = st.expression;
      if (!ts.isIdentifier(call.expression)) continue;
      const title = titleOf(call.arguments[0]);
      if (title === undefined) continue;
      const name = call.expression.text;
      if (name === 'it' || name === 'test') {
        found.push({ describes, title });
      } else if (name === 'describe') {
        const cb = call.arguments[1];
        if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) && ts.isBlock(cb.body)) {
          walk(cb.body.statements, [...describes, title]);
        }
      }
    }
  };
  walk(sf.statements, []);
  return found;
}

/** Pure check: returns a list of human-readable problems (empty = gate passes). */
export function checkRouteCoverage(
  routes: readonly string[],
  registry: Readonly<Record<string, RouteTests>>,
  testSources: readonly string[],
): string[] {
  const problems: string[] = [];
  const tests = testSources.flatMap(activeTests);
  const exists = (route: string, title: string) =>
    tests.some((t) => t.title === title && t.describes.includes(route));

  const seen = new Map<string, string>();
  for (const [route, entry] of Object.entries(registry)) {
    if (entry.public) continue;
    for (const title of [entry.leakTest, entry.roleTest]) {
      const owner = seen.get(title);
      if (owner !== undefined)
        problems.push(`${route}: test title not unique, also used by ${owner}: "${title}"`);
      else seen.set(title, route);
    }
  }

  for (const route of routes) {
    const entry = registry[route];
    if (!entry) {
      problems.push(`${route}: missing from ROUTE_TESTS`);
      continue;
    }
    if (entry.public) continue;
    const where = `an active it/test inside describe('${route}')`;
    if (!exists(route, entry.leakTest))
      problems.push(`${route}: leak test not found as ${where}: "${entry.leakTest}"`);
    if (!exists(route, entry.roleTest))
      problems.push(`${route}: role test not found as ${where}: "${entry.roleTest}"`);
  }
  for (const key of Object.keys(registry)) {
    if (!routes.includes(key))
      problems.push(`${key}: stale ROUTE_TESTS entry, route no longer exists`);
  }
  return problems;
}
