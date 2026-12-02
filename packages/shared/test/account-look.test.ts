import { describe, expect, it } from 'vitest';
import { letterLogoSlug, statusEdge } from '../src/index.js';

describe('Ruling 430: You, Orders, Outstanding and Letters', () => {
  it("a letter's brand logo by the name it carries; else null (initials)", () => {
    expect(letterLogoSlug('HP')).toBe('hp');
    expect(letterLogoSlug('DELL COMMERCIAL')).toBe('dell-commercial');
    expect(letterLogoSlug('Toshiba')).toBe('toshiba');
    // a brand without a logo file, an unknown brand, GroNext's own letter
    expect(letterLogoSlug('WYZR')).toBe('wyzr');
    expect(letterLogoSlug('LG')).toBeNull();
    expect(letterLogoSlug('Synthobrand')).toBeNull();
    expect(letterLogoSlug(null)).toBeNull();
  });

  it('status edges: overdue / declined red, soon / on hold amber, done green, else the line', () => {
    expect(statusEdge('overdue')).toBe('#B12704');
    expect(statusEdge('red')).toBe('#B12704');
    expect(statusEdge('soon')).toBe('#FFA41C');
    expect(statusEdge('amber')).toBe('#FFA41C');
    expect(statusEdge('billed')).toBe('#067D62');
    expect(statusEdge('credit')).toBe('#067D62');
    expect(statusEdge('grey')).toBe('#DDDDDD');
    expect(statusEdge('neutral')).toBe('#DDDDDD');
  });
});
