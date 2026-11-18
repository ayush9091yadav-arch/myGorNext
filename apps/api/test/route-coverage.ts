import ts from 'typescript';
import type { RouteTests } from './route-registry.js';

interface FoundTest {
  describes: string[];
  title: string;
}

const titleOf = (n: ts.Expression | undefined): string | undefined =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;

const GLOBALS = new Set(['it', 'test', 'describe']);

const isFn = (n: ts.Expression | undefined): n is ts.ArrowFunction | ts.FunctionExpression =>
  n !== undefined && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));

/** True when the file declares/imports `it`, `test` or `describe` as anything but vitest's own. */
function rebindsGlobals(sf: ts.SourceFile): boolean {
  let bad = false;
  const bindsName = (n: ts.BindingName | undefined): boolean => {
    if (!n) return false;
    if (ts.isIdentifier(n)) return GLOBALS.has(n.text);
    return n.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name));
  };
  const visit = (n: ts.Node): void => {
    if (bad) return;
    if (
      (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) &&
      bindsName(n.name)
    ) {
      bad = true;
    } else if (
      (ts.isFunctionDeclaration(n) ||
        ts.isClassDeclaration(n) ||
        ts.isImportEqualsDeclaration(n)) &&
      n.name &&
      GLOBALS.has(n.name.text)
    ) {
      bad = true;
    } else if (ts.isImportClause(n) && n.name && GLOBALS.has(n.name.text)) {
      bad = true; // default import
    } else if (ts.isNamespaceImport(n) && GLOBALS.has(n.name.text)) {
      bad = true;
    } else if (ts.isImportSpecifier(n) && GLOBALS.has(n.name.text)) {
      const from = n.parent.parent.parent.moduleSpecifier;
      const ok =
        ts.isStringLiteral(from) &&
        from.text === 'vitest' &&
        (n.propertyName ?? n.name).text === n.name.text;
      if (!ok) bad = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

/**
 * Active tests in a source file: plain `it`/`test` calls (title, function)
 * that are statements directly inside plain `describe` callbacks (or top level).
 * Anything else (.skip/.only/.todo/.skipIf/.runIf, xit, conditionals, nested
 * functions, extra args, comments, strings) is never visited, so it never counts.
 * A describe body is only walked up to the first control-flow statement (return,
 * if, throw, loops...), and files that rebind it/test/describe count nothing.
 * Static view only: the runtime reporter is the authoritative check.
 */
function activeTests(source: string): FoundTest[] {
  const sf = ts.createSourceFile('t.test.ts', source, ts.ScriptTarget.Latest, true);
  if (rebindsGlobals(sf)) return [];
  const found: FoundTest[] = [];
  const walk = (statements: readonly ts.Statement[], describes: string[]): void => {
    for (const st of statements) {
      if (ts.isVariableStatement(st) || ts.isFunctionDeclaration(st)) continue;
      if (!ts.isExpressionStatement(st)) {
        if (describes.length === 0) continue; // top level: imports, exports, types
        return; // inside a describe: return/if/throw/loops end the walk
      }
      const call = st.expression;
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) continue;
      const title = titleOf(call.arguments[0]);
      if (title === undefined || call.arguments.length !== 2 || !isFn(call.arguments[1])) continue;
      const name = call.expression.text;
      const cb = call.arguments[1];
      if (name === 'it' || name === 'test') {
        found.push({ describes, title });
      } else if (name === 'describe' && ts.isBlock(cb.body)) {
        walk(cb.body.statements, [...describes, title]);
      }
    }
  };
  walk(sf.statements, []);
  return found;
}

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
