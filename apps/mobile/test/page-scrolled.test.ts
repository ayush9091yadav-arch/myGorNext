import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 466, height: 678, scale: 3, fontScale: 1 }),
}));
vi.mock('@mygronext/shared', () => ({ BANNER_ASPECT: 2 }));

const L = await import('../src/ui/useLayout');

// Ruling 496: the folded Duo's scroll cap follows the scroller that scrolled
describe('page scrolled flag', () => {
  it('only the scroller that set it clears it; a page change always clears it', () => {
    const body = {};
    const rail = {};
    L.setPageScrolled(true, body);
    L.setPageScrolled(false, rail);
    expect(L.pageScrolledNow()).toBe(true);
    L.setPageScrolled(false, body);
    expect(L.pageScrolledNow()).toBe(false);
    L.setPageScrolled(true, rail);
    L.setPageScrolled(false);
    expect(L.pageScrolledNow()).toBe(false);
  });
});
