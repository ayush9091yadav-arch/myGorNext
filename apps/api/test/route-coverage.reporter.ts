import type { TestCase, TestModule, TestSuite, Vitest } from 'vitest/node';
import { checkRuntimeCoverage, type RanTest } from './route-coverage.js';
import { ROUTE_TESTS } from './route-registry.js';

function describesOf(t: TestCase): string[] {
  const names: string[] = [];
  for (
    let p: TestCase['parent'] | undefined = t.parent;
    p && p.type === 'suite';
    p = (p as TestSuite).parent
  ) {
    names.unshift(p.name);
  }
  return names;
}

/**
 * Fails the run unless every route's leak and role test was collected under
 * describe('<route key>') and passed. Enforced only on a whole-project run:
 * when only some test files ran (CLI file filter) or a -t name pattern is
 * set, the check is skipped (focused local runs must still work); CI runs `vitest run` unfiltered.
 */
export default class RouteCoverageReporter {
  private ctx: Vitest | undefined;

  onInit(ctx: Vitest): void {
    this.ctx = ctx;
  }

  async onTestRunEnd(modules: ReadonlyArray<TestModule>): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || ctx.config.testNamePattern) return;
    // Whole-project run only: every test file of the project must have been run.
    const { testFiles } = await ctx.getRootProject().globTestFiles();
    const ranFiles = new Set(modules.map((m) => m.moduleId));
    if (!testFiles.every((f) => ranFiles.has(f))) return;
    const ran: RanTest[] = [];
    for (const m of modules) {
      for (const t of m.children.allTests()) {
        ran.push({ describes: describesOf(t), title: t.name, state: t.result().state });
      }
    }
    const problems = checkRuntimeCoverage(ROUTE_TESTS, ran);
    if (problems.length > 0) {
      process.stderr.write(
        `\nROUTE COVERAGE GATE FAILED (security design section 5):\n${problems.map((p) => `  - ${p}`).join('\n')}\n`,
      );
      process.exitCode = 1;
    }
  }
}
