import { describe, expect, it } from 'vitest';
import {
  LOGIN_BRANDS,
  LOGIN_HEADLINE,
  LOGIN_SCENE_ALT,
  LOGIN_SCENE_SIZE,
  LOGIN_VALUES,
} from '../src/index.js';

describe('Ruling 434: the sign-in showcase', () => {
  it('brands are neutral A to Z, each once', () => {
    const sorted = [...LOGIN_BRANDS].sort((a, b) =>
      a.localeCompare(b, 'en', { sensitivity: 'base' }),
    );
    expect([...LOGIN_BRANDS]).toEqual(sorted);
    expect(new Set(LOGIN_BRANDS).size).toBe(LOGIN_BRANDS.length);
    expect(LOGIN_BRANDS).toEqual(['ASUS', 'Bosch', 'BPL', 'Dell', 'HP', 'Midea', 'MSI', 'Toshiba']);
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
