import { describe, expect, it } from 'vitest';
import { groupLabel, groupLabels } from '../src/index.js';

/* Item group names as SAP has them, shown as a person reads them (Ruling 421). */

describe('groupLabel', () => {
  it.each([
    ['Aio', 'AIO'],
    ['aio', 'AIO'],
    ['A.C.', 'AC'],
    ['Led-TV (18%)', 'LED TV'],
    ['Led-TV-Smart', 'LED TV Smart'],
    ['Led-TV Smart (18%)', 'LED TV Smart'],
    ['Led-Monitor(18%)', 'LED Monitor'],
    ['Ups', 'UPS'],
    ['Ssd', 'SSD'],
    ['External Hdd', 'External HDD'],
    ['Oled Tv', 'OLED TV'],
    ['Cctv Camera', 'CCTV Camera'],
    ['Laptop', 'Laptop'],
    ['Washing Machine', 'Washing Machine'],
    ['Air Fryer', 'Air Fryer'],
    ['Mixer Grinder', 'Mixer Grinder'],
    ['Instant Heater', 'Instant Heater'],
  ])('%s reads %s', (raw, shown) => {
    expect(groupLabel(raw)).toBe(shown);
  });

  it('leaves ordinary words alone (no word is an acronym by accident)', () => {
    expect(groupLabel('Accessories')).toBe('Accessories');
    expect(groupLabel('Router Tv-Box')).toBe('Router TV Box');
    expect(groupLabel('Cooler')).toBe('Cooler');
  });

  it('keeps the name when nothing is left after tidying', () => {
    expect(groupLabel('(18%)')).toBe('(18%)');
    expect(groupLabel('  ')).toBe('');
  });
});

describe('groupLabels', () => {
  it('tidies each name', () => {
    expect(groupLabels(['Aio', 'Laptop'])).toEqual(['AIO', 'Laptop']);
  });

  it('two groups that would read the same keep their tax tag apart', () => {
    expect(groupLabels(['Led-TV (18%)', 'Led-TV-Smart', 'Led-TV Smart (18%)'])).toEqual([
      'LED TV',
      'LED TV Smart',
      'LED TV Smart (18%)',
    ]);
  });

  it('two that still read the same keep their SAP names', () => {
    expect(groupLabels(['Aio', 'AIO'])).toEqual(['Aio', 'AIO']);
  });
});
