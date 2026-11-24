import { describe, expect, it } from 'vitest';
import {
  DEV_DESK_LINES,
  UNKNOWN_DEVICE,
  askPriceLine,
  deviceName,
  type Team,
  type TeamCard,
} from '../src/index.js';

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

describe('deviceName (review point 61)', () => {
  const at = '2026-11-24T12:07:00.000Z'; // 17:37 IST
  it('a named device keeps its label', () => {
    expect(deviceName({ label: 'Chrome on Windows', kind: 'browser', createdAt: at })).toBe(
      'Chrome on Windows',
    );
  });
  it('"Unknown device" reads Phone app or Browser, since the first sign-in date (IST)', () => {
    expect(deviceName({ label: UNKNOWN_DEVICE, kind: 'app', createdAt: at })).toBe(
      'Phone app, since 24-11-2026',
    );
    expect(deviceName({ label: UNKNOWN_DEVICE, kind: 'browser', createdAt: at })).toBe(
      'Browser, since 24-11-2026',
    );
    expect(
      deviceName({ label: UNKNOWN_DEVICE, kind: 'browser', createdAt: '2026-11-23T19:00:00.000Z' }),
    ).toBe('Browser, since 24-11-2026');
  });
  it('an older API (no kind) keeps the label and adds the date', () => {
    expect(deviceName({ label: UNKNOWN_DEVICE, createdAt: at })).toBe(
      'Unknown device, since 24-11-2026',
    );
  });
});
