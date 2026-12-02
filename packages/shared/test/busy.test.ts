import { describe, expect, test } from 'vitest';
import {
  BUSY_TEXT,
  BUSY_WAIT_MAX_S,
  PREFETCH_HEADER,
  busyCountdown,
  busyWait,
  popularTypes,
} from '../src/index.js';

describe('review P0 62, 63: a busy API', () => {
  test('the wait is the stated seconds, from 1 to the cap', () => {
    expect(busyWait(12)).toBe(12);
    expect(busyWait(0)).toBe(1);
    expect(busyWait(2.2)).toBe(3);
    expect(busyWait(60)).toBe(BUSY_WAIT_MAX_S);
    expect(busyWait(undefined)).toBe(5);
    expect(busyWait(Number.NaN)).toBe(5);
  });
  test('the words say busy, never the connection', () => {
    for (const t of [BUSY_TEXT, busyCountdown(30), busyCountdown(1), busyCountdown(0)]) {
      expect(t).toMatch(/myGroNext is busy/);
      expect(t).not.toMatch(/connection|network|internet/i);
    }
    expect(busyCountdown(30)).toBe('myGroNext is busy. Trying again in 30 seconds.');
    expect(busyCountdown(1)).toBe('myGroNext is busy. Trying again in 1 second.');
  });
  test('the look-ahead header is lower case (HTTP/2, Fastify)', () => {
    expect(PREFETCH_HEADER).toBe(PREFETCH_HEADER.toLowerCase());
  });
});

describe('review P0 22: popular types on a search with no results', () => {
  test("no SAP GST suffix, one tile a group, Home's cleaner", () => {
    const t = popularTypes(
      [
        {
          groups: [
            { slug: 'led-tv-smart-18', name: 'LED TV Smart (18%)', count: 40 },
            { slug: 'led-tv-smart', name: 'LED TV Smart', count: 3 },
            { slug: 'laptop', name: 'Laptop', count: 56 },
          ],
        },
        { groups: [{ slug: 'cooler', name: 'Cooler', count: 9 }] },
      ],
      9,
    );
    expect(t.map((g) => g.name)).toEqual(['Laptop', 'LED TV Smart', 'Cooler']);
    expect(t.find((g) => g.name === 'LED TV Smart')?.slug).toBe('led-tv-smart-18');
  });
});
