import { describe, expect, it } from 'vitest';
import { IT_FIELDS, itSpecs, optionKey, typedSpecs } from '../src/it-specs.js';

/*
 * Sales Connect's own cases for `it_specs.py` (sales_connect/tests/app/test_it_specs.py, PR
 * #405), ported unchanged: the port must read every name exactly as Sales Connect does
 * (Ruling 415). The port was also compared with the Python over all 2,743 non-frozen Laptop,
 * Desktop, Aio and Workstation names in SAP on 23-11-2026: no difference.
 */
describe('it specs (port of Sales Connect it_specs.py)', () => {
  it('reads the specs of real names', () => {
    const cases: Record<string, (string | null)[]> = {
      'Laptop HP 15-FD1652TU (Intel Core 3 100U/8Gb/512Gb Ssd/15.6" FHD/Island KBD/W11+Office 2024/Silver)':
        ['Core 3', '8 GB', '512 GB', 'Integrated', '15.6"'],
      'Laptop HP Omnibook 3 14-HT0050TU (Ultra 5-225U/16Gb/512Gb Ssd/14" 2K IPS/Backlit KBD/W11+Office 2024/Gray)':
        ['Core Ultra 5', '16 GB', '512 GB', 'Integrated', '14"'],
      'Laptop MSI Katana 15 B13UDXK-107IN (I5-13420H/16Gb/1Tb Ssd/6Gb RTX3050/15.6" FHD/W11/Black)':
        ['Core i5', '16 GB', '1 TB', 'RTX 3050', '15.6"'],
      'Laptop Asus E1504FA-BQ2111WS (Ryzen 3 30/8Gb/512Gb Ssd/15.6" FHD/W11+Office 2024/Silver)': [
        'Ryzen 3',
        '8 GB',
        '512 GB',
        'Integrated',
        '15.6"',
      ],
      'Laptop Lenovo Gaming Legion5 Pro-82RG00AGIN (R7-6800H/32Gb/1Tb Ssd/8GbRTX3070/16"IPS/Win11+MSO/Grey)':
        ['Ryzen 7', '32 GB', '1 TB', 'RTX 3070', '16"'],
      'Asus Desktop V501MV-03100U012WS (Core 3 100U/8Gb/512Gb Ssd/W11+Office/1Year)': [
        'Core 3',
        '8 GB',
        '512 GB',
        'Integrated',
        null,
      ],
      'Dell Desktop Optiplex Aio 5400 (VI5-12500/8Gb/512Gb/23.8" FHD/Ubuntu)': [
        'Core i5',
        '8 GB',
        '512 GB',
        'Integrated',
        '23.8"',
      ],
    };
    for (const [name, expected] of Object.entries(cases)) {
      const found = itSpecs(name);
      expect(
        IT_FIELDS.map(([f]) => found[f]),
        name,
      ).toEqual(expected);
    }
  });

  it('a Core 5 is not a Core 3', () => {
    const name =
      'Laptop HP Omnibook 3 14-FD0123TU (Intel Core 5 120U/16Gb/512Gb Ssd/14" FHD/W11/Silver)';
    expect(itSpecs(name).processor).toBe('Core 5');
  });

  it('other items have no specs', () => {
    const found = itSpecs('Refrigerator Midea 1 Star MDRD170D1HPCB C Flower Handle DC-170L Blue');
    expect(Object.values(found).every((v) => v === null)).toBe(true);
  });

  it('typed specs', () => {
    const typed = (text: string) => typedSpecs(` ${text} `).map(([f, v]) => [f, v]);
    expect(typed('hp core 3')).toEqual([['processor', 'Core 3']]);
    expect(typed('core ultra 5 16gb')).toEqual([
      ['processor', 'Core Ultra 5'],
      ['ram', '16 GB'],
    ]);
    expect(typed('i5 512gb 1tb')).toEqual([
      ['processor', 'Core i5'],
      ['storage', '512 GB'],
      ['storage', '1 TB'],
    ]);
    expect(typed('rtx 3050 ryzen 7')).toEqual([
      ['processor', 'Ryzen 7'],
      ['graphics', 'RTX 3050'],
    ]);
    expect(typed('midea dc 170')).toEqual([]);
  });

  it('options are in a sensible order', () => {
    const by = (field: 'ram' | 'storage' | 'processor') => (a: string, b: string) => {
      const [x, y] = [optionKey(field, a), optionKey(field, b)];
      return x[0] - y[0] || x[1].localeCompare(y[1]);
    };
    expect(['16 GB', '8 GB', '24 GB', '4 GB'].sort(by('ram'))).toEqual([
      '4 GB',
      '8 GB',
      '16 GB',
      '24 GB',
    ]);
    expect(['1 TB', '256 GB', '512 GB'].sort(by('storage'))).toEqual(['256 GB', '512 GB', '1 TB']);
    expect(['Core i5', 'Ryzen 5', 'Core 3', 'Core Ultra 5'].sort(by('processor'))).toEqual([
      'Core 3',
      'Core Ultra 5',
      'Core i5',
      'Ryzen 5',
    ]);
  });
});
