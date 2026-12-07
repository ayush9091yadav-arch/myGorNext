import { CSRF_HEADER } from '@mygronext/shared';
import { readdirSync, readFileSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoutes } from '../src/app.js';
import { createRouteRecorder } from '../src/routes.js';
import { makeApp } from './helpers.js';
import { checkRouteCoverage } from './route-coverage.js';
import { checkRuntimeCoverage } from './runtime-coverage.js';
import { ROUTE_TESTS, type RouteTests } from './route-registry.js';

const testDir = new URL('.', import.meta.url);
const testSources = (): string[] =>
  readdirSync(testDir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => readFileSync(new URL(f, testDir), 'utf8'));

describe('route coverage gate', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    app = await makeApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('every route has leak and role tests', () => {
    const routes = listRoutes(app);
    expect(routes.length).toBeGreaterThan(0);
    expect(checkRouteCoverage(routes, ROUTE_TESTS, testSources())).toEqual([]);
  });

  it('the public route set is pinned', () => {
    // Adding a public route needs a reviewed change right here: security design
    // section 5 has no public exemption for partner data.
    const publicKeys = Object.entries(ROUTE_TESTS)
      .filter(([, e]) => e.public)
      .map(([k]) => k)
      .sort();
    expect(publicKeys).toEqual([
      'GET /v1/health',
      // Ruling 512: our own signed app updates; read-only files, no partner data.
      'GET /v1/public/app-updates/assets/:hash',
      'GET /v1/public/app-updates/manifest',
      // Owner 03-12-2026: GroNext's one contact number; read-only, no partner data.
      'GET /v1/public/contact',
      // Task 12c (Ruling 46): GroNext's own login pictures and alt text; no partner data.
      'GET /v1/public/login-slides',
      'GET /v1/ready',
      // Ruling 533: the app's attestation challenge; random bytes and the mode, no partner data.
      'POST /v1/auth/attest/challenge',
      'POST /v1/auth/complete',
      'POST /v1/auth/otp/request',
      'POST /v1/auth/otp/verify',
    ]);
  });

  it('no route under /v1/public/whatsapp exists (Ruling 531), and the old webhook answers 404', async () => {
    const routes = listRoutes(app);
    expect(routes.filter((r) => /\/whatsapp/i.test(r))).toEqual([]);
    for (const method of ['GET', 'POST', 'PUT', 'DELETE'] as const) {
      const res = await app.inject({
        method,
        url: '/v1/public/whatsapp?hub.mode=subscribe&hub.challenge=x',
        headers: {
          'content-type': 'application/json',
          [CSRF_HEADER]: '1',
          'x-hub-signature-256': 'sha256=00',
        },
        payload: method === 'GET' ? undefined : '{}',
      });
      expect(res.statusCode, method).toBe(404);
    }
  });

  it('routes flagged public are really public', async () => {
    for (const [route, entry] of Object.entries(ROUTE_TESTS)) {
      if (!entry.public) continue;
      const [method, url] = route.split(' ');
      const res = await app.inject({ method: method as 'GET', url: url ?? '' });
      expect(res.statusCode, `${route} must not require a session`).not.toBe(401);
    }
  });
});

