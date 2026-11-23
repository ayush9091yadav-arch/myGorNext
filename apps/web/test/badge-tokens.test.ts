import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ruling 408 (and the owner's 23-11 theme note): badge colours are theme tokens, never yellow.
const src = new URL('../src/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, src), 'utf8');

describe('Ruling 408: badge colours are theme tokens', () => {
  it('badges.css uses only --badge-* tokens, no literal colour, and none is yellow', () => {
    const css = read('catalogue/badges.css');
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    for (const k of ['offer', 'bestseller', 'new', 'back', 'bundle'])
      expect(css).toContain(`var(--badge-${k}-bg)`);
    const tokens = read('styles/tokens.css');
    const bgs = [...tokens.matchAll(/--badge-[a-z]+-bg:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]!);
    expect(bgs).toHaveLength(5);
    for (const hex of bgs) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      // yellow / bright amber: high red and green, low blue
      expect(r! > 200 && g! > 150 && b! < 120, hex).toBe(false);
    }
  });
});
