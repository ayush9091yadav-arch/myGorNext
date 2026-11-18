import { readdirSync, readFileSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoutes } from '../src/app.js';
import { makeApp } from './helpers.js';
import { checkRouteCoverage } from './route-coverage.js';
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
  const src = [`it('${leak}', () => {});\ntest("${role}", () => {});`];
  const reg: Record<string, RouteTests> = {
    'GET /v1/a': { leakTest: leak, roleTest: role },
    'GET /v1/p': { public: true },
  };
  const routes = ['GET /v1/a', 'GET /v1/p'];

  it('passes when everything is covered', () => {
    expect(checkRouteCoverage(routes, reg, src)).toEqual([]);
  });
  it('flags a route with no entry', () => {
    expect(checkRouteCoverage([...routes, 'GET /v1/new'], reg, src)).toEqual([
      'GET /v1/new: missing from ROUTE_TESTS',
    ]);
  });
  it('flags a missing leak test', () => {
    const p = checkRouteCoverage(routes, reg, [`it('${role}', () => {});`]);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain('leak test not found');
  });
  it('flags a missing role test', () => {
    const p = checkRouteCoverage(routes, reg, [`it('${leak}', () => {});`]);
    expect(p).toHaveLength(1);
    expect(p[0]).toContain('role test not found');
  });
  it('flags a stale entry', () => {
    const p = checkRouteCoverage(['GET /v1/a'], reg, src);
    expect(p).toEqual(['GET /v1/p: stale ROUTE_TESTS entry, route no longer exists']);
  });
  it('does not count a title that only appears in a comment or string', () => {
    const p = checkRouteCoverage(routes, reg, [`// it('${leak}')\nconst t = '${role}';`]);
    expect(p).toHaveLength(2);
  });
});