describe('checkRouteCoverage', () => {
  const leak = 'two-dealer leak: x';
  const role = 'role: y';
  const reg: Record<string, RouteTests> = {
    'GET /v1/a': { leakTest: leak, roleTest: role },
    'GET /v1/p': { public: true },
  };
  const routes = ['GET /v1/a', 'GET /v1/p'];
  const wrap = (body: string, head = "describe('GET /v1/a', () => {") => `${head}\n${body}\n});`;
  const good = wrap(`it('${leak}', () => {});\ntest("${role}", () => {});`);

  it('passes when everything is covered', () => {
    expect(checkRouteCoverage(routes, reg, [good])).toEqual([]);
  });
  it('flags a route with no entry', () => {
    expect(checkRouteCoverage([...routes, 'GET /v1/new'], reg, [good])).toEqual([
      'GET /v1/new: missing from ROUTE_TESTS',
    ]);
  });
  it('flags a missing leak test', () => {
    const p = checkRouteCoverage(routes, reg, [wrap(`it('${role}', () => {});`)]);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain('leak test not found');
  });
  it('flags a missing role test', () => {
    const p = checkRouteCoverage(routes, reg, [wrap(`it('${leak}', () => {});`)]);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain('role test not found');
  });
  it('flags a stale entry', () => {
    expect(checkRouteCoverage(['GET /v1/a'], reg, [good])).toEqual([
      'GET /v1/p: stale ROUTE_TESTS entry, route no longer exists',
    ]);
  });

  it('flags a route that copies another route titles', () => {
    const copy = { ...reg, 'GET /v1/b': { leakTest: leak, roleTest: role } };
    const p = checkRouteCoverage([...routes, 'GET /v1/b'], copy, [good]);
    expect(p.some((x) => x.includes('not unique'))).toBe(true);
  });
  it('requires the test to sit in describe(<route key>)', () => {
    const p = checkRouteCoverage(routes, reg, [
      wrap(
        `it('${leak}', () => {});\nit('${role}', () => {});`,
        "describe('GET /v1/other', () => {",
      ),
    ]);
    expect(p).toHaveLength(2);
  });
  it('accepts tests nested in an inner plain describe', () => {
    const nested = wrap(
      `describe('inner', () => {\nit('${leak}', () => {});\nit('${role}', () => {});\n});`,
    );
    expect(checkRouteCoverage(routes, reg, [nested])).toEqual([]);
  });

  const missing = (src: string) => {
    const p = checkRouteCoverage(routes, reg, [src]);
    expect(p).toHaveLength(2);
  };
  const both = `it('${leak}', () => {});\nit('${role}', () => {});`;
  it('does not count titles in a comment', () => {
    missing(wrap(`// it('${leak}', () => {});\n/* it('${role}', () => {}); */`));
  });
  it('does not count titles in a template string', () => {
    missing(wrap("const t = `it('" + leak + "', () => {}); it('" + role + "', () => {})`;"));
  });
  it('does not count a trailing comment', () => {
    missing(wrap(`${both.replace(/^/gm, '// ')}\nit('other', () => {}); // it('${leak}')`));
  });
  it.each(['skip', 'todo', 'only', 'fails', 'concurrent.skip', 'skipIf(true)', 'runIf(false)'])(
    'does not count it.%s',
    (mod) => {
      missing(wrap(both.replace(/\bit\(/g, `it.${mod}(`)));
    },
  );
  it('does not count xit/xtest', () => {
    missing(wrap(`xit('${leak}', () => {});\nxtest('${role}', () => {});`));
  });
  it.each(['skip', 'skipIf(true)', 'runIf(false)', 'only', 'todo'])(
    'does not count tests in describe.%s',
    (mod) => {
      missing(wrap(both, `describe.${mod}('GET /v1/a', () => {`));
    },
  );
  it('does not count tests inside an outer describe.skip', () => {
    missing(`describe.skip('outer', () => {\n${good}\n});`);
  });
  it('does not count tests under if or a nested function', () => {
    missing(wrap(`if (false) {\n${both}\n}`));
    missing(wrap(`const f = () => {\n${both}\n};`));
    missing(wrap(`false && it('${leak}', () => {});\ntrue ? it('${role}', () => {}) : 0;`));
  });

  it('stops at an early return or if inside a describe body', () => {
    missing(wrap(`return;\n${both}`));
    missing(wrap(`if (process.env.X) return;\n${both}`));
    missing(wrap(`if (true) {}\n${both}`));
    missing(wrap(`throw new Error('x');\n${both}`));
  });
  it('still counts tests after plain declarations and hooks', () => {
    const src = wrap(
      `let a = 1;\nconst f = () => a;\nfunction g() {}\nbeforeAll(() => {});\n${both}`,
    );
    expect(checkRouteCoverage(routes, reg, [src])).toEqual([]);
  });
  it('ignores files that rebind it, test or describe', () => {
    missing(wrap(both, "const it = test.skip;\ndescribe('GET /v1/a', () => {"));
    missing(`const test = test_.skip;\n${good}`);
    missing(`import { it } from './fake';\n${good}`);
    missing(`import it from 'vitest-fake';\n${good}`);
    missing(`import { test as it } from 'vitest';\n${good}`);
    missing(`function describe(a: string, b: () => void) {}\n${good}`);
    missing(wrap(`const f = (it: unknown) => it;\n${both}`));
    missing(wrap(`const { it } = fake;\n${both}`));
  });
  it('accepts it, test and describe imported from vitest', () => {
    const src = `import { describe, it, test } from 'vitest';\n${good}`;
    expect(checkRouteCoverage(routes, reg, [src])).toEqual([]);
  });
  it('rejects extra arguments and non-function bodies', () => {
    missing(wrap(`it('${leak}', () => {}, { skip: true });\nit('${role}', () => {}, 5000);`));
    missing(wrap(`it('${leak}', fn);\nit('${role}');`));
    missing(wrap(`it('${leak}', { skip: true }, () => {});\nit('${role}', () => {}, {});`));
    missing(`describe('GET /v1/a', fn);`);
    missing(`describe('GET /v1/a', () => {\n${both}\n}, { skip: true });`);
  });
});

describe('checkRuntimeCoverage', () => {
  const leak = 'two-dealer leak: x';
  const role = 'role: y';
  const reg: Record<string, RouteTests> = {
    'GET /v1/a': { leakTest: leak, roleTest: role },
    'GET /v1/p': { public: true },
  };
  const ran = (state: string, title = leak) => ({ describes: ['GET /v1/a'], title, state });
  const passing = [ran('passed'), ran('passed', role)];

  it('passes when both tests ran and passed', () => {
    expect(checkRuntimeCoverage(reg, passing)).toEqual([]);
  });
  it.each(['skipped', 'pending', 'failed'])('fails when the leak test is %s', (state) => {
    const p = checkRuntimeCoverage(reg, [ran(state), ran('passed', role)]);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain(leak);
    expect(p[0]).toContain('GET /v1/a');
  });
  it('fails when a test was not collected or sits in another describe', () => {
    expect(checkRuntimeCoverage(reg, [ran('passed')])).toHaveLength(1);
    const moved = { describes: ['GET /v1/z'], title: role, state: 'passed' };
    expect(checkRuntimeCoverage(reg, [ran('passed'), moved])).toHaveLength(1);
  });
});

describe('createRouteRecorder', () => {
  it('drops only the auto HEAD of a GET and keeps explicit HEAD/OPTIONS', async () => {
    const f = fastify();
    const rec = createRouteRecorder();
    f.addHook('onRoute', rec.onRoute);
    f.get('/g', async () => 'x');
    f.options('/o', async () => 'x');
    f.head('/h', async () => 'x');
    f.get('/both', async () => 'x');
    f.head('/both-explicit-only', async () => 'x');
    await f.ready();
    expect(rec.routes.sort()).toEqual([
      'GET /both',
      'GET /g',
      'HEAD /both-explicit-only',
      'HEAD /h',
      'OPTIONS /o',
    ]);
    await f.close();
  });
});
