import { describe, expect, it } from 'vitest';
import {
  LOGIN_HEADLINE,
  LOGIN_SCENE_ALT,
  LOGIN_SCENE_SIZE,
  LOGIN_VALUES,
} from '../src/index.js';

describe('Ruling 434: the sign-in showcase', () => {
  it('owner 25-11: no brands list on the sign-in', async () => {
    const mod = await import('../src/index.js');
    expect('LOGIN_BRANDS' in mod).toBe(false);
  });

  it('three value lines, ordering first; facts only (no stock wording, Ruling 239; no numbers of dealers, no ratings)', () => {
    expect(LOGIN_VALUES).toHaveLength(3);
    expect(LOGIN_VALUES[0]).toBe('Order 24×7 from the live GroNext catalogue');
    for (const line of [LOGIN_HEADLINE, ...LOGIN_VALUES]) {
      expect(line).not.toMatch(/\d{2,},|\+|★|rating|trusted by|dealers/i);
      expect(line).not.toMatch(/partner portal|stock|availab/i);
    }
  });

  it('the scene says what it shows and keeps its ratio', () => {
    expect(LOGIN_SCENE_ALT).toMatch(/Toshiba.*Dell.*Bosch/);
    expect(LOGIN_SCENE_SIZE.width / LOGIN_SCENE_SIZE.height).toBeCloseTo(2.258, 2);
  });
});
