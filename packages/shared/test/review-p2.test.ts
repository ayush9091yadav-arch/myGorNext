import { describe, expect, it } from 'vitest';
import { DEV_DESK_LINES, askPriceLine, type Team, type TeamCard } from '../src/index.js';

// Ruling 433 (review P2). Synthetic data only.

const desk = (cats: TeamCard['categories'], phone: string): TeamCard => ({
  categories: cats,
  name: cats[0] === 'IT' ? 'GroNext IT desk' : 'GroNext CE & SDA desk',
  named: false,
  line: { label: cats[0] === 'IT' ? 'IT line' : 'CE & SDA line', phone },
});
const it_ = desk(['IT'], DEV_DESK_LINES.it);
const ce = desk(['CE', 'SDA'], DEV_DESK_LINES.ce_sda);
const team = (home: TeamCard[]): Team => ({
  territory: null,
  home,
  byCategory: { IT: it_, CE: ce, SDA: ce },
});

describe('askPriceLine (review point 30)', () => {
  it("calls the product's category line", () => {
    expect(askPriceLine(team([it_, ce]), 'IT')?.phone).toBe(DEV_DESK_LINES.it);
    expect(askPriceLine(team([it_, ce]), 'SDA')?.phone).toBe(DEV_DESK_LINES.ce_sda);
    expect(askPriceLine(team([it_, ce]), 'CE')?.label).toBe('CE & SDA line');
  });

  it("other categories: the firm's one line only when every card shares it, else none", () => {
    expect(askPriceLine(team([it_, ce]), 'OTHER')).toBeNull();
    expect(askPriceLine(team([it_, ce]), undefined)).toBeNull();
    const one = desk(['IT'], DEV_DESK_LINES.it);
    expect(askPriceLine(team([one]), 'OTHER')?.phone).toBe(DEV_DESK_LINES.it);
  });

  it('no team read: no line (never a made-up number)', () => {
    expect(askPriceLine(undefined, 'IT')).toBeNull();
  });
});
