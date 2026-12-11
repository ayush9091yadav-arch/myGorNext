import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GLIDE_SPRING,
  clampGlide,
  glideTarget,
  nearestTab,
  openShare,
  startsGlide,
} from '../src/account/tabGlide';

describe('the iOS pill highlight glides (owner 11-12-2026: continuity)', () => {
  it('stays inside the bar and picks the tab under it', () => {
    expect(clampGlide(-20, 90, 4)).toBe(0);
    expect(clampGlide(400, 90, 4)).toBe(270);
    expect(nearestTab(130, 90, 4)).toBe(1);
    expect(nearestTab(140, 90, 4)).toBe(2);
    expect(nearestTab(999, 90, 4)).toBe(3);
  });

  it('a release settles where it is thrown: a flick carries it one tab on', () => {
    expect(glideTarget(100, 0, 90, 4)).toBe(1);
    expect(glideTarget(100, 0.8, 90, 4)).toBe(2);
    expect(glideTarget(100, -0.8, 90, 4)).toBe(0);
  });

  it('a touch becomes a drag only once it moves sideways', () => {
    expect(startsGlide(4, 0)).toBe(false);
    expect(startsGlide(12, 3)).toBe(true);
    expect(startsGlide(12, 20)).toBe(false);
  });

  it('a tab takes its open look as the highlight reaches it, not at once', () => {
    expect(openShare(90, 1, 90)).toBe(1);
    expect(openShare(45, 1, 90)).toBe(0.5);
    expect(openShare(0, 1, 90)).toBe(0);
    expect(openShare(270, 1, 90)).toBe(0);
  });

  it('springs (no fixed timing), from where it is, on the native driver', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/account/TabBar.tsx'), 'utf8');
    expect(GLIDE_SPRING.damping / (2 * Math.sqrt(GLIDE_SPRING.stiffness))).toBeGreaterThan(0.75);
    expect(src).toMatch(/Animated\.spring\(pos, \{\s*toValue: to,\s*\.\.\.GLIDE_SPRING/);
    expect(src).toMatch(/velocity: g\.vx \* 1000/);
    expect(src).toMatch(/hapticSelect\(\)/);
  });
});
